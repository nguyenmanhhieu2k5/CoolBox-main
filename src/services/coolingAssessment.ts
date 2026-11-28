/** Same five-minute ARX residual and two-window decision as cooling_monitor.assess. */
export interface CoolingProfile {
  deviceId: string; theta: number[]; window: number; minDuty: number; marginC: number;
  useDisplay: boolean; thresholdC: number; minSamples: number;
}
interface Minute { at: number; temp: number; control: number; duty: number; sp: number }
/** Latest warning episode among the fetched minutes. It may already be over. */
export interface CoolingEpisode { since: number; until: number; peak: number; ongoing: boolean }
export interface CoolingStatus {
  state: 'offline' | 'waiting' | 'standby' | 'normal' | 'warning' | 'sensor';
  at?: number; since?: number; boot?: string; excess?: number; episode?: CoolingEpisode;
}
const MIN = 60_000;
const numeric = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object';

function excess(run: Minute[], end: number, p: CoolingProfile) {
  const start = end - p.window;
  if (start < 1) return null;
  const first = run[start];
  let prev = run[start - 1].temp, prevDuty = run[start - 1].duty, temp = first.temp, dutySum = 0;
  const [a, b, bias, inertia, lag] = p.theta;
  for (let i = start; i <= end; i++) {
    const m = run[i];
    if (m.control < m.sp + p.marginC) return null;
    if (i === end) break;
    const next = temp + a * temp + b * m.duty / 100 + bias + inertia * (temp - prev) + lag * prevDuty / 100;
    prev = temp;
    temp = next;
    prevDuty = m.duty;
    dutySum += m.duty;
  }
  return dutySum / p.window >= p.minDuty ? run[end].temp - temp : null;
}

export function assessBatches(p: CoolingProfile, boot: string, batches: unknown, now: number): CoolingStatus {
  const samples = new Map<number, Record<string, unknown>>();
  for (const batch of Object.values(object(batches) ? batches : {})) {
    if (!object(batch) || batch.boot !== boot || (batch.dev && batch.dev !== p.deviceId) || !object(batch.s)) continue;
    for (const s of Object.values(batch.s)) {
      if (object(s) && numeric(s.q) && numeric(s.ts) && s.ts <= now) samples.set(s.q, s);
    }
  }
  const buckets = new Map<number, Record<string, unknown>[]>();
  let last = 0;
  const ordered = [...samples.values()].sort((a, b) => Number(a.ts) - Number(b.ts));
  for (const [i, reading] of ordered.entries()) {
    let s = reading;
    const ts = Number(s.ts);
    const before = ordered[i - 1], after = ordered[i + 1];
    if (numeric(s.t) && numeric(before?.t) && numeric(after?.t) &&
        ts - Number(before.ts) <= 35_000 && Number(after.ts) - ts <= 35_000) {
      const left = s.t - before.t, right = s.t - after.t;
      if (left * right > 0 && Math.min(Math.abs(left), Math.abs(right)) > 1.5) s = { ...s, ok: false };
    }
    if (ts - last > 35_000) buckets.clear();
    last = ts;
    const at = Math.floor(ts / MIN) * MIN;
    const bucket = buckets.get(at) ?? [];
    bucket.push(s);
    buckets.set(at, bucket);
  }
  if (!last || now-last > 120_000) return { state: 'waiting' };
  let run: Minute[] = [];
  for (const [at, bucket] of buckets) {
    if (at + MIN > now) break;
    const valid = bucket.every(s => (s.ok === 1 || s.ok === true) && !s.lock && numeric(s.t) && s.t >= -20 && s.t <= 60 &&
      numeric(s.tec) && s.tec >= 0 && s.tec <= 100 && numeric(s.sp) && s.sp >= 0 && s.sp <= 30);
    if (!valid || bucket.length < p.minSamples) { run = []; continue; }
    const mean = (field: string) => bucket.reduce((v, s) => v + Number(s[field]), 0) / bucket.length;
    const temp = mean('t');
    run.push({ at, temp, control: p.useDisplay && bucket.every(s => numeric(s.td)) ? mean('td') : temp,
      duty: mean('tec'), sp: Number(bucket[bucket.length-1].sp) });
  }
  const end = run.length-1;
  if (run.length < p.window + 2 || now - (run[end].at + MIN) >= 120_000) return { state: 'waiting' };
  const at = run[end].at+MIN;
  const scores = run.map((_, i) => excess(run, i, p));
  const above = (i: number) => i >= 0 && scores[i] != null && scores[i]! > p.thresholdC;
  const alarm = (i: number) => above(i) && above(i - 1);
  // Android runs the background check 15 minutes or more apart. Keep the latest episode in the
  // fetched window so a short warming between two checks is still recorded.
  let latest = end;
  while (latest > 0 && !alarm(latest)) latest--;
  let episode: CoolingEpisode | undefined;
  if (alarm(latest)) {
    let first = latest;
    while (alarm(first - 1)) first--;
    episode = { since: run[first].at + MIN, until: run[latest].at + MIN, ongoing: latest === end,
      peak: Math.max(...scores.slice(first, latest + 1).map(v => v ?? -Infinity)) };
  }
  const value = scores[end];
  if (value == null) return { state: 'standby', at, boot, episode };
  if (!alarm(end)) return { state: 'normal', at, boot, episode };
  return { state: 'warning', at, boot, since: episode!.since, excess: value, episode };
}
