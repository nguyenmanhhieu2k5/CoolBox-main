/**
 * CoolBox Edge AI — Virtual Thermal Sensor. Dữ liệu do ESP32 tự tính và ghi lên Firebase:
 *   /devices/{id}/ai/virtual_sensor   (60 s)   nhiệt độ không khí ĐO, nhiệt độ vật phẩm ƯỚC LƯỢNG, DỰ BÁO
 *   /devices/{id}/ai/thermal_learning (5 phút) trạng thái học mô hình nhiệt của tủ
 *   /devices/{id}/ai/diagnostics      (60 s)   chẩn đoán + tài nguyên ESP32
 *   /devices/{id}/ai/vts_history      (5 phút) 2 giờ gần nhất, bước 2 phút
 *   /devices/{id}/ai/object_profile   (khi đổi) vật phẩm firmware đang dùng
 * App KHÔNG tự tạo số liệu: thiếu node => "chưa có dữ liệu". Firebase bỏ giá trị null và có thể biến mảng thưa
 * thành object, nên mọi giá trị đều đi qua num()/arr() bên dưới.
 */

export type Num = number | null;

export const num = (v: unknown): Num => (typeof v === 'number' && isFinite(v) ? v : null);
export function arr(v: unknown): Num[] {
  if (Array.isArray(v)) return v.map(num);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o).map(Number).filter((k) => Number.isInteger(k) && k >= 0);
    const n = keys.length ? Math.max(...keys) + 1 : 0;
    return Array.from({ length: n }, (_, i) => num(o[String(i)]));
  }
  return [];
}
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const bool = (v: unknown): boolean => v === true;
const strs = (v: unknown): string[] =>
  (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v as object) : []).filter((x): x is string => typeof x === 'string');

export type LearningStatus = 'collecting' | 'learning' | 'validated' | 'frozen' | 'rolled_back';
export type Reach = 'reached' | 'yes' | 'maybe' | 'no' | 'unknown';

export interface VtsPred { min: number; estC: Num; loC: Num; hiC: Num }
export interface VtsObject {
  id: string;
  estC: Num; loC: Num; hiC: Num;
  elapsedMin: Num;
  validity: 'ok' | 'degraded' | 'invalid';
  calibration: 'prior' | 'calibrated';
  interval: string;
  reasons: string[];
  pred: VtsPred[];
  eta: { reach: Reach; nomMin: Num; loMin: Num; hiMin: Num; horizonMin: number; targetC: Num } | null;
  model: { tauOnMin: Num; tauOffMin: Num; scaleLo: Num; scaleHi: Num; marginC: Num; offsetC: Num };
}
export interface VirtualSensor {
  ts: Num; fw: string; model: string;
  air: { t: Num; sensorOk: boolean };
  forecast: { assumes: string; modelStatus: string; fallbackPrior: boolean; madeAgoS: Num; airC: Num[]; airSteadyC: Num } | null;
  object: VtsObject | null;
  traj: { stepMin: number; air: Num[]; est: Num[]; lo: Num[]; hi: Num[] } | null;
}
export interface VtsHStat { n: number; mae: Num; rmse: Num; max: Num; persistMae: Num; liveMae: Num }
export interface ThermalLearning {
  ts: Num; status: LearningStatus; modelVersion: number; learned: number; rejected: number; rejectedChampion: number;
  sessions: number; resets: number; rollbacks: number; rollbackReason: string; lastCheckpointTs: Num; lastSaveTs: Num;
  champion: { lagS: Num; tauBoxMin: Num; tInfC: Num; depth100C: Num } | null;
  candidates: { lagS: Num; replayRmseC: Num; tauBoxMin: Num }[];
  metrics: { skippedModeChange: number; h5: VtsHStat; h10: VtsHStat; h15: VtsHStat };
  sinceCheckpoint: { n15: number; mae15: Num; persistMae15: Num };
  checkpoint: { has: boolean; mae15: Num };
  excitation: { buckets: Num[]; bucketMin: number };
}
export interface Diagnostics {
  ts: Num; sensor: 'ok' | 'invalid' | 'stuck'; flags: string[]; cusumPos: Num; cusumNeg: Num; cusumThreshold: Num;
  residualSigmaC: Num; uptimeS: Num;
  resources: { heapFree: Num; heapMin: Num; heapLargest: Num; stackLoopFree: Num; stackCloudFree: Num; stepUsMax: Num;
    stepUsAvg: Num; forecastUsMax: Num; forecastUsLast: Num; vtsRamBytes: Num };
}
export interface VtsHistory { ts: Num; stepS: number; pts: { ageS: number; airC: Num; estC: Num; loC: Num; hiC: Num }[] }
export interface ObjectProfile {
  ts: Num; active: boolean; id: string; name: string; kind: string; volumeMl: Num; t0LoC: Num; t0HiC: Num; targetC: Num;
  placedAt: Num; acceptedAt: Num; calibration: string; restored: boolean;
}
export interface CommandAck { id: string; status: string; at: Num }

