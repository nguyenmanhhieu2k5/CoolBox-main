import React, { useState } from 'react';
import { ActivityIndicator, LayoutChangeEvent, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Line, Path, Text as SvgText } from 'react-native-svg';
import {
  Activity, CircleStop, Cpu, FlaskConical, GlassWater, Info, LucideIcon, Play, ShieldCheck, Stethoscope, Thermometer, Timer,
  TriangleAlert,
} from 'lucide-react-native';
import { colors, radius, shadow, type } from '../../theme';
import { PressableScale } from '../../components/ui/PressableScale';
import { Group, IconBadge, Row, SectionLabel, StatText } from '../../components/ui/kit';
import { AiState, activeAiStore } from '../../services/aiService';
import { Num, VtsHStat } from '../../services/vtsTypes';

/**
 * CoolBox AI – Virtual Thermal Sensor. Hiển thị đúng những gì ESP32 gửi (ai/virtual_sensor, ai/thermal_learning,
 * ai/diagnostics, ai/vts_history, ai/object_profile). Mỗi con số mang nhãn nguồn: ĐO / ƯỚC LƯỢNG / DỰ BÁO.
 */

type Section = 'object' | 'learning' | 'diag';
const SECTIONS: { key: Section; label: string }[] = [
  { key: 'object', label: 'Vật phẩm' },
  { key: 'learning', label: 'Học AI' },
  { key: 'diag', label: 'Chẩn đoán' },
];

const PURPLE = '#7C5CFF';
const TAG = {
  measured: { label: 'ĐO ĐƯỢC', fg: '#1E8E3E', bg: '#E9F8EE' },
  estimated: { label: 'ƯỚC LƯỢNG', fg: colors.primary, bg: colors.primarySoft },
  predicted: { label: 'DỰ BÁO', fg: PURPLE, bg: '#F0ECFF' },
  unvalidated: { label: 'CHƯA KIỂM CHỨNG', fg: '#B25E00', bg: '#FFF4E5' },
  declared: { label: 'NGƯỜI DÙNG KHAI BÁO', fg: colors.secondary, bg: '#F0F2F5' },
};

const LEARN: Record<string, { label: string; color: string }> = {
  collecting: { label: 'Đang thu thập dữ liệu', color: colors.secondary },
  learning: { label: 'Đang học – chưa đủ kiểm định', color: colors.warning },
  validated: { label: 'Đã kiểm định trên dự báo thật', color: colors.success },
  frozen: { label: 'Mô hình chính bị đặt lại (30 phút)', color: colors.danger },
  rolled_back: { label: 'Đã quay về bản kiểm định trước', color: colors.danger },
};

const REASON: Record<string, string> = {
  uncalibrated: 'Chưa hiệu chuẩn bằng nhiệt kế tham chiếu',
  sensor_lost: 'Mất cảm biến > 10 phút – ước lượng không hợp lệ',
  air_predicted: 'Cảm biến lỗi: đang dùng nhiệt độ không khí dự đoán',
  reboot_gap: 'ESP32 vừa khởi động lại – khoảng ước lượng đã được nới rộng',
  no_time: 'ESP32 chưa có giờ NTP – tính như vừa đặt vào',
  forecast_model_unvalidated: 'Mô hình nhiệt của tủ chưa kiểm định – dự báo kém tin cậy',
  forecast_prior_params: 'Dự báo đang dùng tham số tủ mặc định',
  assumes_pi_baseline: 'Dự báo giả định bộ điều khiển PI (AI Adaptive đang bật)',
};

const FLAG: Record<string, { text: string; hint?: string; sev: 'info' | 'warning' | 'critical' }> = {
  sensor_invalid: { text: 'DS18B20 không có số đo hợp lệ', hint: 'Kiểm tra dây DATA (GPIO19), nguồn 3V3 và điện trở kéo lên 4,7 kΩ.', sev: 'critical' },
  sensor_stuck: { text: 'Số đo đứng yên 30 phút dù công suất TEC thay đổi', hint: 'Cảm biến có thể bị kẹt hoặc tiếp xúc kém.', sev: 'warning' },
  air_predicted: { text: 'Đang dùng nhiệt độ không khí dự đoán thay cho số đo', sev: 'warning' },
  load_above_model: { text: 'Tủ ấm hơn mô hình dự đoán (tải nhiệt tăng)', hint: 'Có thể do vừa đặt vật ấm vào, cửa chưa kín, hoặc quạt/tản nhiệt mặt nóng kém.', sev: 'info' },
  colder_than_model: { text: 'Tủ lạnh hơn mô hình dự đoán', hint: 'Cảm biến có thể chạm vào mặt lạnh, hoặc nhiệt độ phòng vừa giảm.', sev: 'info' },
  forecast_error_high: { text: 'Sai số dự báo 15 phút gần đây > 1 °C', hint: 'Mô hình đang thích nghi; nếu kéo dài, kiểm tra tủ.', sev: 'warning' },
  model_frozen: { text: 'Mô hình chính bị từ chối liên tục và đã được đặt lại', sev: 'warning' },
  model_rolled_back: { text: 'Sai số tăng mạnh – đã quay về mô hình đã kiểm định', sev: 'warning' },
  tec_fault: { text: 'TEC chạy công suất cao nhưng nhiệt độ không giảm', hint: 'Kiểm tra TEC, MOSFET, keo tản nhiệt và quạt mặt nóng.', sev: 'critical' },
  no_time: { text: 'ESP32 chưa đồng bộ giờ (NTP)', sev: 'info' },
  heap_low: { text: 'RAM trống trên ESP32 thấp (< 20 KB)', sev: 'warning' },
  tec_locked: { text: 'TEC đang bị khóa an toàn', sev: 'warning' },
};
const SEV = { critical: colors.danger, warning: colors.warning, info: colors.primary };

