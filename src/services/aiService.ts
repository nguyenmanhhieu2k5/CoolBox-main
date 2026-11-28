import { onValue, ref, update } from 'firebase/database';
import { useEffect, useSyncExternalStore } from 'react';
import { database } from '../config/firebase';
import { ObjectCommand, writeCommand } from './commands';
import recordedSession from './pretrained.json';
import type { HomeModel } from './temperatureForecast';
import {
  CommandAck, Diagnostics, ObjectProfile, ThermalLearning, VirtualSensor, VtsHistory,
  parseAck, parseDiagnostics, parseHistory, parseLearning, parseProfile, parseVirtualSensor,
} from './vtsTypes';

/**
 * CoolBox AI Intelligence — reads what the Python AI backend publishes under /devices/{id}/ai/*.
 * The default source is the training device's bundled snapshot. Live sources read Firebase.
 * Listeners are attached only while an AI screen is mounted (ref-counted) to keep Firebase traffic low.
 */

export type ControlMode = 'manual' | 'auto' | 'ai';

export interface HorizonMetric { n: number; mae: number | null; rmse: number | null; bias?: number | null; q_abs?: number | null }

export interface AiForecast {
  madeAt: number;
  originAt?: number;
  status: 'ok' | 'low' | 'unavailable';
  reasons?: string[];
  modelVersion: number | null;
  horizons?: {
    minutes: number; targetAt: number; temp: number; tempLo: number | null; tempHi: number | null;
    display: number | null; displayLo: number | null; displayHi: number | null;
  }[];
  eta?: { minutes: number | null; basis: 'display' | 'real'; note?: string } | null;
  policy?: 'hold' | 'baseline' | 'ai';
  current?: { temp: number; display: number | null; setpoint: number; duty: number; mode: ControlMode };
}

export interface AiCriterion { name: string; ok: boolean; actual: unknown; required: unknown; note?: string }

export interface AiModel {
  updatedAt: number;
  phase: 'collecting' | 'training' | 'validating' | 'deployed' | 'rejected';
  version: number | null;
  origin?: string;
  deployedAt?: number;
  trainedThrough?: number;
  trainMinutes?: number;
  updates?: number;
  lambda?: number;
  physical?: { tau_min: number | null; ambient_eq_c: number | null; cooling_depth_100_c: number | null };
  validation?: Record<string, HorizonMetric>;
  validationMeanMae?: number | null;
  baselines?: Record<string, number | null>;
  live24h?: Record<string, HorizonMetric>;
  previous?: { version: number; validationMeanMae: number | null } | null;
  evaluations?: Record<string, number>;
  lastEvaluation?: { at: number; decision: string; reason: string; holdoutMinutes: number | null;
    candidate?: number | null; meanMae?: number | null; baselineMae?: number | null } | null;
  dailyLiveMae?: { day: number; n: number; mae: number; model: number }[];
}

export interface AiDataStatus {
  samplesTotal: number; samplesUsable: number; usableHours: number; sessions: number;
  lastSampleAt: number | null; readyForTraining: boolean; criteria?: AiCriterion[];
}

export interface AiHistoryPoint {
  t: number; a: number; ad: number | null; sp: number; u: number;
  p5?: number; p10?: number; p15?: number; pd5?: number | null; pd10?: number | null; pd15?: number | null;
}

export interface AiAlert {
  id: number; kind: string; severity: 'info' | 'warning' | 'critical'; status: 'active' | 'resolved';
  firstAt: number; lastAt: number; resolvedAt: number | null; message: string;
  evidence?: Record<string, unknown>; causes?: string[]; certainty?: string; note?: string | null; action?: string | null;
}

export interface AiControl {
  updatedAt: number;
  eligibility: { eligible: boolean; criteria: AiCriterion[]; checkedAt: number };
  recommendation?: {
    duty: number; baselineDuty: number; actualDuty: number; predictedCost: { ai: number; baseline: number };
    mode: 'shadow' | 'active'; reason: string; originAt: number; modelVersion: number;
  } | null;
  note?: string | null;
  shadow24h?: { decisions: number; activeMinutes?: number; meanAbsDiffVsActual?: number; predictedCostAi?: number;
    predictedCostBaseline?: number; note?: string };
  limits?: { aiMaxDuty: number; ttlSeconds: number };
}

/** Thói quen đặt nhiệt độ — backend ghi ai/habits (coolbox_ai/habits.py). */
export type HabitDays = 'daily' | 'weekday' | 'weekend';

export interface AiHabit {
  key: string; time: string; minute: number; setpoint: number; days: HabitDays;
  /** số ngày có thói quen / số ngày tủ bật quanh giờ đó */
  support: number; observed: number; ratio: number; lastSeenAt: number;
}

export interface AiHabitAction {
  habitKey: string; occurrenceAt: number; at: number; setpoint: number; previous: number | null;
  status: 'sent' | 'applied' | 'rejected' | 'expired' | 'busy' | 'skipped_same' | string;
  leadMin: number | null; leadSource: 'model' | 'default' | 'none' | null; note: string | null; ackedAt: number | null;
}