const o = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const hstat = (v: unknown): VtsHStat => {
  const s = o(v);
  return { n: num(s.n) ?? 0, mae: num(s.mae), rmse: num(s.rmse), max: num(s.max), persistMae: num(s.persistMae), liveMae: num(s.liveMae) };
};

export function parseVirtualSensor(v: unknown): VirtualSensor | null {
  if (!v || typeof v !== 'object') return null;
  const s = o(v);
  const f = s.forecast ? o(s.forecast) : null;
  const ob = s.object ? o(s.object) : null;
  const tj = s.traj ? o(s.traj) : null;
  return {
    ts: num(s.ts), fw: str(s.fw), model: str(s.model),
    air: { t: num(o(s.air).t), sensorOk: bool(o(s.air).sensorOk) },
    forecast: f ? { assumes: str(f.assumes), modelStatus: str(f.modelStatus), fallbackPrior: bool(f.fallbackPrior),
      madeAgoS: num(f.madeAgoS), airC: arr(f.airC), airSteadyC: num(f.airSteadyC) } : null,
    object: ob ? {
      id: str(ob.id), estC: num(ob.estC), loC: num(ob.loC), hiC: num(ob.hiC), elapsedMin: num(ob.elapsedMin),
      validity: (str(ob.validity, 'ok') as VtsObject['validity']), calibration: str(ob.calibration) === 'calibrated' ? 'calibrated' : 'prior',
      interval: str(ob.interval), reasons: strs(ob.reasons),
      pred: (Array.isArray(ob.pred) ? ob.pred : ob.pred ? Object.values(o(ob.pred)) : []).map((p) => {
        const q = o(p);
        return { min: num(q.min) ?? 0, estC: num(q.estC), loC: num(q.loC), hiC: num(q.hiC) };
      }),
      eta: ob.eta ? { reach: (str(o(ob.eta).reach, 'unknown') as Reach), nomMin: num(o(ob.eta).nomMin), loMin: num(o(ob.eta).loMin),
        hiMin: num(o(ob.eta).hiMin), horizonMin: num(o(ob.eta).horizonMin) ?? 240, targetC: num(o(ob.eta).targetC) } : null,
      model: { tauOnMin: num(o(ob.model).tauOnMin), tauOffMin: num(o(ob.model).tauOffMin), scaleLo: num(o(ob.model).scaleLo),
        scaleHi: num(o(ob.model).scaleHi), marginC: num(o(ob.model).marginC), offsetC: num(o(ob.model).offsetC) },
    } : null,
    traj: tj ? { stepMin: num(tj.stepMin) ?? 10, air: arr(tj.air), est: arr(tj.est), lo: arr(tj.lo), hi: arr(tj.hi) } : null,
  };
}