const fmt = (v: Num | undefined, d = 1, unit = '') => (v == null || !isFinite(v) ? '—' : `${v.toFixed(d)}${unit}`);
const fmtTime = (ms: Num | undefined) => {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}/${p(d.getMonth() + 1)}`;
};
const ago = (ms: Num | undefined) => {
  if (!ms) return '—';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  return s < 90 ? `${Math.round(s)} giây trước` : s < 5400 ? `${Math.round(s / 60)} phút trước` : `${(s / 3600).toFixed(1)} giờ trước`;
};

export function VirtualSensorTab({ ai }: { ai: AiState }) {
  const [section, setSection] = useState<Section>('object');
  return (
    <View>
      <View style={[styles.card, { marginTop: 14 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconBadge icon={FlaskConical} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={type.heading}>CoolBox AI – Virtual Thermal Sensor</Text>
            <Text style={[type.caption, { marginTop: 2 }]}>Ước lượng nhiệt độ bên trong vật phẩm từ cảm biến không khí, chạy trực tiếp trên ESP32</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
          <Tag kind="measured" /><Tag kind="estimated" /><Tag kind="predicted" /><Tag kind="unvalidated" />
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
        {SECTIONS.map((s) => (
          <PressableScale key={s.key} onPress={() => setSection(s.key)} pressedScale={0.96} style={[styles.chip, section === s.key && styles.chipOn]}
            accessibilityRole="tab" accessibilityState={{ selected: section === s.key }}>
            <Text style={[type.caption, { color: section === s.key ? '#fff' : colors.text, fontWeight: '600' }]}>{s.label}</Text>
          </PressableScale>
        ))}
      </View>
      {section === 'object' ? <ObjectSection ai={ai} /> : section === 'learning' ? <LearningSection ai={ai} /> : <DiagSection ai={ai} />}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Vật phẩm
function ObjectSection({ ai }: { ai: AiState }) {
  const s = ai.vts.sensor;
  const o = s?.object ?? null;
  const prof = ai.vts.profile;
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  if (!s) {
    return <Notice icon={Info} text="ESP32 chưa gửi dữ liệu cảm biến ảo. Cần firmware 3.5 trở lên (CBVTS_ENABLE 1) và kết nối Firebase. Dữ liệu được gửi mỗi 60 giây." />;
  }
  const stop = async () => {
    setBusy(true);
    try {
      await activeAiStore().sendObject({ op: 'stop' });
    } finally {
      setBusy(false);
    }
  };
  const target = o?.eta?.targetC ?? prof?.targetC ?? null;
  const steady = s.forecast?.airSteadyC ?? null;
  return (
    <View>
      <View style={[styles.card, { marginTop: 14 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconBadge icon={Thermometer} tint="#1E8E3E" bg="#E9F8EE" size={32} />
          <Text style={[type.body, { flex: 1, marginLeft: 10 }]}>Không khí trong tủ</Text>
          <Tag kind="measured" />
        </View>
        <Text style={[type.heading, { fontSize: 30, marginTop: 8 }]}>{s.air.sensorOk ? fmt(s.air.t, 1, ' °C') : 'Lỗi cảm biến'}</Text>
        <Text style={type.caption}>DS18B20 – nhiệt độ THẬT · cập nhật {ago(s.ts)}</Text>
        {s.forecast ? (
          <View style={{ flexDirection: 'row', marginTop: 12 }}>
            {s.forecast.airC.map((v, i) => (
              <StatText key={i} label={`Dự báo +${[5, 10, 15][i]} phút`} value={fmt(v, 1, '°')} style={{ fontSize: 17, color: PURPLE }} />
            ))}
          </View>
        ) : null}
      </View>

      {o ? (
        <View style={[styles.card, { marginTop: 12 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <IconBadge icon={GlassWater} size={32} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={type.body}>{prof?.name || 'Vật phẩm'}{prof?.volumeMl ? ` · ${prof.volumeMl.toFixed(0)} ml` : ''}</Text>
              <Text style={type.caption}>Nước trong chai · đã đặt {fmt(o.elapsedMin, 0, ' phút')}</Text>
            </View>
            <Tag kind="estimated" />
          </View>
          {o.validity === 'invalid' ? (
            <Text style={[type.heading, { marginTop: 10, color: colors.danger }]}>Không ước lượng được</Text>
          ) : (
            <>
              <Text style={[type.heading, { fontSize: 34, marginTop: 8 }]}>{fmt(o.estC, 1, ' °C')}</Text>
              <Text style={type.body}>Khoảng bất định: {fmt(o.loC, 1)} – {fmt(o.hiC, 1)} °C</Text>
            </>
          )}
          {o.calibration === 'prior' ? (
            <View style={styles.warn}>
              <Text style={[type.caption, { color: '#8B4A00' }]}>
                <Text style={{ fontWeight: '700' }}>Ước lượng dựa trên mô hình vật lý – chưa được kiểm chứng thực nghiệm. </Text>
                Khoảng hiển thị là lan truyền khoảng tham số (τ, nhiệt độ ban đầu, sai số cảm biến), không phải mức tin cậy 95 %.
              </Text>
            </View>
          ) : (
            <View style={[styles.warn, { backgroundColor: '#E9F8EE' }]}>
              <Text style={[type.caption, { color: '#1E6B34' }]}>
                Tham số đã hiệu chuẩn bằng nhiệt kế tham chiếu. Biên sai số lấy từ kiểm định chéo thực nghiệm (không phải xác suất lý thuyết).
              </Text>
            </View>
          )}
          {o.pred.length ? (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              {o.pred.map((p) => (
                <View key={p.min} style={styles.mini}>
                  <Text style={[type.caption, { fontSize: 11 }]}>+{p.min} phút</Text>
                  <Text style={[type.heading, { fontSize: 18, color: PURPLE }]}>{fmt(p.estC, 1, '°')}</Text>
                  <Text style={[type.caption, { fontSize: 10 }]}>{fmt(p.loC, 1)}–{fmt(p.hiC, 1)}</Text>
                </View>
              ))}
            </View>
          ) : null}
          <Group style={{ marginTop: 12, ...styles.flat }}>
            <Row icon={Timer} title={`Đạt mục tiêu ${fmt(target, 1, ' °C')}`} subtitle="Dự báo kín vòng: mô hình tủ đã học + bộ điều khiển PI của firmware"
              value={etaText(o.eta)} />
            {target != null && steady != null && steady > target - 0.2 ? (
              <Row icon={Info} last title="Không khí thật sẽ ổn định ở" tint={colors.warning} bg="#FFF4E5"
                subtitle="Với setpoint hiện tại (bộ điều khiển dùng thang hiển thị của tủ), nước không thể lạnh hơn mức này"
                value={fmt(steady, 1, ' °C')} />
            ) : (
              <Row icon={ShieldCheck} last title="Trạng thái" value={o.validity === 'ok' ? 'hợp lệ' : o.validity === 'degraded' ? 'giảm tin cậy' : 'không hợp lệ'}
                tint={o.validity === 'ok' ? colors.success : colors.warning} bg={o.validity === 'ok' ? '#E9F8EE' : '#FFF4E5'} />
            )}
          </Group>
          {o.reasons.filter((r) => r !== 'uncalibrated').length ? (
            <View style={{ marginTop: 10 }}>
              {o.reasons.filter((r) => r !== 'uncalibrated').map((r) => (
                <Text key={r} style={[type.caption, { marginTop: 2 }]}>• {REASON[r] ?? r}</Text>
              ))}
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
            <Button icon={CircleStop} label="Kết thúc phiên" tone="ghost" onPress={stop} busy={busy} />
            <Button icon={Play} label="Khai báo mới" tone="ghost" onPress={() => setShowForm((x) => !x)} />
          </View>
        </View>
      ) : null}

      <SectionLabel>BIỂU ĐỒ NHIỆT ĐỘ (2 GIỜ QUA + 2 GIỜ TỚI)</SectionLabel>
      <VtsChart ai={ai} target={target} />

      {!o || showForm ? <ObjectForm ai={ai} onDone={() => setShowForm(false)} /> : null}

      <Text style={[type.caption, styles.foot]}>
        Nhiệt độ không khí ở đây là nhiệt độ thật của DS18B20. Màn hình TFT và trang chủ hiển thị theo thang hiển thị của tủ, nên con số có thể khác.
        Cảm biến ảo không đo trực tiếp nước: nó tính từ nhiệt độ không khí, quạt tuần hoàn và thông tin bạn khai báo.
      </Text>
    </View>
  );
}

function etaText(eta: { reach: string; nomMin: Num; loMin: Num; hiMin: Num; horizonMin: number } | null): string {
  if (!eta) return 'đang tính…';
  if (eta.reach === 'reached') return 'đã đạt';
  if (eta.reach === 'yes') return `~${fmt(eta.nomMin, 0)} phút (${fmt(eta.loMin, 0)}–${eta.hiMin == null ? `>${eta.horizonMin}` : fmt(eta.hiMin, 0)})`;
  if (eta.reach === 'maybe') return `có thể sau ${fmt(eta.loMin, 0)} phút, chưa chắc trong ${eta.horizonMin / 60} giờ`;
  if (eta.reach === 'no') return `không đạt trong ${eta.horizonMin / 60} giờ`;
  return '—';
}

// ---------------------------------------------------------------------------------------------- Biểu đồ
function VtsChart({ ai, target }: { ai: AiState; target: Num }) {
  const [w, setW] = useState(320);
  const H = 220;
  const pad = { l: 34, r: 8, t: 10, b: 24 };
  const hist = ai.vts.history?.pts ?? [];
  const traj = ai.vts.sensor?.traj ?? null;
  const lag = ai.vts.sensor?.ts && ai.vts.history?.ts ? (ai.vts.sensor.ts - ai.vts.history.ts) / 60000 : 0;
  const past = hist.map((p) => ({ x: -(p.ageS / 60) - lag, air: p.airC, est: p.estC, lo: p.loC, hi: p.hiC }));
  const fut = traj ? traj.air.map((a, i) => ({ x: i * traj.stepMin, air: a, est: traj.est[i] ?? null, lo: traj.lo[i] ?? null, hi: traj.hi[i] ?? null })) : [];
  const all = [...past, ...fut];
  if (all.length < 2) {
    return <Notice icon={Info} text="Chưa đủ dữ liệu để vẽ (lịch sử gửi mỗi 5 phút, dự báo mỗi 60 giây)." />;
  }
  const vals = all.flatMap((p) => [p.air, p.est, p.lo, p.hi]).filter((v): v is number => v != null);
  if (target != null) vals.push(target);
  const lo = Math.floor(Math.min(...vals) - 0.5);
  const hi = Math.ceil(Math.max(...vals) + 0.5);
  const x0 = Math.min(-10, ...all.map((p) => p.x));
  const x1 = Math.max(10, ...all.map((p) => p.x));
  const X = (x: number) => pad.l + ((x - x0) / Math.max(1, x1 - x0)) * (w - pad.l - pad.r);
  const Y = (v: number) => pad.t + (1 - (v - lo) / Math.max(0.1, hi - lo)) * (H - pad.t - pad.b);
  const line = (pts: { x: number; v: Num }[]) => {
    let d = '';
    let pen = false;
    for (const p of pts) {
      if (p.v == null) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.v).toFixed(1)} `;
      pen = true;
    }
    return d;
  };
  const band = (pts: { x: number; lo: Num; hi: Num }[]) => {
    const seg = pts.filter((p) => p.lo != null && p.hi != null) as { x: number; lo: number; hi: number }[];
    if (seg.length < 2) return '';
    return `M${seg.map((p) => `${X(p.x).toFixed(1)},${Y(p.hi).toFixed(1)}`).join(' L')} L${seg.slice().reverse().map((p) => `${X(p.x).toFixed(1)},${Y(p.lo).toFixed(1)}`).join(' L')} Z`;
  };
  const ticks = [lo, (lo + hi) / 2, hi];
  return (
    <View style={[styles.card, { padding: 8 }]} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width - 16)}>
      <Svg width={w} height={H}>
        {ticks.map((v) => (
          <React.Fragment key={v}>
            <Line x1={pad.l} x2={w - pad.r} y1={Y(v)} y2={Y(v)} stroke={colors.border} strokeWidth={1} />
            <SvgText x={2} y={Y(v) + 4} fontSize={10} fill={colors.secondary}>{v.toFixed(1)}</SvgText>
          </React.Fragment>
        ))}
        {target != null ? <Line x1={pad.l} x2={w - pad.r} y1={Y(target)} y2={Y(target)} stroke={colors.success} strokeDasharray="2 4" strokeWidth={1.2} /> : null}
        <Line x1={X(0)} x2={X(0)} y1={pad.t} y2={H - pad.b} stroke={colors.secondary} strokeWidth={1} strokeDasharray="1 3" />
        <Path d={band(past)} fill={colors.primary} opacity={0.14} />
        <Path d={band(fut)} fill={PURPLE} opacity={0.12} />
        <Path d={line(past.map((p) => ({ x: p.x, v: p.air })))} stroke="#5F6B7A" strokeWidth={1.6} fill="none" />
        <Path d={line(fut.map((p) => ({ x: p.x, v: p.air })))} stroke="#5F6B7A" strokeWidth={1.4} strokeDasharray="4 4" fill="none" />
        <Path d={line(past.map((p) => ({ x: p.x, v: p.est })))} stroke={colors.primary} strokeWidth={2.2} fill="none" />
        <Path d={line(fut.map((p) => ({ x: p.x, v: p.est })))} stroke={PURPLE} strokeWidth={2} strokeDasharray="5 4" fill="none" />
        <SvgText x={pad.l} y={H - 6} fontSize={10} fill={colors.secondary}>{`${Math.round(x0)} phút`}</SvgText>
        <SvgText x={X(0) - 12} y={H - 6} fontSize={10} fill={colors.secondary}>bây giờ</SvgText>
        <SvgText x={w - pad.r - 44} y={H - 6} fontSize={10} fill={colors.secondary}>{`+${Math.round(x1)} phút`}</SvgText>
      </Svg>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 8, paddingBottom: 6 }}>
        <Legend color="#5F6B7A" label="Không khí (đo / dự báo)" />
        <Legend color={colors.primary} label="Nước ước lượng" />
        <Legend color={PURPLE} label="Nước dự báo" dashed />
        {target != null ? <Legend color={colors.success} label="Mục tiêu" dashed /> : null}
      </View>
    </View>
  );
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 16, height: 0, borderTopWidth: 2, borderColor: color, borderStyle: dashed ? 'dashed' : 'solid' }} />
      <Text style={[type.caption, { fontSize: 11 }]}>{label}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Khai báo vật phẩm