export interface AiHabits {
  updatedAt: number;
  /** công tắc backend đọc được ở chu kỳ gần nhất */
  enabled: boolean;
  status: 'collecting' | 'learned';
  daysObserved: number; minDays: number; minRatio: number; userChanges: number;
  habits: AiHabit[];
  next: {
    habitKey: string; time: string; days: HabitDays; at: number; setpoint: number;
    /** lúc bắt đầu đổi (= giờ quen − thời gian làm lạnh trước) */
    applyAt: number; leadMin: number; leadSource: 'model' | 'default' | 'none'; leadNote: string | null;
    state: 'waiting' | 'disabled' | 'blocked' | 'sending' | 'sent' | 'done'; blockedReason: string | null;
  } | null;
  lastAction: AiHabitAction | null;
  limits?: { maxLeadMin: number; defaultLeadMin: number; graceMin: number };
}

export interface AiState {
  connected: boolean;
  model: AiModel | null;
  data: AiDataStatus | null;
  forecast: AiForecast | null;
  history: AiHistoryPoint[];
  alerts: { active: AiAlert[]; recent: AiAlert[] };
  control: AiControl | null;
  device: { controlMode: ControlMode | null; aiApplied: boolean; display: number | null; target: number | null; lastUpdate: number | null };
  habits: AiHabits | null;
  /** công tắc "theo thói quen" người dùng đặt (devices/{id}/ai_settings/habitEnabled) */
  habitEnabled: boolean | null;
  /** Edge AI trên ESP32 (cảm biến nhiệt ảo) — xem vtsTypes.ts */
  vts: { sensor: VirtualSensor | null; learning: ThermalLearning | null; diag: Diagnostics | null; history: VtsHistory | null;
    profile: ObjectProfile | null; ack: CommandAck | null };
  error: string | null;
  recording: { deviceId: string; lastSampleAt: number } | null;
  /** chỉ có ở thiết bị demo: devices/coolbox-demo/demo (backend `python -m coolbox_ai demo`) */
  demo: { simulated: boolean; archived?: boolean; label: string; note: string; updatedAt: number | null } | null;
}

/** Thiết bị DEMO MÔ PHỎNG: dữ liệu do backend sinh từ tủ giả lập, KHÔNG phải số đo thật. App không gửi lệnh nào tới nó. */
export const DEMO_DEVICE_ID = 'coolbox-demo';
const READ_ONLY = 'Chuyển sang “Tủ thật” để điều khiển thiết bị.';

const initial: AiState = {
  connected: false, model: null, data: null, forecast: null, history: [], alerts: { active: [], recent: [] },
  control: null, device: { controlMode: null, aiApplied: false, display: null, target: null, lastUpdate: null },
  habits: null, habitEnabled: null,
  vts: { sensor: null, learning: null, diag: null, history: null, profile: null, ack: null }, error: null, demo: null, recording: null,
};

const asArray = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : v && typeof v === 'object' ? (Object.values(v) as T[]) : []);

export const homeModel: HomeModel | null = recordedSession.homeModel;
export const pretrainedAi = { ...initial, ...recordedSession, habitEnabled: false } as AiState;

class AiStore {
  private state: AiState;
  private listeners = new Set<() => void>();
  private unsubs: (() => void)[] = [];
  private users = 0;

  constructor(private deviceId: string, private readonly source: AiSource) {
    this.state = source === 'pretrained' ? pretrainedAi : initial;
  }

  get readOnly() { return this.source !== 'device'; }

