import { ref, onValue } from 'firebase/database';
import { database } from '../config/firebase';
import { CommandFields, writeCommand } from './commands';
import { dutyToLevel, levelToDuty } from './tecLevel';
import type { ForecastInput, ThermalReading } from './temperatureForecast';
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

/**
 * Khi kéo slider / núm xoay, ghi lệnh lên Firebase tối đa 1 lần mỗi khoảng này.
 * Giá trị cuối cùng luôn được gửi. Trước đây mỗi lần di ngón tay đều ghi một lệnh (hàng chục lệnh mỗi giây).
 */
const WRITE_INTERVAL_MS = 250;
/**
 * ESP32 chỉ đọc lệnh MỚI NHẤT vì node /commands bị ghi đè. Vì vậy các trường vừa gửi trong khoảng này
 * được gửi kèm lệnh kế tiếp, để hai thao tác liền nhau (ví dụ chỉnh quạt rồi chỉnh sò) không làm mất thao tác đầu.
 */
const CARRY_MS = 6000;
/**
 * Giá trị người dùng vừa đặt được hiện ngay trên app. Nếu sau khoảng này ESP32 vẫn chưa báo về đúng giá trị đó
 * (mất mạng, TEC bị khóa, ...) thì app hiện lại giá trị thật của thiết bị.
 */
const PENDING_MS = 10000;
/**
 * Không có lastUpdate mới trong khoảng này => coi tủ mất kết nối.
 * Firmware chỉ gửi /state khi có thay đổi, nếu không thì 30 s/lần (CBCLOUD_STATE_HEARTBEAT_MS).
 * Ngưỡng cũ 15 s nhỏ hơn 30 s nên lúc nhiệt độ ổn định app báo "Mất kết nối" giả rồi lại tự hết.
 * 45 s = heartbeat 30 s + 15 s dự phòng cho trễ mạng / HTTPS.
 */
const STALE_MS = 45000;

/** Các trường app hiển thị trước khi thiết bị xác nhận (cập nhật lạc quan). */
type PendingKey = 'targetTemperature' | 'coolingPower' | 'peltierOn' | 'fanSpeed' | 'fanOn' | 'autoMode';
type PendingPatch = Partial<Pick<CoolBoxState, PendingKey>>;

/** Sai số chấp nhận khi so giá trị thiết bị báo về với giá trị người dùng đặt (duty PWM làm tròn lệch ±1 %). */
const TOLERANCE: Record<PendingKey, number> = {
  targetTemperature: 0.05,
  coolingPower: 1,
  fanSpeed: 1,
  peltierOn: 0,
  fanOn: 0,
  autoMode: 0,
};

/** Trường lệnh -> trường trạng thái cho biết ESP32 đã áp dụng lệnh đó. */
const CONFIRMED_BY: Partial<Record<keyof CommandFields, PendingKey>> = {
  setpoint: 'targetTemperature',
  peltier: 'coolingPower',
  fan: 'fanSpeed',
  auto: 'autoMode',
};

function sameValue(key: PendingKey, a: unknown, b: unknown) {
  return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= TOLERANCE[key] : a === b;
}

interface FirebaseDeviceState {
  temperature: number | null;
  temperatureReal?: number | null;
  sensorOk?: boolean;
  boot?: string;
  ts?: number;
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
 *
 * Để điều khiển mượt như bản mô phỏng:
 *  - setter cập nhật giao diện NGAY (không chờ ESP32 đọc lệnh rồi gửi trạng thái về);
 *  - lệnh được gộp và giới hạn tần suất ghi (WRITE_INTERVAL_MS);
 *  - trạng thái cũ từ ESP32 không kéo slider giật ngược lại trong lúc lệnh đang trên đường (PENDING_MS).
 */
export class FirebaseCoolBoxService implements CoolBoxService {
  private state: CoolBoxState;
  private listeners = new Set<Listener>();
  private deviceId: string;
  private stateRef: any;
  private unsubscribeState: (() => void) | null = null;
  private idCounter = 100;
  private lastStatus: CoolingStatus;
  private isStarted = false;
  private lastSeenValue: number | null = null;
  private lastSeenAt = 0;
  private forecastHistory: ThermalReading[] = [];
  private staleTimer: ReturnType<typeof setInterval> | null = null;

  /** Giá trị THẬT do ESP32 báo về lần gần nhất (để trả lại khi giá trị lạc quan hết hạn). */
  private device: Partial<CoolBoxState> = {};
  /** Giá trị người dùng vừa đặt, chờ ESP32 xác nhận. */
  private pending = new Map<PendingKey, { value: unknown; until: number }>();
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  /** Lệnh chờ ghi + thời điểm đặt từng trường (để gửi kèm trong CARRY_MS). */
  private outbox: CommandFields = {};
  private outboxAt: Partial<Record<keyof CommandFields, number>> = {};
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private lastWriteAt = 0;

  constructor(deviceId: string = 'coolbox-001') {
    this.deviceId = deviceId;
    this.stateRef = ref(database, `devices/${deviceId}/state`);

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
      if (this.lastSeenAt && Date.now() - this.lastSeenAt > STALE_MS && this.state.wifiConnected) {
        this.commit({ wifiConnected: false });
      }
    }, 5000);

