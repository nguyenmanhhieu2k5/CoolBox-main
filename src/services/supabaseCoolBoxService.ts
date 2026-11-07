import { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, DeviceState, DeviceCommand } from '../config/supabase';
import {
  CoolBoxNotification,
  CoolBoxService,
  CoolBoxState,
  CoolingStatus,
  Listener,
  NotificationKind,
  OperatingMode,
  TARGET_MAX,
  TARGET_MIN,
} from './types';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

function deriveStatus(s: Pick<CoolBoxState, 'peltierOn' | 'currentTemperature' | 'targetTemperature'>): CoolingStatus {
  if (!s.peltierOn) return 'off';
  return s.currentTemperature - s.targetTemperature > 0.25 ? 'cooling' : 'reached';
}

/**
 * Supabase implementation
 *
 * Database structure:
 * - device_states table: Current state from ESP32 (ESP32 writes, App reads)
 * - device_commands table: Commands from App (App writes, ESP32 reads)
 */
export class SupabaseCoolBoxService implements CoolBoxService {
  private state: CoolBoxState;
  private listeners = new Set<Listener>();
  private deviceId: string;
  private stateChannel: RealtimeChannel | null = null;
  private idCounter = 100;
  private lastStatus: CoolingStatus;
  private isStarted = false;
  private lastSeenValue: string | null = null;
  private lastSeenAt = 0;
  private staleTimer: ReturnType<typeof setInterval> | null = null;

  constructor(deviceId: string = 'coolbox-001') {
    this.deviceId = deviceId;

    const base = {
      currentTemperature: 20,
      targetTemperature: 10,
      peltierOn: false,
    };
    const status = deriveStatus(base);
    this.state = {
      ...base,
      fanOn: false,
      fanSpeed: 0,
      coolingPower: 0,
      wifiConnected: false,
      autoMode: true,
      selectedMode: 'auto',
      notifications: [],
      status,
    };
    this.lastStatus = status;
  }

