import { ref, onValue, set } from 'firebase/database';
import { database } from '../config/firebase';
import { CommandFields, writeCommand } from './commands';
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

interface FirebaseDeviceState {
  temperature: number | null;
  targetTemperature: number;
  peltierOn: boolean;
  peltierPercent: number;
  fanSpeed: number;
  autoMode: boolean;
  wifiConnected: boolean;
  lastUpdate: number;
}


function deriveStatus(s: Pick<CoolBoxState, 'peltierOn' | 'currentTemperature' | 'targetTemperature'>): CoolingStatus {
  if (!s.peltierOn) return 'off';
  return s.currentTemperature - s.targetTemperature > 0.25 ? 'cooling' : 'reached';
}

/**
 * Firebase Realtime Database implementation
 *
 * Cấu trúc database:
 * /devices/{deviceId}/
 *   - state/         : Trạng thái từ ESP32 (ESP32 ghi, App đọc)
 *   - commands/      : Lệnh từ App (App ghi, ESP32 đọc)
 *   - notifications/ : Thông báo
 */
export class FirebaseCoolBoxService implements CoolBoxService {
  private state: CoolBoxState;
  private listeners = new Set<Listener>();
  private deviceId: string;
  private stateRef: any;
  private commandsRef: any;
  private unsubscribeState: (() => void) | null = null;
  private idCounter = 100;
  private lastStatus: CoolingStatus;
  private isStarted = false;
  private lastSeenValue: number | null = null;
private lastSeenAt = 0;
private staleTimer: ReturnType<typeof setInterval> | null = null;

  constructor(deviceId: string = 'coolbox-001') {
    this.deviceId = deviceId;
    this.stateRef = ref(database, `devices/${deviceId}/state`);
    this.commandsRef = ref(database, `devices/${deviceId}/commands`);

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

    console.log(`[FirebaseService] Starting with device ${this.deviceId}`);

    // Lắng nghe thay đổi trạng thái từ ESP32
    this.unsubscribeState = onValue(
      
      this.stateRef,
      (snapshot) => {
        const data = snapshot.val() as FirebaseDeviceState | null;
        if (data) {
          this.handleStateUpdate(data);
        }
      },
      
      (error) => {
        console.error('[FirebaseService] Error reading state:', error);
        this.commit({ wifiConnected: false });
        this.pushNotification('wifi-off', 'Mất kết nối Firebase', 'Đang thử kết nối lại', 'alert');
      }
    );
    this.staleTimer = setInterval(() => {
  if (this.lastSeenAt && Date.now() - this.lastSeenAt > 15000 && this.state.wifiConnected) {
    this.commit({ wifiConnected: false });
  }
}, 5000);

    // Khởi tạo commands node nếu chưa có
    await set(this.commandsRef, {
      timestamp: Date.now()
    }).catch((err) => {
      console.error('[FirebaseService] Failed to initialize commands:', err);
    });

    this.commit({ wifiConnected: true });
    this.pushNotification('wifi-on', 'Đã kết nối Firebase', 'Sẵn sàng điều khiển thiết bị', 'system');
  }

  stop() {
    if (this.unsubscribeState) {
      this.unsubscribeState();
      this.unsubscribeState = null;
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
    this.sendCommand({ peltier: { on, percent } });
  }

  setPeltierPower(percent: number) {
    const power = Math.round(clamp(percent, 0, 100));
    this.sendCommand({ peltier: { on: power > 0, percent: power } });
  }

  setFan(on: boolean) {
    const percent = on ? this.state.fanSpeed || 60 : 0;
    this.sendCommand({ fan: { percent } });
  }

  setFanSpeed(value: number) {
    const speed = Math.round(clamp(value, 0, 100));
    this.sendCommand({ fan: { percent: speed } });
  }

  setAutoMode(on: boolean) {
    this.sendCommand({ auto: { enabled: on } });
  }

  setMode(mode: OperatingMode) {
    this.sendCommand({ auto: { enabled: true } });
    this.commit({ selectedMode: mode, autoMode: true });
  }

  setWifi(connected: boolean) {
    console.warn('[FirebaseService] setWifi called, but WiFi is managed by Firebase connection');
  }

  markNotificationsRead() {
    if (this.state.notifications.every((n) => n.read)) return;
    this.commit({ notifications: this.state.notifications.map((n) => (n.read ? n : { ...n, read: true })) });
  }

  // ---- private methods ----------------------------------------------------

  private handleStateUpdate(data: FirebaseDeviceState) {
    const next: Partial<CoolBoxState> = {};

    // Temperature
    if (data.temperature !== null && typeof data.temperature === 'number') {
      next.currentTemperature = Math.round(data.temperature * 100) / 100;
    } else {
      next.currentTemperature = 0;
    }

    // Target temperature
    if (typeof data.targetTemperature === 'number') {
      next.targetTemperature = data.targetTemperature;
    }

    // Auto mode
    if (typeof data.autoMode === 'boolean') {
      next.autoMode = data.autoMode;
    }

    // Peltier
    if (typeof data.peltierOn === 'boolean') {
      next.peltierOn = data.peltierOn;
    }
    if (typeof data.peltierPercent === 'number') {
      next.coolingPower = data.peltierPercent;
    }

    // Fan
    if (typeof data.fanSpeed === 'number') {
      next.fanSpeed = data.fanSpeed;
      next.fanOn = data.fanSpeed > 0;
    }

    // WiFi connection (ESP32's WiFi, not Firebase connection)
    if (typeof data.wifiConnected === 'boolean') {
      next.wifiConnected = data.wifiConnected;
    }

    // Check if data is stale (older than 30 seconds)
    if (data.lastUpdate !== this.lastSeenValue) {
  this.lastSeenValue = data.lastUpdate;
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

  private async sendCommand(command: CommandFields) {
    if (!this.isStarted) {

      console.warn('[FirebaseService] Cannot send command: service not started');
      return;
    }

    try {
      await writeCommand(this.deviceId, command);
      console.log('[FirebaseService] Command sent:', command);
    } catch (err: any) {
      console.error('[FirebaseService] Failed to send command:', err);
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
