import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { PressableScale } from '../../components/ui/PressableScale';
import { useNav } from '../../navigation/NavContext';
import { homeModel, pretrainedAi, setAiSource } from '../../services/aiService';
import { forecastAtCurrentDuty } from '../../services/temperatureForecast';
import { useCoolBox } from '../../state/useCoolBox';
import { colors, radius, type } from '../../theme';

const temperature = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const timestamp = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });

export function HomeAiSummary() {
  const { push } = useNav();
  const input = useCoolBox(s => s.forecastInput);
  const saved = pretrainedAi.forecast;
  const savedAt = saved?.originAt ?? saved?.madeAt ?? 0;
  const fromDevice = input && homeModel && input.current.ts >= savedAt ? forecastAtCurrentDuty(homeModel, input) : [];
  const usingDevice = fromDevice.length > 0;
  const horizons = usingDevice ? fromDevice : saved?.horizons ?? [];
  const asOf = usingDevice && input ? input.current.ts : savedAt;
  const version = usingDevice ? homeModel?.version : saved?.modelVersion;
  const openDetails = () => {
    setAiSource('pretrained');
    push('ai');
  };

  return (
    <PressableScale style={styles.card} onPress={openDetails} pressedScale={0.99}
      accessibilityRole="button" accessibilityHint="Xem chi tiết mô hình nhiệt">
      <View style={styles.header}>
        <Text style={type.heading}>Nhiệt độ dự đoán</Text>
        <ChevronRight size={17} color={colors.secondary} />
      </View>
      {horizons.length > 0 ? (
        <>
          <Text style={type.caption}>{usingDevice || saved?.policy === 'hold'
            ? 'Nếu giữ mức làm lạnh tại thời điểm đo' : 'Theo chế độ làm lạnh ở thời điểm đo'}</Text>
          <View style={styles.horizons}>
            {horizons.map(h => (
              <View key={h.minutes} style={styles.horizon}>
                <Text style={type.caption}>Sau {h.minutes} phút</Text>
                <Text style={styles.value}>{temperature.format(h.display ?? h.temp)} °C</Text>
              </View>
            ))}
          </View>
          <Text style={type.caption}>
            {pretrainedAi.demo?.simulated && !usingDevice ? 'Mô phỏng' : usingDevice ? 'Số đo từ tủ' : 'Số đo đã lưu'}
            {asOf ? ` · ${timestamp.format(asOf)}` : ''}
            {version != null ? ` · v${version}${homeModel?.experimental ? ' thử nghiệm' : ''}` : ''}
          </Text>
        </>
      ) : <Text style={type.caption}>Chưa đủ số đo để dự báo nhiệt độ.</Text>}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 10, paddingVertical: 10, paddingHorizontal: 14, gap: 5, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  horizons: { flexDirection: 'row', gap: 8, marginVertical: 3 },
  horizon: { flex: 1 },
  value: { ...type.heading, fontSize: 21, color: colors.primary, fontVariant: ['tabular-nums'] },
});
