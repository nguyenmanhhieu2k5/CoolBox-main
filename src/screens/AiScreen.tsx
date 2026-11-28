import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, LayoutChangeEvent, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { Brain, CircleAlert, Gauge, Hand, Info, LucideIcon, ShieldCheck, Sparkles, TriangleAlert, Wand } from 'lucide-react-native';
import { colors, radius, shadow, type } from '../theme';
import { useNav } from '../navigation/NavContext';
import { PressableScale } from '../components/ui/PressableScale';
import { Group, IconBadge, Row, ScreenHeader, SectionLabel, StatText } from '../components/ui/kit';
import {
  AiAlert, AiCriterion, AiSource, AiState, ControlMode, DEMO_DEVICE_ID, HorizonMetric, activeAiStore, setAiSource, useAi, useAiSource,
} from '../services/aiService';
import { Page } from './Page';
import { VirtualSensorTab } from './ai/VirtualSensorTab';
import { HabitsTab } from './ai/HabitsTab';

type Tab = 'overview' | 'vts' | 'habits' | 'learning' | 'forecast' | 'control' | 'alerts';
const SOURCES: { key: AiSource; label: string }[] = [
  { key: 'pretrained', label: 'AI đã học' },
  { key: 'device', label: 'Tủ thật' },
  { key: 'liveDemo', label: 'Demo trực tuyến' },
];
const TABS: { key: Tab; label: string }[] = [
  { key: 'overview', label: 'Tổng quan' },
  { key: 'vts', label: 'Cảm biến ảo' },
  { key: 'habits', label: 'Thói quen' },
  { key: 'learning', label: 'Học tập' },
  { key: 'forecast', label: 'Dự báo' },
  { key: 'control', label: 'Điều khiển' },
  { key: 'alerts', label: 'Cảnh báo' },
];

const PHASE: Record<string, { label: string; color: string }> = {
  collecting: { label: 'Đang thu thập dữ liệu', color: colors.secondary },
  training: { label: 'Đang huấn luyện', color: colors.warning },
  validating: { label: 'Đang kiểm định', color: colors.warning },
  deployed: { label: 'Đã triển khai', color: colors.success },
  rejected: { label: 'Bị từ chối', color: colors.danger },
};

const CRITERIA: Record<string, string> = {
  usable_hours: 'Giờ dữ liệu hợp lệ',
  sessions: 'Số phiên vận hành',
  tec_duty_levels: 'Số mức PWM đã quan sát',
  no_stuck_sensor: 'Không nghi cảm biến kẹt',
  model_deployed: 'Có mô hình đã kiểm định',
  validation_mae15: 'Sai số kiểm định 15 phút',
  live_mae15: 'Sai số thực tế 15 phút (24 giờ)',
  shadow_hours: 'Số giờ chạy shadow mode',
  shadow_cost_not_worse: 'Shadow: AI không kém bộ điều khiển nền',
  no_critical_alert: 'Không có cảnh báo nghiêm trọng',
  fresh_data: 'Dữ liệu mới, cảm biến tốt',
};

const fmt = (v: number | null | undefined, d = 1, unit = '') => (v == null || !isFinite(v) ? '—' : `${v.toFixed(d)}${unit}`);
const fmtTime = (ms: number | null | undefined) => {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}/${p(d.getMonth() + 1)}`;
};
const show = (v: unknown): string => {
  if (v == null) return '—';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  if (typeof v === 'boolean') return v ? 'có' : 'không';
  if (Array.isArray(v)) return v.length ? v.join(', ') : '0';
  if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k} ${show(x)}`).join(' · ');
  return String(v);
};