export function parseLearning(v: unknown): ThermalLearning | null {
  if (!v || typeof v !== 'object') return null;
  const s = o(v);
  const ch = s.champion ? o(s.champion) : null;
  const m = o(s.metrics);
  const cands = Array.isArray(s.candidates) ? s.candidates : s.candidates ? Object.values(o(s.candidates)) : [];
  return {
    ts: num(s.ts), status: (str(s.status, 'collecting') as LearningStatus), modelVersion: num(s.modelVersion) ?? 0,
    learned: num(s.learned) ?? 0, rejected: num(s.rejected) ?? 0, rejectedChampion: num(s.rejectedChampion) ?? 0,
    sessions: num(s.sessions) ?? 0, resets: num(s.resets) ?? 0, rollbacks: num(s.rollbacks) ?? 0,
    rollbackReason: str(s.rollbackReason), lastCheckpointTs: num(s.lastCheckpointTs), lastSaveTs: num(s.lastSaveTs),
    champion: ch ? { lagS: num(ch.lagS), tauBoxMin: num(ch.tauBoxMin), tInfC: num(ch.tInfC), depth100C: num(ch.depth100C) } : null,
    candidates: cands.map((c) => ({ lagS: num(o(c).lagS), replayRmseC: num(o(c).replayRmseC), tauBoxMin: num(o(c).tauBoxMin) })),
    metrics: { skippedModeChange: num(m.skippedModeChange) ?? 0, h5: hstat(m.h5), h10: hstat(m.h10), h15: hstat(m.h15) },
    sinceCheckpoint: { n15: num(o(s.sinceCheckpoint).n15) ?? 0, mae15: num(o(s.sinceCheckpoint).mae15),
      persistMae15: num(o(s.sinceCheckpoint).persistMae15) },
    checkpoint: { has: bool(o(s.checkpoint).has), mae15: num(o(s.checkpoint).mae15) },
    excitation: { buckets: arr(o(s.excitation).buckets), bucketMin: num(o(s.excitation).bucketMin) ?? 30 },
  };
}

export function parseDiagnostics(v: unknown): Diagnostics | null {
  if (!v || typeof v !== 'object') return null;
  const s = o(v);
  const r = o(s.resources);
  return {
    ts: num(s.ts), sensor: (str(s.sensor, 'ok') as Diagnostics['sensor']), flags: strs(s.flags), cusumPos: num(s.cusumPos),
    cusumNeg: num(s.cusumNeg), cusumThreshold: num(s.cusumThreshold), residualSigmaC: num(s.residualSigmaC), uptimeS: num(s.uptimeS),
    resources: { heapFree: num(r.heapFree), heapMin: num(r.heapMin), heapLargest: num(r.heapLargest), stackLoopFree: num(r.stackLoopFree),
      stackCloudFree: num(r.stackCloudFree), stepUsMax: num(r.stepUsMax), stepUsAvg: num(r.stepUsAvg),
      forecastUsMax: num(r.forecastUsMax), forecastUsLast: num(r.forecastUsLast), vtsRamBytes: num(r.vtsRamBytes) },
  };
}

export function parseHistory(v: unknown): VtsHistory | null {
  if (!v || typeof v !== 'object') return null;
  const s = o(v);
  const raw = Array.isArray(s.pts) ? s.pts : s.pts ? Object.values(o(s.pts)) : [];
  const pts = raw.map((p) => arr(p)).filter((p) => p[0] != null)
    .map((p) => ({ ageS: p[0] as number, airC: p[1] ?? null, estC: p[2] ?? null, loC: p[3] ?? null, hiC: p[4] ?? null }));
  return { ts: num(s.ts), stepS: num(s.stepS) ?? 120, pts };
}

export function parseProfile(v: unknown): ObjectProfile | null {
  if (!v || typeof v !== 'object') return null;
  const s = o(v);
  return {
    ts: num(s.ts), active: bool(s.active), id: str(s.id), name: str(s.name), kind: str(s.kind), volumeMl: num(s.volumeMl),
    t0LoC: num(s.t0LoC), t0HiC: num(s.t0HiC), targetC: num(s.targetC), placedAt: num(s.placedAt), acceptedAt: num(s.acceptedAt),
    calibration: str(s.calibration), restored: bool(s.restored),
  };
}

export function parseAck(v: unknown): CommandAck | null {
  if (!v || typeof v !== 'object') return null;
  const s = o(v);
  return { id: str(s.id), status: str(s.status), at: num(s.at) };
}
