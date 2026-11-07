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
import { loadDeviceConfig, type DeviceConfig } from './storage';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

interface ESP32StatusResponse {
  temp: number | null;
  setpoint: number;
  auto: boolean;
  tec: { on: boolean; percent: number; locked: boolean; lockReason?: string };
  fan: { percent: number };
  power: {
    voltage: number | null;
    current: number | null;
    watts: number | null;
    totalWh: number;
    sessionWh: number;
  };
  wifi: { connected: boolean; ssid: string; ip: string };
}

function deriveStatus(s: Pick<CoolBoxState, 'peltierOn' | 'currentTemperature' | 'targetTemperature'>): CoolingStatus {
  if (!s.peltierOn) return 'off';
  return s.currentTemperature - s.targetTemperature > 0.25 ? 'cooling' : 'reached';
}

/**
 * Real ESP32 implementation: polls /api/status every 2s, sends commands via POST endpoints.
 * Handles connection loss, timeout, and sensor errors gracefully.
 */
export class ESP32CoolBoxService implements CoolBoxService {
  private state: CoolBoxState;
  private listeners = new Set<Listener>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private config: DeviceConfig | null = null;
  private idCounter = 100;
  private lastStatus: CoolingStatus;
  private consecutiveErrors = 0;
  private lastErrorLog = 0;

  constructor() {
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
    if (this.pollTimer) return;

    try {
      this.config = await loadDeviceConfig();
      if (!this.config) {
        console.warn('[ESP32Service] No device config found. Please set device IP first.');
        this.commit({ wifiConnected: false });
        return;
      }
      console.log(`[ESP32Service] Starting with device ${this.config.ip}:${this.config.port}`);
      this.pollTimer = setInterval(() => this.poll(), 2000);
      // Poll immediately
      this.poll();
    } catch (err) {
      console.error('[ESP32Service] Failed to start:', err);
      this.commit({ wifiConnected: false });
    }
  }

  stop() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  // ---- commands -----------------------------------------------------------

  setTargetTemperature(value: number) {
    const target = clamp(round1(value), TARGET_MIN, TARGET_MAX);
    this.sendCommand('POST', '/api/setpoint', { value: target });
  }

  setPeltier(on: boolean) {
    // On ESP32, peltier is controlled via percent: 0 = off, >0 = on (manual mode)
    // To turn on, set a reasonable default (e.g. 70%)
    const percent = on ? 70 : 0;
    this.sendCommand('POST', '/api/tec', { percent });
  }

  setPeltierPower(percent: number) {
    const power = Math.round(clamp(percent, 0, 100));
    this.sendCommand('POST', '/api/tec', { percent: power });
  }

  setFan(on: boolean) {
    // If turning on, restore fanSpeed; if off, set to 0
    const percent = on ? this.state.fanSpeed || 60 : 0;
    this.sendCommand('POST', '/api/fan', { percent });
  }

  setFanSpeed(value: number) {
    const speed = Math.round(clamp(value, 0, 100));
    this.sendCommand('POST', '/api/fan', { percent: speed });
  }

  setAutoMode(on: boolean) {
    this.sendCommand('POST', '/api/auto', { enabled: on });
  }

  setMode(mode: OperatingMode) {
    // For now, just enable auto mode when mode is selected
    // In future, could map modes to different setpoints or fan speeds on ESP32
    this.sendCommand('POST', '/api/auto', { enabled: true });
    this.commit({ selectedMode: mode, autoMode: true });
  }

  setWifi(connected: boolean) {
    // WiFi is managed by ESP32 itself; this is read-only from app perspective
    console.warn('[ESP32Service] setWifi called, but WiFi is managed by ESP32');
  }

  markNotificationsRead() {
    if (this.state.notifications.every((n) => n.read)) return;
    this.commit({ notifications: this.state.notifications.map((n) => (n.read ? n : { ...n, read: true })) });
  }

  // ---- polling & commands -------------------------------------------------

  private async poll() {
    if (!this.config) return;
    const url = `http://${this.config.ip}:${this.config.port}/api/status`;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000); // 5s timeout
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (!resp.ok) {
        this.handlePollError(`HTTP ${resp.status}`);
        return;
      }

      const data: ESP32StatusResponse = await resp.json();
      this.handleStatusUpdate(data);
      this.consecutiveErrors = 0;
    } catch (err: any) {
      this.handlePollError(err.message || 'Network error');
    }
  }

  private handleStatusUpdate(data: ESP32StatusResponse) {
    const next: Partial<CoolBoxState> = {};

    // Temperature
    if (data.temp !== null && typeof data.temp === 'number') {
      next.currentTemperature = Math.round(data.temp * 100) / 100;
    } else {
      // Sensor error: show 0 and mark as invalid
      next.currentTemperature = 0;
    }

    // Setpoint
    if (typeof data.setpoint === 'number') {
      next.targetTemperature = data.setpoint;
    }

    // Auto mode
    if (typeof data.auto === 'boolean') {
      next.autoMode = data.auto;
    }

    // TEC
    if (data.tec) {
      next.peltierOn = data.tec.on;
      // Cooling power approximation: use TEC percent
      next.coolingPower = data.tec.percent || 0;
    }

    // Fan
    if (data.fan) {
      const fanPct = data.fan.percent || 0;
      next.fanSpeed = fanPct;
      next.fanOn = fanPct > 0;
    }

    // WiFi status (ESP32's own WiFi, not app connection)
    if (data.wifi) {
      next.wifiConnected = data.wifi.connected;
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

  private handlePollError(message: string) {
    this.consecutiveErrors++;
    const now = Date.now();
    // Log once per 10s to avoid spam
    if (now - this.lastErrorLog > 10000) {
      console.warn(`[ESP32Service] Poll error (x${this.consecutiveErrors}): ${message}`);
      this.lastErrorLog = now;
    }
    // After 3 consecutive errors, mark as offline
    if (this.consecutiveErrors >= 3 && this.state.wifiConnected) {
      this.commit({ wifiConnected: false });
      this.pushNotification('wifi-off', 'Mất kết nối với thiết bị', 'Đang thử kết nối lại', 'alert');
    }
  }

  private async sendCommand(method: string, path: string, body?: any) {
    if (!this.config) {
      console.warn('[ESP32Service] Cannot send command: no device config');
      return;
    }
    const url = `http://${this.config.ip}:${this.config.port}${path}`;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!resp.ok) {
        const text = await resp.text();
        console.warn(`[ESP32Service] Command failed: ${method} ${path} -> ${resp.status} ${text}`);
        return;
      }

      // Success: poll immediately to get updated state
      this.poll();
    } catch (err: any) {
      console.warn(`[ESP32Service] Command error: ${method} ${path} -> ${err.message}`);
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