export function AiScreen() {
  const { pop } = useNav();
  const source = useAiSource();
  const ai = useAi((s) => s);
  const [tab, setTab] = useState<Tab>('overview');
  const activeAlerts = ai.alerts.active.length;
  // Cảm biến ảo là Edge AI chạy trên ESP32 thật - không có bản mô phỏng => ẩn ở chế độ demo
  const tabs = source === 'device' ? TABS : TABS.filter((t) => t.key !== 'vts');
  const ready = source === 'pretrained' || ai.connected;
  useEffect(() => () => setAiSource('pretrained'), []);
  const pickSource = (next: AiSource) => {
    if (next !== 'device' && tab === 'vts') setTab('overview');
    setAiSource(next);
  };

  return (
    <Page>
      <ScreenHeader title="CoolBox AI Intelligence" onBack={pop} />
      <View style={styles.source} accessibilityRole="radiogroup">
        {SOURCES.map((o) => (
          <PressableScale key={o.key} onPress={() => pickSource(o.key)} pressedScale={0.97}
            accessibilityRole="radio" accessibilityState={{ selected: source === o.key }}
            style={[styles.sourceItem, source === o.key && (source === 'liveDemo' ? styles.sourceDemoOn : styles.sourceOn)]}>
            <Text style={[type.caption, { fontWeight: '700', color: source === o.key ? '#fff' : colors.text }]}>{o.label}</Text>
          </PressableScale>
        ))}
      </View>
      {ai.recording ? (
        <Notice icon={Info} text={`${ai.demo?.simulated ? 'Mô phỏng' : ai.recording.deviceId} · Số đo đã lưu lúc ${fmtTime(ai.recording.lastSampleAt)}.`} />
      ) : source === 'liveDemo' ? <LiveDemoBanner updated={ai.demo?.updatedAt ?? null} /> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
        {tabs.map((t) => (
          <PressableScale key={t.key} onPress={() => setTab(t.key)} pressedScale={0.96}
            accessibilityRole="tab" accessibilityState={{ selected: tab === t.key }}
            style={[styles.chip, tab === t.key && styles.chipOn]}>
            <Text style={[type.caption, { color: tab === t.key ? '#fff' : colors.text, fontWeight: '600' }]}>
              {t.label}{t.key === 'alerts' && activeAlerts ? ` (${activeAlerts})` : ''}
            </Text>
          </PressableScale>
        ))}
      </ScrollView>

      {!ready && !ai.error ? (
        <View style={{ alignItems: 'center', marginTop: 40 }}>
          <ActivityIndicator color={colors.primary} />
          <Text style={[type.caption, { marginTop: 10 }]}>Đang kết nối dữ liệu AI…</Text>
        </View>
      ) : null}
      {ai.error ? <Notice icon={CircleAlert} tint={colors.danger} text={`Không đọc được dữ liệu AI: ${ai.error}`} /> : null}

      {ready ? (
        tab === 'overview' ? <Overview ai={ai} /> :
          tab === 'vts' ? <VirtualSensorTab ai={ai} /> :
          tab === 'habits' ? <HabitsTab key={source} ai={ai} /> :
          tab === 'learning' ? <Learning ai={ai} /> :
            tab === 'forecast' ? <Forecast ai={ai} /> :
              tab === 'control' ? <Control key={source} ai={ai} /> : <Alerts ai={ai} />
      ) : null}
    </Page>
  );
}

// ---------------------------------------------------------------------------------------------- Tổng quan
function Overview({ ai }: { ai: AiState }) {
  const phase = PHASE[ai.model?.phase ?? 'collecting'];
  const f = ai.forecast;
  const cur = f?.current;
  return (
    <View>
      <View style={[styles.card, { marginTop: 14 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconBadge icon={Brain} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={type.heading}>Trạng thái AI</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4, gap: 6 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: phase.color }} />
              <Text style={type.caption}>{phase.label}{ai.model?.version ? ` · mô hình v${ai.model.version}` : ''}</Text>
            </View>
          </View>
        </View>
        <View style={{ flexDirection: 'row', marginTop: 16 }}>
          <StatText label="Nhiệt độ hiện tại" value={fmt(ai.device.display ?? cur?.display ?? null, 1, '°C')} />
          <StatText label="Mục tiêu" value={fmt(ai.device.target ?? cur?.setpoint ?? null, 1, '°C')} />
          <StatText label="Chế độ" value={MODE_LABEL[ai.device.controlMode ?? 'auto']} />
        </View>
      </View>

      <SectionLabel>DỰ BÁO NHIỆT ĐỘ</SectionLabel>
      {!f || f.status === 'unavailable' ? (
        <Notice icon={Info} text={`Chưa có dự báo. ${(f?.reasons ?? ['Backend AI chưa gửi dữ liệu.']).join(' ')}`} />
      ) : (
        <>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {(f.horizons ?? []).map((h) => (
              <View key={h.minutes} style={[styles.card, { flex: 1, padding: 12 }]}>
                <Text style={type.caption}>Sau {h.minutes} phút</Text>
                <Text style={[type.heading, { fontSize: 22, marginTop: 4 }]}>{fmt(h.display ?? h.temp, 1, '°')}</Text>
                <Text style={[type.caption, { fontSize: 11 }]}>
                  {h.displayLo != null ? `${fmt(h.displayLo, 1)} – ${fmt(h.displayHi, 1)}` : h.tempLo != null ? `${fmt(h.tempLo, 1)} – ${fmt(h.tempHi, 1)}` : 'chưa có khoảng'}
                </Text>
              </View>
            ))}
          </View>
          <Group style={{ marginTop: 12 }}>
            <Row icon={Gauge} title="Thời gian đạt mục tiêu" subtitle={f.eta?.note}
              value={f.eta?.minutes == null ? 'không ước lượng được' : f.eta.minutes === 0 ? 'đã đạt' : `~${f.eta.minutes} phút`} />
            <Row icon={ShieldCheck} last title="Độ tin cậy"
              tint={f.status === 'ok' ? colors.success : colors.warning} bg={f.status === 'ok' ? '#E9F8EE' : '#FFF4E5'}
              value={f.status === 'ok' ? 'bình thường' : 'thấp'}
              subtitle={(f.reasons ?? []).join(' · ') || `Khoảng dự báo = ±phân vị 90% sai số kiểm định của mô hình v${f.modelVersion}`} />
          </Group>
          <Text style={[type.caption, styles.foot]}>Dự báo theo nhiệt độ hiển thị của tủ tại {fmtTime(f.madeAt)}.</Text>
        </>
      )}
      {ai.alerts.active.length ? (
        <>
          <SectionLabel>CẢNH BÁO ĐANG MỞ</SectionLabel>
          {ai.alerts.active.slice(0, 2).map((a) => <AlertCard key={a.id} a={a} />)}
        </>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Học tập
function Learning({ ai }: { ai: AiState }) {
  const m = ai.model;
  const d = ai.data;
  const phase = PHASE[m?.phase ?? 'collecting'];
  const horizons = ['h5', 'h10', 'h15'];
  return (
    <View>
      <View style={[styles.card, { marginTop: 14, flexDirection: 'row', alignItems: 'center' }]}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: phase.color }} />
        <Text style={[type.heading, { marginLeft: 10, flex: 1 }]}>{phase.label}</Text>
        <Text style={type.caption}>{m?.version ? `v${m.version}` : 'chưa có mô hình'}</Text>
      </View>

      <SectionLabel>DỮ LIỆU ĐÃ HỌC</SectionLabel>
      <Group>
        <Row title="Phiên vận hành" value={d ? String(d.sessions) : '—'} />
        <Row title="Mẫu hợp lệ" value={d ? `${d.samplesUsable.toLocaleString()} / ${d.samplesTotal.toLocaleString()}` : '—'} />
        <Row title="Giờ dữ liệu hợp lệ" value={fmt(d?.usableHours, 1, ' h')} />
        <Row title="Lần kiểm định gần nhất" value={fmtTime(m?.lastEvaluation?.at)} last />
      </Group>

      {!m?.version && d?.criteria ? (
        <>
          <SectionLabel>ĐIỀU KIỆN BẮT ĐẦU HUẤN LUYỆN</SectionLabel>
          <Criteria list={d.criteria} />
        </>
      ) : null}

      {!m?.version && m?.lastEvaluation?.decision === 'rejected' ? (
        <Group style={{ marginTop: 12 }}>
          <Row title="Chưa đạt kiểm định" subtitle={m.lastEvaluation.reason}
            value={m.lastEvaluation.candidate != null ? `v${m.lastEvaluation.candidate}` : '—'} />
          <Row title="Thời lượng kiểm định" value={fmt(m.lastEvaluation.holdoutMinutes, 0, ' phút')} last />
        </Group>
      ) : null}
      {m?.version ? (
        <>
          <SectionLabel>SAI SỐ DỰ BÁO (°C, nhiệt độ cảm biến)</SectionLabel>
          <View style={[styles.card, { paddingVertical: 8 }]}>
            <View style={styles.tr}>
              {['Tầm', 'MAE kiểm định', 'RMSE', 'MAE thực tế 24h'].map((h, i) => (
                <Text key={h} style={[type.micro, { flex: i ? 1.2 : 0.7, textAlign: i ? 'right' : 'left' }]}>{h}</Text>
              ))}
            </View>
            {horizons.map((h) => {
              const v: HorizonMetric | undefined = m.validation?.[h];
              const l: HorizonMetric | undefined = m.live24h?.[h];
              return (
                <View key={h} style={styles.tr}>
                  <Text style={[type.body, { flex: 0.7 }]}>{h.slice(1)} phút</Text>
                  <Text style={[type.body, styles.num]}>{fmt(v?.mae, 3)}</Text>
                  <Text style={[type.body, styles.num]}>{fmt(v?.rmse, 3)}</Text>
                  <Text style={[type.body, styles.num]}>{l ? `${fmt(l.mae, 3)} (${l.n})` : '—'}</Text>
                </View>
              );
            })}
          </View>

          <SectionLabel>SO SÁNH</SectionLabel>
          <Group>
            <Row title={`Mô hình hiện tại v${m.version}`} subtitle="MAE trung bình 5/10/15 phút trên dữ liệu kiểm định" value={fmt(m.validationMeanMae, 3, ' °C')} />
            <Row title={m.previous ? `Mô hình trước v${m.previous.version}` : 'Mô hình trước'} value={m.previous ? fmt(m.previous.validationMeanMae, 3, ' °C') : 'không có'} />
            <Row title="Mốc: giữ nguyên nhiệt độ (persistence)" value={fmt(m.baselines?.persistence, 3, ' °C')} last />
          </Group>

          <SectionLabel>ĐẶC TÍNH NHIỆT ĐÃ HỌC</SectionLabel>
          <Group>
            <Row title="Hằng số thời gian" value={fmt(m.physical?.tau_min, 1, ' phút')} />
            <Row title="Nhiệt độ cân bằng khi tắt TEC" subtitle="Ước lượng gần nhiệt độ phòng — không đo trực tiếp" value={fmt(m.physical?.ambient_eq_c, 1, ' °C')} />
            <Row title="Độ giảm nhiệt tối đa ở 100% PWM" value={fmt(m.physical?.cooling_depth_100_c, 1, ' °C')} last />
          </Group>

          <SectionLabel>LẦN KIỂM ĐỊNH GẦN NHẤT</SectionLabel>
          <Group>
            <Row title={m.lastEvaluation ? DECISION[m.lastEvaluation.decision] ?? m.lastEvaluation.decision : 'Chưa có'}
              subtitle={m.lastEvaluation?.reason} value={fmtTime(m.lastEvaluation?.at)} />
            <Row title="Tổng số lần" last
              value={`${m.evaluations?.deployed ?? 0} triển khai · ${m.evaluations?.rejected ?? 0} từ chối`} />
          </Group>

          {m.dailyLiveMae?.length ? (
            <>
              <SectionLabel>SAI SỐ THỰC TẾ 15 PHÚT THEO NGÀY</SectionLabel>
              <DailyBars data={m.dailyLiveMae} />
              <Text style={[type.caption, styles.foot]}>Số liệu đo thật từ các dự báo đã đối chiếu; không cộng điểm “thông minh”.</Text>
            </>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const DECISION: Record<string, string> = {
  deployed: 'Đã triển khai mô hình mới', rejected: 'Từ chối mô hình mới', rollback: 'Rollback phiên bản', skipped: 'Bỏ qua',
};

function DailyBars({ data }: { data: { day: number; mae: number; n: number }[] }) {
  const max = Math.max(...data.map((d) => d.mae), 0.01);
  return (
    <View style={[styles.card, { flexDirection: 'row', alignItems: 'flex-end', height: 120, gap: 4 }]}>
      {data.slice(-30).map((d) => (
        <View key={d.day} style={{ flex: 1, alignItems: 'center' }}>
          <View style={{ width: '100%', height: Math.max(3, (d.mae / max) * 80), backgroundColor: colors.ice, borderRadius: 3 }} />
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Dự báo
function Forecast({ ai }: { ai: AiState }) {
  const [h, setH] = useState<5 | 10 | 15>(15);
  const pts = ai.history;
  const errs = useMemo(() => {
    const e: number[] = [];
    for (const p of pts) {
      const actual = p.ad ?? p.a;
      const pred = (p.ad != null ? p[`pd${h}` as const] : p[`p${h}` as const]) as number | null | undefined;
      if (actual != null && pred != null) e.push(actual - pred);
    }
    return e;
  }, [pts, h]);
  const mae = errs.length ? errs.reduce((a, b) => a + Math.abs(b), 0) / errs.length : null;
  return (
    <View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
        {([5, 10, 15] as const).map((x) => (
          <PressableScale key={x} onPress={() => setH(x)} style={[styles.chip, h === x && styles.chipOn]}>
            <Text style={[type.caption, { color: h === x ? '#fff' : colors.text, fontWeight: '600' }]}>{x} phút</Text>
          </PressableScale>
        ))}
      </View>
      {pts.length < 3 ? (
        <Notice icon={Info} text="Chưa đủ lịch sử để vẽ biểu đồ (backend gửi 3 giờ gần nhất mỗi 5 phút)." />
      ) : (
        <>
          <Chart ai={ai} horizon={h} />
          <View style={[styles.card, { flexDirection: 'row', marginTop: 12 }]}>
            <StatText label={`Sai số TB (${h} phút)`} value={fmt(mae, 2, '°C')} />
            <StatText label="Số điểm đối chiếu" value={String(errs.length)} />
            <StatText label="Sai số lớn nhất" value={errs.length ? fmt(Math.max(...errs.map(Math.abs)), 2, '°C') : '—'} />
          </View>
          <Text style={[type.caption, styles.foot]}>
            Đường liền: nhiệt độ thực tế. Đường đứt: giá trị AI đã dự báo {h} phút trước cho cùng thời điểm. Vùng mờ bên phải: dự báo sắp tới.
          </Text>
        </>
      )}
    </View>
  );
}

function Chart({ ai, horizon }: { ai: AiState; horizon: 5 | 10 | 15 }) {
  const [w, setW] = useState(320);
  const H = 210;
  const pad = { l: 34, r: 8, t: 10, b: 22 };
  const pts = ai.history;
  const disp = pts.some((p) => p.ad != null);
  const actual = pts.map((p) => ({ t: p.t, v: disp ? p.ad : p.a }));
  const pred = pts.map((p) => ({ t: p.t, v: (disp ? p[`pd${horizon}` as const] : p[`p${horizon}` as const]) as number | null | undefined }));
  const fut = (ai.forecast?.status !== 'unavailable' ? ai.forecast?.horizons ?? [] : []).map((x) => ({
    t: x.targetAt, v: disp ? x.display : x.temp, lo: disp ? x.displayLo : x.tempLo, hi: disp ? x.displayHi : x.tempHi,
  }));
  const vals = [...actual, ...pred, ...fut].map((p) => p.v).filter((v): v is number => v != null)
    .concat(fut.flatMap((f) => [f.lo, f.hi]).filter((v): v is number => v != null));
  const sp = pts[pts.length - 1]?.sp;
  if (sp != null) vals.push(sp);
  const lo = Math.floor(Math.min(...vals) - 0.5);
  const hi = Math.ceil(Math.max(...vals) + 0.5);
  const t0 = pts[0].t;
  const t1 = Math.max(pts[pts.length - 1].t, ...fut.map((f) => f.t));
  const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / Math.max(0.1, hi - lo)) * (H - pad.t - pad.b);
  const path = (s: { t: number; v: number | null | undefined }[]) => {
    let d = '';
    let pen = false;
    for (const p of s) {
      if (p.v == null) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)} `;
      pen = true;
    }
    return d;
  };
  const ticks = [lo, (lo + hi) / 2, hi];
  return (
    <View style={[styles.card, { marginTop: 12, padding: 8 }]} onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width - 16)}>
      <Svg width={w} height={H}>
        {ticks.map((v) => (
          <React.Fragment key={v}>
            <Line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke={colors.border} strokeWidth={1} />
            <SvgText x={2} y={y(v) + 4} fontSize={10} fill={colors.secondary}>{v.toFixed(1)}</SvgText>
          </React.Fragment>
        ))}
        {sp != null ? <Line x1={pad.l} x2={w - pad.r} y1={y(sp)} y2={y(sp)} stroke={colors.success} strokeDasharray="2 4" strokeWidth={1} /> : null}
        {fut.length ? (
          <Rect x={x(pts[pts.length - 1].t)} y={pad.t} width={Math.max(0, w - pad.r - x(pts[pts.length - 1].t))}
            height={H - pad.t - pad.b} fill={colors.primarySoft} opacity={0.6} />
        ) : null}
        {fut.map((f) => (f.lo != null && f.hi != null ? (
          <Line key={`b${f.t}`} x1={x(f.t)} x2={x(f.t)} y1={y(f.hi)} y2={y(f.lo)} stroke={colors.primary} strokeWidth={3} opacity={0.35} />
        ) : null))}
        <Path d={path(actual)} stroke={colors.text} strokeWidth={2} fill="none" />
        <Path d={path(pred)} stroke={colors.primary} strokeWidth={2} strokeDasharray="5 4" fill="none" />
        {fut.map((f) => (f.v != null ? <Circle key={f.t} cx={x(f.t)} cy={y(f.v)} r={3.5} fill={colors.primary} /> : null))}
        <SvgText x={pad.l} y={H - 6} fontSize={10} fill={colors.secondary}>{fmtTime(t0).slice(0, 5)}</SvgText>
        <SvgText x={w - pad.r - 30} y={H - 6} fontSize={10} fill={colors.secondary}>{fmtTime(t1).slice(0, 5)}</SvgText>
      </Svg>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Điều khiển
const MODE_LABEL: Record<ControlMode, string> = { manual: 'Thủ công', auto: 'Tự động', ai: 'AI Adaptive' };
const MODES: { key: ControlMode; title: string; desc: string; icon: LucideIcon }[] = [
  { key: 'manual', title: 'Manual', desc: 'Bạn tự đặt công suất TEC và quạt', icon: Hand },
  { key: 'auto', title: 'Normal Automatic', desc: 'Bộ điều khiển PI trên ESP32 giữ nhiệt độ mục tiêu', icon: Wand },
  { key: 'ai', title: 'AI Adaptive', desc: 'AI đề xuất PWM từ mô hình đã học; ESP32 kiểm tra an toàn và tự quay về PI khi lỗi', icon: Sparkles },
];

function Control({ ai }: { ai: AiState }) {
  const c = ai.control;
  const eligible = !!c?.eligibility?.eligible;
  const mode = ai.device.controlMode;
  const [busy, setBusy] = useState<ControlMode | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const choose = async (m: ControlMode) => {
    setMsg(null);
    setBusy(m);
    try {
      await activeAiStore().setControlMode(m);
      setMsg(`Đã gửi lệnh chuyển sang ${MODE_LABEL[m]}. Thiết bị áp dụng trong ~5 giây.`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const r = c?.recommendation;
  return (
    <View>
      <View style={{ gap: 10, marginTop: 14 }}>
        {MODES.map((m) => {
          const ineligible = m.key === 'ai' && !eligible;
          const locked = activeAiStore().readOnly || ineligible;
          const selected = mode === m.key;
          return (
            <PressableScale key={m.key} disabled={locked || busy != null} onPress={() => choose(m.key)} pressedScale={0.98}
              accessibilityRole="radio" accessibilityState={{ selected, disabled: locked }}
              style={[styles.mode, selected && styles.modeOn, locked && { opacity: 0.55 }]}>
              <IconBadge icon={m.icon} tint={selected ? '#fff' : colors.primary} bg={selected ? colors.primary : colors.primarySoft} size={44} />
              <View style={{ flex: 1, marginLeft: 14 }}>
                <Text style={{ ...type.heading, fontSize: 16 }}>{m.title}</Text>
                <Text style={[type.caption, { marginTop: 2 }]}>{ineligible ? 'Chưa đủ điều kiện an toàn / chất lượng mô hình' : m.desc}</Text>
              </View>
              {busy === m.key ? <ActivityIndicator color={colors.primary} /> : null}
            </PressableScale>
          );
        })}
      </View>
      {msg ? <Text style={[type.caption, styles.foot]}>{msg}</Text> : null}
      {mode === 'ai' ? (
        <Notice icon={ai.device.aiApplied ? Sparkles : Info} tint={ai.device.aiApplied ? colors.primary : colors.warning}
          text={ai.device.aiApplied ? 'AI đang điều khiển TEC.' : 'Chế độ AI đã bật nhưng ESP32 đang dùng bộ điều khiển nền (chưa có đề xuất hợp lệ còn hạn).'} />
      ) : null}

      <SectionLabel>{`ĐỀ XUẤT CỦA AI ${r?.mode === 'active' ? '(ĐANG THỰC THI)' : '(SHADOW — CHỈ SO SÁNH)'}`}</SectionLabel>
      {r ? (
        <View style={[styles.card, { flexDirection: 'row' }]}>
          <StatText label="AI đề xuất" value={`${fmt(r.duty, 0)}%`} />
          <StatText label="Đang chạy" value={`${fmt(r.actualDuty, 0)}%`} />
          <StatText label="Bộ ĐK nền" value={`${fmt(r.baselineDuty, 0)}%`} />
        </View>
      ) : <Notice icon={Info} text={c?.note ?? 'Chưa có đề xuất (cần mô hình đã triển khai và dữ liệu mới).'} />}
      {c?.shadow24h?.decisions ? (
        <Text style={[type.caption, styles.foot]}>
          24 giờ: {c.shadow24h.decisions} quyết định · lệch TB so với thực tế {fmt(c.shadow24h.meanAbsDiffVsActual, 1)}% · chi phí dự báo AI {fmt(c.shadow24h.predictedCostAi, 3)} / nền {fmt(c.shadow24h.predictedCostBaseline, 3)} (theo mô hình, không phải đo thật)
        </Text>
      ) : null}

      <SectionLabel>ĐIỀU KIỆN BẬT AI ADAPTIVE</SectionLabel>
      {c?.eligibility ? <Criteria list={c.eligibility.criteria} /> : <Notice icon={Info} text="Backend chưa gửi trạng thái điều kiện." />}
      <Text style={[type.caption, styles.foot]}>
        Giới hạn: PWM tối đa {fmt(c?.limits?.aiMaxDuty, 0)}%, mỗi đề xuất hết hạn sau {c?.limits?.ttlSeconds ?? 180} giây. Hệ thống không có cảm biến mặt nóng TEC; bảo vệ quá nhiệt mặt nóng vẫn phụ thuộc tản nhiệt và quạt phần cứng.
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- Cảnh báo
function Alerts({ ai }: { ai: AiState }) {
  const recent = ai.alerts.recent.filter((a) => a.status !== 'active');
  return (
    <View>
      <SectionLabel>ĐANG MỞ</SectionLabel>
      {ai.alerts.active.length ? ai.alerts.active.map((a) => <AlertCard key={a.id} a={a} />)
        : <Notice icon={ShieldCheck} tint={colors.success} text="Không phát hiện bất thường trong dữ liệu gần đây." />}
      {recent.length ? (
        <>
          <SectionLabel>ĐÃ KẾT THÚC</SectionLabel>
          {recent.map((a) => <AlertCard key={a.id} a={a} />)}
        </>
      ) : null}
    </View>
  );
}

const SEV = {
  critical: { tint: colors.danger, bg: '#FFECEB', label: 'Nghiêm trọng' },
  warning: { tint: colors.warning, bg: '#FFF4E5', label: 'Cảnh báo' },
  info: { tint: colors.primary, bg: colors.primarySoft, label: 'Thông tin' },
};

function AlertCard({ a }: { a: AiAlert }) {
  const sev = SEV[a.severity] ?? SEV.info;
  return (
    <View style={[styles.card, { marginBottom: 10, opacity: a.status === 'active' ? 1 : 0.7 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <IconBadge icon={TriangleAlert} tint={sev.tint} bg={sev.bg} size={32} />
        <Text style={[type.caption, { marginLeft: 10, color: sev.tint, fontWeight: '700', flex: 1 }]}>{sev.label}</Text>
        <Text style={type.caption}>{fmtTime(a.status === 'active' ? a.lastAt : a.resolvedAt)}</Text>
      </View>
      <Text style={[type.body, { marginTop: 10 }]}>{a.message}</Text>
      {a.causes?.length ? (
        <Text style={[type.caption, { marginTop: 8 }]}>Nguyên nhân có thể: {a.causes.join('; ')}.</Text>
      ) : null}
      {a.note ? <Text style={[type.caption, { marginTop: 4, fontStyle: 'italic' }]}>{a.note}.</Text> : null}
      {a.action ? <Text style={[type.caption, { marginTop: 4 }]}>{a.action}.</Text> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------------------------- chung
function Criteria({ list }: { list: AiCriterion[] }) {
  return (
    <Group>
      {list.map((c, i) => (
        <Row key={c.name} last={i === list.length - 1} title={CRITERIA[c.name] ?? c.name}
          subtitle={`Hiện tại: ${show(c.actual)} · Yêu cầu: ${show(c.required)}`}
          value={c.ok ? 'Đạt' : 'Chưa đạt'} tint={c.ok ? colors.success : colors.warning} />
      ))}
    </Group>
  );
}

function LiveDemoBanner({ updated }: { updated: number | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const stale = updated == null || now - updated > 3 * 60_000;
  return (
    <View style={styles.demoBanner} accessibilityRole="alert">
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <TriangleAlert size={18} color={DEMO_INK} strokeWidth={2.2} />
        <Text style={[type.heading, { fontSize: 15, marginLeft: 8, color: DEMO_INK }]}>MÔ PHỎNG – không phải số đo thật</Text>
      </View>
      <Text style={[type.caption, { marginTop: 6, color: colors.text }]}>
        Dữ liệu do backend sinh từ một tủ giả lập trên máy tính (thiết bị {DEMO_DEVICE_ID}), rồi chạy qua đúng quy trình AI
        như tủ thật: học, kiểm định, triển khai, dự báo. Chỉ để minh họa; app không gửi lệnh nào ở chế độ này.
      </Text>
      {stale ? (
        <Text style={[type.caption, { marginTop: 6, color: DEMO_INK }]}>
          {updated == null ? 'Chưa có dữ liệu demo.' : `Demo dừng từ ${fmtTime(updated)}.`} Chạy trên máy tính:{' '}
          python -m coolbox_ai demo
        </Text>
      ) : null}
    </View>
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

const DEMO_INK = '#B25E00';   // cam đậm: đủ tương phản trên nền vàng nhạt
const styles = StyleSheet.create({
  source: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: radius.pill, padding: 4, marginBottom: 8, ...shadow.soft },
  sourceItem: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: radius.pill },
  sourceOn: { backgroundColor: colors.primary },
  sourceDemoOn: { backgroundColor: colors.warning },
  demoBanner: { backgroundColor: '#FFF4E5', borderRadius: radius.lg, padding: 14, marginBottom: 8, borderWidth: 1.5, borderColor: colors.warning },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.surface, ...shadow.soft },
  chipOn: { backgroundColor: colors.primary },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, ...shadow.soft },
  mode: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1.5, borderColor: 'transparent', ...shadow.soft },
  modeOn: { borderColor: colors.primary, backgroundColor: '#F4F9FF' },
  tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  num: { flex: 1.2, textAlign: 'right', fontVariant: ['tabular-nums'] },
  foot: { marginTop: 10, paddingHorizontal: 6 },
});
