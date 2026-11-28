import React, { useState } from 'react';
import { Platform, StyleSheet, Switch, Text, View } from 'react-native';
import { Thermometer, TriangleAlert } from 'lucide-react-native';
import { alertTime, coolingAction, coolingProfile, setCoolingNotifications, useCoolingAlerts } from '../../services/coolingAlerts';
import { dutyToLevel } from '../../services/tecLevel';
import { colors, radius, type } from '../../theme';

const labels = {
  offline: 'Chờ số đo mới từ tủ',
  sensor: 'Tạm dừng theo dõi do trạng thái cảm biến hoặc khóa sò lạnh',
  waiting: `Đang gom số đo, cần khoảng ${(coolingProfile?.window ?? 5) + 2} phút liên tục`,
  // minDuty là duty thật; đổi sang thang "Mức làm lạnh" mà trang chủ hiển thị.
  standby: `Chỉ theo dõi khi mức làm lạnh từ ${dutyToLevel(coolingProfile?.minDuty ?? 25)}% và nhiệt độ còn cao hơn mục tiêu ${coolingProfile?.marginC ?? 1} °C trở lên`,
  normal: 'Tủ làm lạnh bình thường so với mô hình đã học',
  warning: 'Tủ đang làm lạnh yếu hơn thường lệ',
};
export function CoolingMonitorCard() {
  const { current, enabled, events } = useCoolingAlerts();
  const lastEvent = events[0];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const warning = current.state === 'warning';
  const Icon = warning ? TriangleAlert : Thermometer;
  const toggle = async (on: boolean) => {
    setBusy(true);
    setError('');
    try { await setCoolingNotifications(on); }
    catch (e) { setError(e instanceof Error ? e.message : 'Chưa cập nhật được thông báo.'); }
    finally { setBusy(false); }
  };
  return <View style={[styles.card, warning && styles.warning]} accessibilityLiveRegion="polite">
    <View style={styles.row}>
      <Icon size={19} color={warning ? colors.warning : colors.primary} />
      <View style={{ flex: 1 }}>
        <Text style={type.heading}>{warning ? labels.warning : 'Theo dõi làm lạnh'}</Text>
        <Text style={type.caption}>{warning ? coolingAction : labels[current.state]}</Text>
        {!warning && lastEvent ? <Text style={type.caption}>Lần phát hiện gần nhất: {alertTime(lastEvent.at)}</Text> : null}
      </View>
    </View>
    {Platform.OS === 'android' && <View style={styles.row}>
      <Text style={[type.caption, { flex: 1 }]}>Báo trên điện thoại khi làm lạnh yếu</Text>
      <Switch accessibilityLabel="Thông báo khi tủ làm lạnh yếu" value={enabled} disabled={busy} onValueChange={toggle} />
    </View>}
    {error ? <Text style={type.caption}>{error}</Text> : null}
  </View>;
}
const styles = StyleSheet.create({
  card: { marginTop: 8, paddingHorizontal: 14, paddingVertical: 8, gap: 4, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  warning: { backgroundColor: '#FFF5E5', borderColor: colors.warning },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