    this.commit({ wifiConnected: true });
    this.pushNotification('wifi-on', 'Đã kết nối Firebase', 'Sẵn sàng điều khiển thiết bị', 'system');
  }

  stop() {
    if (this.unsubscribeState) {
      this.unsubscribeState();
      this.unsubscribeState = null;
    }
    if (this.staleTimer) clearInterval(this.staleTimer);
    this.staleTimer = null;
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    // gửi nốt lệnh đang chờ thay vì bỏ mất thao tác cuối của người dùng
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flush();
    }
    this.isStarted = false;
  }

  // ---- commands -----------------------------------------------------------

  setTargetTemperature(value: number) {
    const target = clamp(round1(value), TARGET_MIN, TARGET_MAX);
    // núm xoay gọi hàm này ở MỌI lần di ngón tay, kể cả khi giá trị (làm tròn 0.5) không đổi
    if (target === this.state.targetTemperature) return;
    this.optimistic({ targetTemperature: target });
    this.queueCommand({ setpoint: target });
  }

  // Firmware: đặt công suất sò / quạt => chuyển sang THỦ CÔNG (cbhwSetTecPercent / cbhwSetFanPercent).
  // coolingPower trên app là MỨC LÀM LẠNH; lệnh gửi xuống ESP32 là duty THẬT (xem tecLevel.ts).
  // Giá trị lạc quan là mức của chính duty sẽ gửi, nên khớp đúng với số ESP32 báo về.
  setPeltier(on: boolean) {
    const duty = on ? levelToDuty(this.state.coolingPower || 70) : 0;
    this.optimistic({ peltierOn: on && duty > 0, coolingPower: dutyToLevel(duty), autoMode: false });
    this.queueCommand({ peltier: { on, percent: duty } });
  }

  setPeltierPower(level: number) {
    const duty = levelToDuty(clamp(level, 0, 100));
    this.optimistic({ peltierOn: duty > 0, coolingPower: dutyToLevel(duty), autoMode: false });
    this.queueCommand({ peltier: { on: duty > 0, percent: duty } });
  }

  setFan(on: boolean) {
    const percent = on ? this.state.fanSpeed || 60 : 0;
    this.optimistic({ fanOn: percent > 0, fanSpeed: percent, autoMode: false });
    this.queueCommand({ fan: { percent } });
  }

  setFanSpeed(value: number) {
    const speed = Math.round(clamp(value, 0, 100));
    this.optimistic({ fanOn: speed > 0, fanSpeed: speed, autoMode: false });
    this.queueCommand({ fan: { percent: speed } });
  }

  setAutoMode(on: boolean) {
    if (on) this.releasePending('coolingPower', 'peltierOn', 'fanSpeed', 'fanOn'); // tự động: ESP32 tự quyết công suất
    this.optimistic({ autoMode: on });
    this.queueCommand({ auto: { enabled: on } });
  }

  setMode(mode: OperatingMode) {
    this.releasePending('coolingPower', 'peltierOn', 'fanSpeed', 'fanOn');
    this.optimistic({ autoMode: true });
    this.commit({ selectedMode: mode });
    this.queueCommand({ auto: { enabled: true } });
  }

  setWifi(connected: boolean) {
    console.warn('[FirebaseService] setWifi called, but WiFi is managed by Firebase connection');
  }

  markNotificationsRead() {
    if (this.state.notifications.every((n) => n.read)) return;
    this.commit({ notifications: this.state.notifications.map((n) => (n.read ? n : { ...n, read: true })) });
  }

  // ---- private methods ----------------------------------------------------

  private readForecastInput(data: FirebaseDeviceState): ForecastInput | undefined {
    const { temperatureReal: temp, temperature: display, peltierPercent: duty, boot, ts } = data;
    if (!data.sensorOk || !boot || typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0 ||
        typeof temp !== 'number' || !Number.isFinite(temp) || typeof display !== 'number' ||
        !Number.isFinite(display) || !Number.isFinite(duty) || duty < 0 || duty > 100) {
      this.forecastHistory = [];
      return undefined;
    }
    const current = { ts, boot, temp, display, duty };
    this.forecastHistory = this.forecastHistory.filter(r => r.boot === boot && r.ts < ts && ts - r.ts <= 90_000);
    let previous: ThermalReading | undefined;
    for (const reading of this.forecastHistory) {
      const age = ts - reading.ts;
      if (age >= 30_000 && (!previous || Math.abs(age - 60_000) < Math.abs(ts - previous.ts - 60_000))) {
        previous = reading;
      }
    }
    this.forecastHistory.push(current);
    return { deviceId: this.deviceId, current, previous };
  }

  private handleStateUpdate(data: FirebaseDeviceState) {
    const next: Partial<CoolBoxState> = { forecastInput: this.readForecastInput(data) };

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
      next.tecDuty = data.peltierPercent; // duty thật
      next.coolingPower = dutyToLevel(data.peltierPercent); // mức làm lạnh hiển thị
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

    // Mốc để staleTimer biết tủ còn gửi dữ liệu (xem STALE_MS)
    if (data.lastUpdate !== this.lastSeenValue) {
      this.lastSeenValue = data.lastUpdate;
      this.lastSeenAt = Date.now();
    }

    this.device = { ...this.device, ...next };

    // Trạng thái này có thể được ESP32 gửi TRƯỚC khi nó đọc lệnh mới: không để nó kéo slider / núm về giá trị cũ.
    const now = Date.now();
    for (const [key, p] of this.pending) {
      if (!(key in next)) continue;
      if (sameValue(key, next[key], p.value) || now >= p.until) {
        this.pending.delete(key); // thiết bị đã áp dụng (hoặc quá hạn: hiện giá trị thật)
      } else {
        delete next[key];
      }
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

  /** Hiện ngay giá trị người dùng vừa đặt; giữ nó cho tới khi ESP32 báo về đúng giá trị hoặc hết PENDING_MS. */
  private optimistic(patch: PendingPatch) {
    const until = Date.now() + PENDING_MS;
    for (const key of Object.keys(patch) as PendingKey[]) {
      this.pending.set(key, { value: patch[key], until });
    }
    this.commit(patch);
    this.schedulePendingCheck();
  }

  /** Bỏ giữ các trường này: lần cập nhật sau từ ESP32 sẽ hiện giá trị thật. */
  private releasePending(...keys: PendingKey[]) {
    keys.forEach((k) => this.pending.delete(k));
  }

  private schedulePendingCheck() {
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    if (this.pending.size === 0) return;
    const earliest = Math.min(...Array.from(this.pending.values(), (p) => p.until));
    this.pendingTimer = setTimeout(this.expirePending, Math.max(0, earliest - Date.now()) + 50);
  }

  /** Thiết bị không xác nhận kịp (ví dụ mất mạng): trả giao diện về giá trị thật cuối cùng của ESP32. */
  private expirePending = () => {
    this.pendingTimer = null;
    const now = Date.now();
    const revert: Partial<CoolBoxState> = {};
    for (const [key, p] of this.pending) {
      if (now < p.until) continue;
      this.pending.delete(key);
      if (key in this.device) Object.assign(revert, { [key]: this.device[key] });
    }
    if (Object.keys(revert).length) this.commit(revert);
    this.schedulePendingCheck();
  };

  /** Gộp lệnh rồi ghi theo nhịp WRITE_INTERVAL_MS (ghi ngay nếu đã lâu không ghi). */
  private queueCommand(fields: CommandFields) {
    if (!this.isStarted) {
      console.warn('[FirebaseService] Cannot send command: service not started');
      return;
    }

    // Thứ tự áp dụng trên ESP32 cố định (sò/quạt rồi mới auto), nên bỏ trường cũ mâu thuẫn với thao tác mới:
    // đặt sò/quạt (=> thủ công) sau khi bật tự động thì không gửi kèm "auto: bật" nữa, và ngược lại.
    if (fields.peltier || fields.fan) this.dropFromOutbox('auto', 'ai');
    if (fields.auto || fields.ai) this.dropFromOutbox('peltier', 'fan');

    const now = Date.now();
    Object.assign(this.outbox, fields);
    for (const key of Object.keys(fields) as (keyof CommandFields)[]) this.outboxAt[key] = now;

    if (this.flushTimer) return; // đã hẹn ghi: giá trị mới nhất sẽ đi cùng lần ghi đó
    const wait = Math.max(0, this.lastWriteAt + WRITE_INTERVAL_MS - now);
    this.flushTimer = setTimeout(this.flush, wait);
  }

  private dropFromOutbox(...keys: (keyof CommandFields)[]) {
    for (const key of keys) {
      delete this.outbox[key];
      delete this.outboxAt[key];
    }
  }

  private flush = () => {
    this.flushTimer = null;
    const now = Date.now();
    const command: CommandFields = {};
    for (const key of Object.keys(this.outbox) as (keyof CommandFields)[]) {
      const at = this.outboxAt[key] ?? 0;
      // trường mới đặt từ lần ghi trước: luôn gửi. Trường cũ: chỉ gửi kèm khi ESP32 CHƯA xác nhận,
      // để không ghi đè thay đổi người dùng vừa làm trên màn TFT.
      const fresh = at >= this.lastWriteAt;
      const confirmKey = CONFIRMED_BY[key];
      const unconfirmed = confirmKey !== undefined && this.pending.has(confirmKey);
      if (fresh || (unconfirmed && now - at <= CARRY_MS)) Object.assign(command, { [key]: this.outbox[key] });
      else this.dropFromOutbox(key);
    }
    if (Object.keys(command).length === 0) return;

    this.lastWriteAt = now;
    writeCommand(this.deviceId, command).catch((err: any) => {
      console.error('[FirebaseService] Failed to send command:', err);
      this.pushNotification('system', 'Lỗi gửi lệnh', err?.message || 'Không thể gửi lệnh đến thiết bị', 'alert');
    });
  };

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