  getState = () => this.state;

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  async start() {
    if (this.isStarted) return;
    this.isStarted = true;

    console.log(`[SupabaseService] Starting with device ${this.deviceId}`);

    try {
      // Subscribe to realtime changes on device_states table
      this.stateChannel = supabase
        .channel(`device_states:${this.deviceId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'device_states',
            filter: `device_id=eq.${this.deviceId}`,
          },
          (payload) => {
            console.log('[SupabaseService] State update:', payload);
            if (payload.new) {
              this.handleStateUpdate(payload.new as DeviceState);
            }
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            console.log('[SupabaseService] Subscribed to realtime updates');
            this.commit({ wifiConnected: true });
            this.pushNotification('wifi-on', 'Đã kết nối Supabase', 'Sẵn sàng điều khiển thiết bị', 'system');
          } else if (status === 'CHANNEL_ERROR') {
            console.error('[SupabaseService] Channel error');
            this.commit({ wifiConnected: false });
            this.pushNotification('wifi-off', 'Mất kết nối Supabase', 'Đang thử kết nối lại', 'alert');
          }
        });

      // Fetch initial state
      const { data, error } = await supabase
        .from('device_states')
        .select('*')
        .eq('device_id', this.deviceId)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();

      if (error) {
        console.error('[SupabaseService] Error fetching initial state:', error);
      } else if (data) {
        this.handleStateUpdate(data);
      }

      // Start stale check timer
      this.staleTimer = setInterval(() => {
        if (this.lastSeenAt && Date.now() - this.lastSeenAt > 15000 && this.state.wifiConnected) {
          this.commit({ wifiConnected: false });
        }
      }, 5000);

    } catch (error) {
      console.error('[SupabaseService] Start error:', error);
      this.pushNotification('system', 'Lỗi khởi động', 'Không thể kết nối Supabase', 'alert');
    }
  }

  stop() {
    if (this.stateChannel) {
      supabase.removeChannel(this.stateChannel);
      this.stateChannel = null;
    }
    if (this.staleTimer) {
      clearInterval(this.staleTimer);
      this.staleTimer = null;
    }
    this.isStarted = false;
  }

  // ---- commands -----------------------------------------------------------

  setTargetTemperature(value: number) {
    const target = clamp(round1(value), TARGET_MIN, TARGET_MAX);
    this.sendCommand({ setpoint: target });
  }

  setPeltier(on: boolean) {
    const percent = on ? this.state.coolingPower || 70 : 0;
    this.sendCommand({ peltier_on: on, peltier_percent: percent });
  }

  setPeltierPower(percent: number) {
    const power = Math.round(clamp(percent, 0, 100));
    this.sendCommand({ peltier_on: power > 0, peltier_percent: power });
  }

  setFan(on: boolean) {
    const percent = on ? this.state.fanSpeed || 60 : 0;
    this.sendCommand({ fan_percent: percent });
  }

  setFanSpeed(value: number) {
    const speed = Math.round(clamp(value, 0, 100));
    this.sendCommand({ fan_percent: speed });
  }

  setAutoMode(on: boolean) {
    this.sendCommand({ auto_enabled: on });
  }

  setMode(mode: OperatingMode) {
    this.sendCommand({ auto_enabled: true });
    this.commit({ selectedMode: mode, autoMode: true });
  }

  setWifi(connected: boolean) {
    console.warn('[SupabaseService] setWifi called, but WiFi is managed by Supabase connection');
  }

  markNotificationsRead() {
    if (this.state.notifications.every((n) => n.read)) return;
    this.commit({ notifications: this.state.notifications.map((n) => (n.read ? n : { ...n, read: true })) });
  }

  // ---- private methods ----------------------------------------------------

  private handleStateUpdate(data: DeviceState) {
    const next: Partial<CoolBoxState> = {};

    // Temperature
    if (data.temperature !== null && typeof data.temperature === 'number') {
      next.currentTemperature = Math.round(data.temperature * 100) / 100;
    } else {
      next.currentTemperature = 0;
    }

    // Target temperature
    if (typeof data.target_temperature === 'number') {
      next.targetTemperature = data.target_temperature;
    }

    // Auto mode
    if (typeof data.auto_mode === 'boolean') {
      next.autoMode = data.auto_mode;
    }

    // Peltier
    if (typeof data.peltier_on === 'boolean') {
      next.peltierOn = data.peltier_on;
    }
    if (typeof data.peltier_percent === 'number') {
      next.coolingPower = data.peltier_percent;
    }

    // Fan
    if (typeof data.fan_speed === 'number') {
      next.fanSpeed = data.fan_speed;
      next.fanOn = data.fan_speed > 0;
    }

    // WiFi connection
    if (typeof data.wifi_connected === 'boolean') {
      next.wifiConnected = data.wifi_connected;
    }

    // Check if data is fresh
    if (data.last_update !== this.lastSeenValue) {
      this.lastSeenValue = data.last_update;
      this.lastSeenAt = Date.now();
    }

    this.commit(next);

    // Notifications on state change
    const status = this.state.status;
    if (status !== this.lastStatus) {
      if (status === 'reached') {
        this.pushNotification('target', 'Đã đạt nhiệt độ mục tiêu', `${this.state.targetTemperature}°C`);
      }
      if (status === 'cooling' && this.lastStatus !== 'off') {
        this.pushNotification('cooling-on', 'Làm lạnh trở lại', `${this.state.targetTemperature}°C`);
      }
      this.lastStatus = status;
    }
  }

  private async sendCommand(command: Partial<Omit<DeviceCommand, 'device_id' | 'timestamp' | 'processed'>>) {
    if (!this.isStarted) {
      console.warn('[SupabaseService] Cannot send command: service not started');
      return;
    }

    const commandRecord: Omit<DeviceCommand, 'id' | 'created_at'> = {
      device_id: this.deviceId,
      ...command,
      timestamp: new Date().toISOString(),
      processed: false,
    };

    try {
      const { error } = await supabase.from('device_commands').insert(commandRecord);

      if (error) {
        console.error('[SupabaseService] Failed to send command:', error);
        this.pushNotification('system', 'Lỗi gửi lệnh', error.message || 'Không thể gửi lệnh đến thiết bị', 'alert');
      } else {
        console.log('[SupabaseService] Command sent:', command);
      }
    } catch (err: any) {
      console.error('[SupabaseService] Failed to send command:', err);
      this.pushNotification('system', 'Lỗi gửi lệnh', err.message || 'Không thể gửi lệnh đến thiết bị', 'alert');
    }
  }

  private pushNotification(
    kind: NotificationKind,
    title: string,
    detail: string,
    category: CoolBoxNotification['category'] = 'system',
  ) {
    const n: CoolBoxNotification = {
      id: `n${this.idCounter++}`,
      kind,
      category,
      title,
      detail,
      at: Date.now(),
      read: false,
    };
    this.commit({ notifications: [n, ...this.state.notifications].slice(0, 30) });
  }

  private commit(patch: Partial<CoolBoxState>) {
    const merged = { ...this.state, ...patch };
    merged.status = deriveStatus(merged);
    this.state = merged;
    this.listeners.forEach((l) => l());
  }
}
