import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Activity, Info, LucideIcon, Sparkles, Thermometer, Timer, TriangleAlert } from 'lucide-react-native';
import { colors, radius, shadow, type } from '../../theme';
import { Group, IconBadge, Row, SectionLabel } from '../../components/ui/kit';
import { AiHabits, AiState, HabitDays, activeAiStore } from '../../services/aiService';

/**
 * Điều chỉnh nhiệt độ theo thói quen. Mọi số liệu đọc từ ai/habits do backend Python ghi (coolbox_ai/habits.py).
 * Công tắc ghi devices/{id}/ai_settings/habitEnabled; chỉ khi BẬT backend mới gửi nhiệt độ mục tiêu xuống tủ.
 */

const DAYS: Record<HabitDays, string> = { daily: 'Hằng ngày', weekday: 'Thứ 2 – Thứ 6', weekend: 'Thứ 7, Chủ nhật' };

const BLOCKED: Record<string, string> = {
  offline: 'Tủ đang offline (không có dữ liệu mới)',
  sensor_fault: 'Cảm biến nhiệt độ đang lỗi',
  manual_mode: 'Tủ đang ở chế độ thủ công — chỉ đổi được ở chế độ Tự động / AI',
  command_pending: 'Đang có lệnh khác chờ tủ xác nhận — thử lại sau ít giây',
  no_data: 'Chưa có dữ liệu từ tủ',
  no_remote: 'Backend chưa đọc được trạng thái lệnh của tủ',
  firebase_write_failed: 'Không ghi được lệnh lên Firebase',
};

const ACTION: Record<string, { label: string; color: string }> = {
  sent: { label: 'Đã gửi, chờ tủ xác nhận', color: colors.warning },
  applied: { label: 'Tủ đã áp dụng', color: colors.success },
  rejected: { label: 'Tủ từ chối lệnh', color: colors.danger },
  expired: { label: 'Lệnh hết hạn (tủ không nhận kịp)', color: colors.danger },
  busy: { label: 'Tủ bận — sẽ thử lại', color: colors.warning },
  skipped_same: { label: 'Nhiệt độ đã đúng mức — không cần đổi', color: colors.secondary },
};