  getState = () => this.state;

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private commit(patch: Partial<AiState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private watch(path: string, apply: (v: unknown) => Partial<AiState>) {
    const unsub = onValue(
      ref(database, `devices/${this.deviceId}/${path}`),
      (snap) => this.commit({ ...apply(snap.val()), connected: true, error: null }),
      (err) => this.commit({ error: err.message }),
    );
    this.unsubs.push(unsub);
  }

  /** ref-counted: first user attaches listeners, last user detaches them */
  acquire() {
    if (this.source === 'pretrained') return;
    if (this.users++ > 0) return;
    this.watch('ai/model', (v) => ({ model: (v as AiModel) ?? null }));
    this.watch('ai/data_status', (v) => ({ data: (v as AiDataStatus) ?? null }));
    this.watch('ai/prediction', (v) => ({ forecast: (v as AiForecast) ?? null }));
    this.watch('ai/history', (v) => ({ history: asArray<AiHistoryPoint>((v as { points?: unknown })?.points) }));
    this.watch('ai/alerts', (v) => {
      const a = v as { active?: unknown; recent?: unknown } | null;
      return { alerts: { active: asArray<AiAlert>(a?.active), recent: asArray<AiAlert>(a?.recent) } };
    });
    this.watch('ai/control', (v) => ({ control: (v as AiControl) ?? null }));
    this.watch('ai/habits', (v) => {
      const h = v as AiHabits | null;
      return { habits: h ? { ...h, habits: asArray<AiHabit>(h.habits) } : null };
    });
    this.watch('ai_settings', (v) => ({ habitEnabled: (v as { habitEnabled?: unknown } | null)?.habitEnabled === true }));
    if (this.source === 'liveDemo') {
      this.watch('demo', (v) => {
        const d = v as { simulated?: unknown; label?: unknown; note?: unknown; updatedAt?: unknown } | null;
        return { demo: d ? { simulated: d.simulated === true, label: String(d.label ?? 'MÔ PHỎNG'), note: String(d.note ?? ''),
          updatedAt: typeof d.updatedAt === 'number' ? d.updatedAt : null } : null };
      });
    }
    // Edge AI (ESP32): từng node cập nhật riêng phần của mình trong state.vts
    const vts = (patch: Partial<AiState['vts']>) => ({ vts: { ...this.state.vts, ...patch } });
    this.watch('ai/virtual_sensor', (v) => vts({ sensor: parseVirtualSensor(v) }));
    this.watch('ai/thermal_learning', (v) => vts({ learning: parseLearning(v) }));
    this.watch('ai/diagnostics', (v) => vts({ diag: parseDiagnostics(v) }));
    this.watch('ai/vts_history', (v) => vts({ history: parseHistory(v) }));
    this.watch('ai/object_profile', (v) => vts({ profile: parseProfile(v) }));
    this.watch('commands_ack', (v) => vts({ ack: parseAck(v) }));
    this.watch('state', (v) => {
      const s = (v ?? {}) as Record<string, unknown>;
      return {
        device: {
          controlMode: (s.controlMode as ControlMode) ?? (typeof s.autoMode === 'boolean' ? (s.autoMode ? 'auto' : 'manual') : null),
          aiApplied: s.aiApplied === true,
          display: typeof s.temperature === 'number' ? s.temperature : null,
          target: typeof s.targetTemperature === 'number' ? s.targetTemperature : null,
          lastUpdate: typeof s.ts === 'number' && s.ts > 0 ? s.ts : null,
        },
      };
    });
  }

  release() {
    if (this.source === 'pretrained') return;
    if (--this.users > 0) return;
    this.users = 0;
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
  }

  /**
   * Manual / Normal Automatic / AI Adaptive. AI Adaptive is only sent when the backend reports the safety and
   * model-quality conditions as met; the firmware still falls back to its own controller if recommendations stop.
   */
  async setControlMode(mode: ControlMode): Promise<void> {
    if (this.readOnly) throw new Error(READ_ONLY);
    if (mode === 'ai' && !this.state.control?.eligibility?.eligible) {
      throw new Error('AI Adaptive chưa đủ điều kiện an toàn / chất lượng mô hình');
    }
    const fields = mode === 'manual' ? { auto: { enabled: false }, ai: { enabled: false } }
      : mode === 'auto' ? { auto: { enabled: true }, ai: { enabled: false } }
        : { auto: { enabled: true }, ai: { enabled: true } };
    await writeCommand(this.deviceId, fields);
  }

  /**
   * Bật / tắt "điều chỉnh theo thói quen". Backend đọc công tắc mỗi phút; chỉ khi BẬT nó mới gửi setpoint xuống tủ
   * (qua /commands, giống app). Tắt = AI vẫn học và hiển thị lịch nhưng không đổi gì.
   */
  async setHabitEnabled(enabled: boolean): Promise<void> {
    if (this.readOnly) throw new Error(READ_ONLY);
    await update(ref(database, `devices/${this.deviceId}/ai_settings`), { habitEnabled: enabled, updatedAt: Date.now() });
  }

  /** Khai báo / kết thúc vật phẩm cho cảm biến nhiệt ảo. Trả về id lệnh để đối chiếu commands_ack. */
  sendObject(cmd: ObjectCommand): Promise<string> {
    if (this.readOnly) return Promise.reject(new Error(READ_ONLY));
    return writeCommand(this.deviceId, { object: cmd });
  }
}

export type AiSource = 'pretrained' | 'device' | 'liveDemo';
const stores: Record<AiSource, AiStore> = {
  pretrained: new AiStore(recordedSession.recording.deviceId, 'pretrained'),
  device: new AiStore('coolbox-001', 'device'),
  liveDemo: new AiStore(DEMO_DEVICE_ID, 'liveDemo'),
};
let selectedSource: AiSource = 'pretrained';
const sourceListeners = new Set<() => void>();
const subscribeSource = (l: () => void) => {
  sourceListeners.add(l);
  return () => sourceListeners.delete(l);
};

export function setAiSource(source: AiSource): void {
  if (selectedSource === source) return;
  selectedSource = source;
  sourceListeners.forEach((l) => l());
}

export function useAiSource(): AiSource {
  return useSyncExternalStore(subscribeSource, () => selectedSource, () => selectedSource);
}

/** Store đang hiển thị — mọi lệnh từ màn AI đi qua đây (store demo từ chối gửi lệnh). */
export function activeAiStore(): AiStore {
  return stores[selectedSource];
}

/** Subscribe a screen to the AI nodes (of the selected source) while it is mounted. */
export function useAi<T>(selector: (s: AiState) => T): T {
  const store = stores[useAiSource()];
  useEffect(() => {
    store.acquire();
    return () => store.release();
  }, [store]);
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()), () => selector(store.getState()));
}
