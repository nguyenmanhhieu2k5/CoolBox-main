export interface ThermalReading {
  ts: number;
  boot: string;
  temp: number;
  display: number;
  duty: number;
}

export interface ForecastInput {
  deviceId: string;
  current: ThermalReading;
  previous?: ThermalReading;
}

export interface HomeModel {
  deviceId: string;
  version: number;
  experimental: boolean;
  theta: number[];
  displayGain: number;
  displayOffset: number;
}

/** One-minute ARX rollout with the measured TEC duty held constant. */
export function forecastAtCurrentDuty(model: HomeModel, input: ForecastInput) {
  if (model.deviceId !== input.deviceId || model.theta.length !== 5) return [];
  const { current, previous } = input;
  const [thermal, power, bias, inertia, lastPower] = model.theta;
  let temp = current.temp;
  // Scale the measured trend to the model's one-minute step. On first contact start with zero trend.
  let prior = previous ? temp - (temp - previous.temp) * 60_000 / (current.ts - previous.ts) : temp;
  const duty = current.duty / 100;
  let priorDuty = (previous?.duty ?? current.duty) / 100;
  const gain = model.displayGain;
  const offset = model.displayOffset;
  let peak = gain === 1 ? temp : Math.max(temp, (gain * temp - current.display + offset) / (gain - 1));
  const horizons = [];
  for (let minutes = 1; minutes <= 15; minutes++) {
    const next = temp + thermal * temp + power * duty + bias + inertia * (temp - prior) + lastPower * priorDuty;
    prior = temp;
    temp = next;
    priorDuty = duty;
    peak = Math.max(peak, temp);
    if (minutes % 5 === 0) {
      const display = peak - (peak - temp) * gain + offset;
      if (!Number.isFinite(display)) return [];
      horizons.push({ minutes, temp, display });
    }
  }
  return horizons;
}