const p2 = (n: number) => String(n).padStart(2, '0');
const hhmm = (ms: number | null | undefined) => {
  if (!ms) return '—';
  const d = new Date(ms);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const dayTime = (ms: number | null | undefined) => {
  if (!ms) return '—';
  const d = new Date(ms);
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const day = same(d, today) ? 'hôm nay' : same(d, tomorrow) ? 'ngày mai' : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}`;
  return `${hhmm(ms)} ${day}`;
};
const deg = (v: number | null | undefined) => (v == null ? '—' : `${Number.isInteger(v) ? v : v.toFixed(1)}°C`);

function leadText(n: NonNullable<AiHabits['next']>): string {
  if (n.leadSource === 'none' || n.leadMin <= 0) return 'Đổi đúng giờ (mức ấm hơn hoặc tủ đã đủ lạnh).';
  const src = n.leadSource === 'model' ? 'dự báo của mô hình nhiệt' : 'mặc định — chưa có mô hình nhiệt';
  return `Bắt đầu làm lạnh lúc ${dayTime(n.applyAt)} — sớm ${n.leadMin} phút (${src}).`;
}

export function HabitsTab({ ai }: { ai: AiState }) {
  const h = ai.habits;
  const enabled = ai.habitEnabled === true;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const toggle = async (v: boolean) => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await activeAiStore().setHabitEnabled(v);
      setMsg(v ? 'Đã bật. Backend áp dụng ở chu kỳ tiếp theo (~1 phút).' : 'Đã tắt. AI vẫn học thói quen nhưng không đổi nhiệt độ.');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const n = h?.next ?? null;
  const last = h?.lastAction ?? null;
  const act = last ? ACTION[last.status] ?? { label: last.status, color: colors.secondary } : null;

  return (
    <View>
      <Group style={{ marginTop: 14 }}>
        <Row icon={Sparkles} title="Điều chỉnh theo thói quen" last
          subtitle="AI tự đổi nhiệt độ mục tiêu theo giờ bạn hay dùng và làm lạnh trước để đúng giờ đã đủ lạnh. Bạn đổi tay thì AI nhường đến lần sau."
          toggle={activeAiStore().readOnly ? undefined : { value: enabled, onChange: toggle }}
          value={activeAiStore().readOnly ? (enabled ? 'Bật' : 'Tắt') : undefined} />
      </Group>
      {busy ? <ActivityIndicator color={colors.primary} style={{ marginTop: 8 }} /> : null}
      {msg ? <Text style={[type.caption, styles.foot]}>{msg}</Text> : null}

      {!h ? (
        <Notice icon={Info} text="Backend AI chưa gửi dữ liệu thói quen. Cần chạy backend trên máy tính (python -m coolbox_ai worker)." />
      ) : (
        <>
          {h.status === 'collecting' ? (
            <Notice icon={Activity}
              text={`Đang học thói quen: một lịch chỉ được dùng khi lặp lại ít nhất ${h.minDays} ngày (≥ ${Math.round(h.minRatio * 100)}% số ngày tủ bật quanh giờ đó). Hiện có dữ liệu ${h.daysObserved} ngày, ${h.userChanges} lần bạn đổi nhiệt độ.`} />
          ) : null}

          {n ? (
            <>
              <SectionLabel>LẦN ĐIỀU CHỈNH TIẾP THEO</SectionLabel>
              <View style={styles.card}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <IconBadge icon={Timer} />
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={type.heading}>{`${n.time} → ${deg(n.setpoint)}`}</Text>
                    <Text style={type.caption}>{`${DAYS[n.days] ?? n.days} · lần tới ${dayTime(n.at)}`}</Text>
                  </View>
                </View>
                <Text style={[type.body, { marginTop: 12 }]}>{leadText(n)}</Text>
                {n.leadNote ? <Text style={[type.caption, { marginTop: 4 }]}>{n.leadNote}</Text> : null}
                <Text style={[type.caption, { marginTop: 8, color: n.state === 'blocked' ? colors.warning : colors.secondary }]}>
                  {n.state === 'blocked' ? `Chưa gửi được: ${BLOCKED[n.blockedReason ?? ''] ?? n.blockedReason}`
                    : n.state === 'disabled' ? 'Công tắc đang tắt — chỉ hiển thị, không đổi nhiệt độ.'
                      : n.state === 'sent' || n.state === 'sending' ? 'Đã gửi lệnh xuống tủ.'
                        : n.state === 'done' ? 'Nhiệt độ đã đúng mức.'
                          : enabled ? 'Đang chờ đến giờ.' : 'Bật công tắc để AI tự đổi.'}
                </Text>
              </View>
            </>
          ) : null}

          <SectionLabel>THÓI QUEN ĐÃ HỌC</SectionLabel>
          {h.habits.length ? (
            <Group>
              {h.habits.map((x, i) => (
                <Row key={x.key} icon={Thermometer} last={i === h.habits.length - 1}
                  title={`${x.time} → ${deg(x.setpoint)}`}
                  subtitle={`${DAYS[x.days] ?? x.days} · ${x.support}/${x.observed} ngày (${Math.round(x.ratio * 100)}%)`} />
              ))}
            </Group>
          ) : <Notice icon={Info} text="Chưa có thói quen nào lặp lại đủ số ngày." />}

          {last && act ? (
            <>
              <SectionLabel>LẦN GẦN NHẤT</SectionLabel>
              <Group>
                <Row icon={last.status === 'rejected' || last.status === 'expired' ? TriangleAlert : Sparkles}
                  tint={act.color} last title={`${dayTime(last.at)}: ${deg(last.previous)} → ${deg(last.setpoint)}`}
                  subtitle={`${act.label}${last.leadMin ? ` · làm lạnh trước ${last.leadMin} phút` : ''}`} />
              </Group>
            </>
          ) : null}

          <Text style={[type.caption, styles.foot]}>
            Thói quen học từ những lần bạn đổi nhiệt độ mục tiêu (trên app hoặc màn hình tủ); lần do AI đổi không được học lại.
            Thời gian làm lạnh trước là dự báo, không phải số đo. Tủ cần có mạng và đang ở chế độ Tự động.
            Cập nhật {hhmm(h.updatedAt)}.
          </Text>
        </>
      )}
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

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, ...shadow.soft },
  foot: { marginTop: 10, paddingHorizontal: 6 },
});