const VOLUMES = [330, 500, 750, 1000, 1500];
const UNCERTAINTY = [1, 1.5, 2, 3];
const AGO = [0, 5, 15, 30, 60];

function ObjectForm({ ai, onDone }: { ai: AiState; onDone: () => void }) {
  const [name, setName] = useState('Chai nước');
  const [volume, setVolume] = useState(500);
  const [t0, setT0] = useState('28');
  const [unc, setUnc] = useState(1.5);
  const [target, setTarget] = useState('10');
  const [agoMin, setAgoMin] = useState(0);
  const [sentId, setSentId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ack = ai.vts.ack && sentId && ai.vts.ack.id === sentId ? ai.vts.ack.status : null;

  const submit = async () => {
    setErr(null);
    const t0v = parseFloat(t0.replace(',', '.'));
    const tg = parseFloat(target.replace(',', '.'));
    if (!isFinite(t0v) || t0v < -5 || t0v > 60) return setErr('Nhiệt độ ban đầu phải trong khoảng -5…60 °C');
    if (!isFinite(tg) || tg < -5 || tg > 40) return setErr('Nhiệt độ mục tiêu phải trong khoảng -5…40 °C');
    setBusy(true);
    try {
      const id = await activeAiStore().sendObject({
        op: 'start', id: `obj${Date.now().toString(36)}`, name: name.trim().slice(0, 20) || 'Chai nước', kind: 'water',
        volumeMl: volume, t0Lo: Math.round((t0v - unc) * 10) / 10, t0Hi: Math.round((t0v + unc) * 10) / 10, targetC: tg,
        placedAt: agoMin > 0 ? Date.now() - agoMin * 60000 : 0,
      });
      setSentId(id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <SectionLabel>KHAI BÁO VẬT PHẨM</SectionLabel>
      <View style={styles.card}>
        <Text style={type.caption}>Tên vật phẩm</Text>
        <TextInput value={name} onChangeText={setName} maxLength={20} style={styles.input} placeholder="Chai nước" />
        <Text style={[type.caption, styles.label]}>Loại</Text>
        <View style={styles.wrap}>
          <Choice label="Nước (chai)" on />
          <Choice label="Thực phẩm / thuốc – chưa hỗ trợ" disabled />
        </View>
        <Text style={[type.caption, styles.label]}>Dung tích</Text>
        <View style={styles.wrap}>
          {VOLUMES.map((v) => <Choice key={v} label={`${v} ml`} on={volume === v} onPress={() => setVolume(v)} />)}
        </View>
        <Text style={[type.caption, styles.label]}>Nhiệt độ nước ban đầu (°C) và độ chắc chắn</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput value={t0} onChangeText={setT0} keyboardType="decimal-pad" style={[styles.input, { flex: 0, width: 80 }]} />
          <View style={[styles.wrap, { flex: 1 }]}>
            {UNCERTAINTY.map((u) => <Choice key={u} label={`±${u}`} on={unc === u} onPress={() => setUnc(u)} />)}
          </View>
        </View>
        <Text style={[type.caption, { marginTop: 4, fontSize: 11 }]}>Không có nhiệt kế? Nhập nhiệt độ phòng và chọn ±3.</Text>
        <Text style={[type.caption, styles.label]}>Nhiệt độ mong muốn của nước (°C)</Text>
        <TextInput value={target} onChangeText={setTarget} keyboardType="decimal-pad" style={[styles.input, { width: 80 }]} />
        <Text style={[type.caption, styles.label]}>Thời điểm đặt vào tủ</Text>
        <View style={styles.wrap}>
          {AGO.map((a) => <Choice key={a} label={a === 0 ? 'Vừa đặt vào' : `${a} phút trước`} on={agoMin === a} onPress={() => setAgoMin(a)} />)}
        </View>
        <View style={{ marginTop: 16 }}>
          <Button icon={Play} label="Bắt đầu ước lượng" onPress={submit} busy={busy} />
        </View>
        {err ? <Text style={[type.caption, { color: colors.danger, marginTop: 8 }]}>{err}</Text> : null}
        {sentId ? (
          <Text style={[type.caption, { marginTop: 8, color: ack === 'applied' ? colors.success : ack ? colors.danger : colors.secondary }]}>
            {ack === 'applied' ? 'ESP32 đã nhận vật phẩm. Kết quả đầu tiên xuất hiện trong ≤ 60 giây.'
              : ack === 'rejected' ? 'ESP32 từ chối khai báo (giá trị ngoài phạm vi hỗ trợ: 250–1500 ml, đặt vào ≤ 2 giờ trước).'
                : ack ? `ESP32 báo: ${ack}` : 'Đã gửi, đang chờ ESP32 xác nhận (~5 giây)…'}
          </Text>
        ) : null}
        {ack === 'applied' ? <View style={{ marginTop: 8 }}><Button label="Đóng" tone="ghost" onPress={onDone} /></View> : null}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Học AI
function LearningSection({ ai }: { ai: AiState }) {
  const l = ai.vts.learning;
  const o = ai.vts.sensor?.object;
  if (!l) return <Notice icon={Info} text="ESP32 chưa gửi trạng thái học (gửi mỗi 5 phút)." />;
  const st = LEARN[l.status] ?? LEARN.collecting;
  const rows: [string, VtsHStat][] = [['5 phút', l.metrics.h5], ['10 phút', l.metrics.h10], ['15 phút', l.metrics.h15]];
  return (
    <View>
      <View style={[styles.card, { marginTop: 14, flexDirection: 'row', alignItems: 'center' }]}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: st.color }} />
        <Text style={[type.heading, { marginLeft: 10, flex: 1 }]}>{st.label}</Text>
        <Text style={type.caption}>{l.modelVersion ? `mô hình v${l.modelVersion}` : 'chưa có bản kiểm định'}</Text>
      </View>
      <SectionLabel>MÔ HÌNH NHIỆT CỦA TỦ (HỌC TRỰC TUYẾN TRÊN ESP32)</SectionLabel>
      <Group>
        <Row title="Số mẫu đã học" subtitle="Cặp mẫu 10 giây hợp lệ (đo thật + duty PWM)" value={l.learned.toLocaleString()} />
        <Row title="Bị từ chối (ứng viên chính)" subtitle="Vi phạm giới hạn vật lý → không cập nhật" value={`${l.rejectedChampion} / ${l.rejected}`} />
        <Row title="Số phiên hoạt động" subtitle="Lần khởi động chạy ≥ 30 phút" value={String(l.sessions)} />
        <Row title="Lần lưu mô hình đã kiểm định" value={fmtTime(l.lastCheckpointTs)} />
        <Row title="Rollback / đặt lại" value={`${l.rollbacks} / ${l.resets}`} last />
      </Group>
      <SectionLabel>SAI SỐ DỰ BÁO KHÔNG KHÍ (°C, ĐỐI CHIẾU KHI ĐẾN HẠN)</SectionLabel>
      <View style={[styles.card, { paddingVertical: 8 }]}>
        <View style={styles.tr}>
          {['Tầm', 'MAE', 'RMSE', 'Giữ nguyên*', 'n'].map((h, i) => (
            <Text key={h} style={[type.micro, { flex: i ? 1 : 0.9, textAlign: i ? 'right' : 'left' }]}>{h}</Text>
          ))}
        </View>
        {rows.map(([name, s]) => (
          <View key={name} style={styles.tr}>
            <Text style={[type.body, { flex: 0.9 }]}>{name}</Text>
            <Text style={[type.body, styles.num]}>{fmt(s.mae, 2)}</Text>
            <Text style={[type.body, styles.num]}>{fmt(s.rmse, 2)}</Text>
            <Text style={[type.body, styles.num]}>{fmt(s.persistMae, 2)}</Text>
            <Text style={[type.body, styles.num]}>{s.n}</Text>
          </View>
        ))}
        <Text style={[type.caption, { marginTop: 6, fontSize: 11 }]}>
          *Mốc so sánh: dự báo “nhiệt độ giữ nguyên”. Tính từ lần khởi động; bỏ qua {l.metrics.skippedModeChange} dự báo vì bạn đổi chế độ/setpoint trước khi đến hạn.
        </Text>
      </View>
      <SectionLabel>ĐẶC TÍNH NHIỆT ĐÃ HỌC</SectionLabel>
      <Group>
        <Row title="Hằng số thời gian của tủ" value={fmt(l.champion?.tauBoxMin, 1, ' phút')} />
        <Row title="Nhiệt độ cân bằng khi tắt TEC" subtitle="Gần nhiệt độ phòng – ước lượng, không đo trực tiếp" value={fmt(l.champion?.tInfC, 1, ' °C')} />
        <Row title="Độ giảm nhiệt ở 100 % PWM" value={fmt(l.champion?.depth100C, 1, ' °C')} />
        <Row title="Độ trễ mặt lạnh TEC (ứng viên chọn)" subtitle="Chọn theo sai số mô phỏng lại 10 phút" value={fmt(l.champion?.lagS, 0, ' s')} last />
      </Group>
      <SectionLabel>MÔ HÌNH VẬT PHẨM</SectionLabel>
      <Group>
        <Row title="Trạng thái hiệu chuẩn" tint={o?.calibration === 'calibrated' ? colors.success : colors.warning}
          value={o ? (o.calibration === 'calibrated' ? 'đã hiệu chuẩn' : 'vật lý – chưa kiểm chứng') : '—'} />
        <Row title="τ chai (quạt chạy / quạt nghỉ)" subtitle="Không tự học từ cảm biến không khí: không nhận dạng được (xem báo cáo)"
          value={o ? `${fmt(o.model.tauOnMin, 0)} / ${fmt(o.model.tauOffMin, 0)} phút` : '—'} />
        <Row title="Khoảng τ dùng cho bất định" value={o ? `×${fmt(o.model.scaleLo, 2)} … ×${fmt(o.model.scaleHi, 2)}` : '—'} last />
      </Group>
      <Text style={[type.caption, styles.foot]}>
        Không có “điểm thông minh”: mô hình chỉ được gắn nhãn “đã kiểm định” khi sai số dự báo 15 phút đo thật ≤ 0,3 °C, hoặc ≤ 0,8 °C và không kém mốc giữ nguyên quá 10 %.
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Chẩn đoán
function DiagSection({ ai }: { ai: AiState }) {
  const d = ai.vts.diag;
  if (!d) return <Notice icon={Info} text="ESP32 chưa gửi chẩn đoán (gửi mỗi 60 giây)." />;
  const r = d.resources;
  return (
    <View>
      <SectionLabel>DẤU HIỆU BẤT THƯỜNG</SectionLabel>
      {d.flags.length ? d.flags.map((f) => {
        const x = FLAG[f] ?? { text: f, sev: 'info' as const };
        return (
          <View key={f} style={[styles.card, { marginBottom: 10, flexDirection: 'row' }]}>
            <IconBadge icon={TriangleAlert} tint={SEV[x.sev]} bg="#F6F7F9" size={32} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={type.body}>{x.text}</Text>
              {x.hint ? <Text style={[type.caption, { marginTop: 4 }]}>{x.hint}</Text> : null}
            </View>
          </View>
        );
      }) : <Notice icon={ShieldCheck} tint={colors.success} text="Không phát hiện bất thường so với mô hình." />}
      <SectionLabel>SAI LỆCH SO VỚI MÔ HÌNH</SectionLabel>
      <Group>
        <Row icon={Stethoscope} title="Cảm biến DS18B20" value={d.sensor === 'ok' ? 'bình thường' : d.sensor === 'stuck' ? 'nghi bị kẹt' : 'lỗi'}
          tint={d.sensor === 'ok' ? colors.success : colors.danger} bg={d.sensor === 'ok' ? '#E9F8EE' : '#FFECEB'} />
        <Row icon={Activity} title="CUSUM ấm hơn / lạnh hơn mô hình" subtitle={`Ngưỡng cảnh báo ${fmt(d.cusumThreshold, 0)}`}
          value={`${fmt(d.cusumPos, 1)} / ${fmt(d.cusumNeg, 1)}`} />
        <Row title="Độ lệch chuẩn phần dư 10 giây" value={fmt(d.residualSigmaC, 3, ' °C')} last />
      </Group>
      <SectionLabel>TÀI NGUYÊN ESP32 (ĐO TRÊN THIẾT BỊ)</SectionLabel>
      <Group>
        <Row icon={Cpu} title="Heap trống (tối thiểu từ lúc khởi động)" value={`${kb(r.heapFree)} (${kb(r.heapMin)})`} />
        <Row title="Khối liên tục lớn nhất" value={kb(r.heapLargest)} />
        <Row title="Stack còn trống: loop / task mạng" value={`${kb(r.stackLoopFree)} / ${kb(r.stackCloudFree)}`} />
        <Row title="Thời gian 1 bước AI (tối đa / TB)" value={`${us(r.stepUsMax)} / ${us(r.stepUsAvg)}`} />
        <Row title="Thời gian dự báo kín vòng (tối đa)" value={us(r.forecastUsMax)} />
        <Row title="RAM thuật toán" value={kb(r.vtsRamBytes)} />
        <Row title="Thời gian chạy" value={d.uptimeS != null ? `${(d.uptimeS / 3600).toFixed(1)} giờ` : '—'} last />
      </Group>
    </View>
  );
}

const kb = (v: Num) => (v == null ? '—' : v >= 1024 ? `${(v / 1024).toFixed(1)} KB` : `${v} B`);
const us = (v: Num) => (v == null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(1)} ms` : `${v} µs`);

// ---------------------------------------------------------------------------------------------- chung
function Tag({ kind }: { kind: keyof typeof TAG }) {
  const t = TAG[kind];
  return (
    <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: t.bg }}>
      <Text style={{ ...type.micro, fontSize: 10, color: t.fg }}>{t.label}</Text>
    </View>
  );
}

function Choice({ label, on, disabled, onPress }: { label: string; on?: boolean; disabled?: boolean; onPress?: () => void }) {
  return (
    <PressableScale onPress={onPress} disabled={disabled || !onPress} pressedScale={0.96}
      style={[styles.choice, on && styles.choiceOn, disabled && { opacity: 0.45 }]} accessibilityState={{ selected: !!on, disabled }}>
      <Text style={[type.caption, { color: on ? '#fff' : colors.text, fontWeight: '600' }]}>{label}</Text>
    </PressableScale>
  );
}

function Button({ label, onPress, busy, icon: Icon, tone = 'primary' }:
  { label: string; onPress: () => void; busy?: boolean; icon?: LucideIcon; tone?: 'primary' | 'ghost' }) {
  const fg = tone === 'primary' ? '#fff' : colors.text;
  return (
    <PressableScale onPress={onPress} disabled={busy} style={[styles.btn, tone === 'ghost' && styles.btnGhost]}>
      {busy ? <ActivityIndicator color={fg} /> : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {Icon ? <Icon size={16} color={fg} strokeWidth={2.2} /> : null}
          <Text style={{ ...type.body, color: fg, fontWeight: '700' }}>{label}</Text>
        </View>
      )}
    </PressableScale>
  );
}

function Notice({ icon, text, tint = colors.secondary }: { icon: LucideIcon; text: string; tint?: string }) {
  const Icon = icon;
  return (
    <View style={[styles.card, { flexDirection: 'row', alignItems: 'flex-start', marginTop: 12 }]}>
      <Icon size={18} color={tint} strokeWidth={2} />
      <Text style={[type.caption, { flex: 1, marginLeft: 10, color: colors.text }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, ...shadow.soft },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.surface, ...shadow.soft },
  chipOn: { backgroundColor: colors.primary },
  mini: { flex: 1, padding: 10, borderRadius: radius.md, backgroundColor: '#F7F5FF' },
  warn: { marginTop: 12, padding: 12, borderRadius: radius.md, backgroundColor: '#FFF4E5' },
  flat: { shadowOpacity: 0, elevation: 0, paddingHorizontal: 0, backgroundColor: 'transparent' },
  input: { ...type.body, marginTop: 6, paddingVertical: 10, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  label: { marginTop: 14, marginBottom: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: '#F0F2F5' },
  choiceOn: { backgroundColor: colors.primary },
  btn: { flex: 1, paddingVertical: 13, borderRadius: radius.lg, alignItems: 'center', backgroundColor: colors.primary },
  btnGhost: { backgroundColor: '#F0F2F5' },
  tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  num: { flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  foot: { marginTop: 10, paddingHorizontal: 6 },
});
