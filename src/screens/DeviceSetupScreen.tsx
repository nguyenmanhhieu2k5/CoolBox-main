import React, { useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { colors, radius, shadow, type } from '../theme';
import { useNav } from '../navigation/NavContext';
import { saveDeviceConfig, loadDeviceConfig, clearDeviceConfig } from '../services/storage';
import { PressableScale } from '../components/ui/PressableScale';
import { Group, ScreenHeader } from '../components/ui/kit';
import { Page } from './Page';

export function DeviceSetupScreen() {
  const { pop } = useNav();
  const [ip, setIp] = useState('');
  const [port, setPort] = useState('80');
  const [testing, setTesting] = useState(false);
  const [saved, setSaved] = useState(false);

  // Load current config on mount
  React.useEffect(() => {
    loadDeviceConfig().then((config) => {
      if (config) {
        setIp(config.ip);
        setPort(config.port.toString());
      }
    });
  }, []);

  const testConnection = async () => {
    if (!ip.trim()) {
      Alert.alert('Lỗi', 'Vui lòng nhập địa chỉ IP');
      return;
    }
    const portNum = parseInt(port, 10) || 80;
    setTesting(true);
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      const resp = await fetch(`http://${ip.trim()}:${portNum}/api/status`, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (resp.ok) {
        Alert.alert('Thành công', 'Kết nối với thiết bị thành công!');
      } else {
        Alert.alert('Lỗi', `HTTP ${resp.status}: Kiểm tra lại địa chỉ IP`);
      }
    } catch (err: any) {
      Alert.alert('Lỗi kết nối', err.message || 'Không thể kết nối với thiết bị');
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!ip.trim()) {
      Alert.alert('Lỗi', 'Vui lòng nhập địa chỉ IP');
      return;
    }
    const portNum = parseInt(port, 10) || 80;
    await saveDeviceConfig({ ip: ip.trim(), port: portNum });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
    Alert.alert('Đã lưu', 'Cấu hình thiết bị đã được lưu. Khởi động lại ứng dụng để áp dụng.');
  };

  const clear = async () => {
    Alert.alert('Xóa cấu hình?', 'Bạn có chắc muốn xóa cấu hình thiết bị đã lưu?', [
      { text: 'Hủy', style: 'cancel' },
      {
        text: 'Xóa',
        style: 'destructive',
        onPress: async () => {
          await clearDeviceConfig();
          setIp('');
          setPort('80');
          Alert.alert('Đã xóa', 'Cấu hình thiết bị đã bị xóa');
        },
      },
    ]);
  };

  return (
    <Page>
      <ScreenHeader title="Cấu hình thiết bị" onBack={pop} />

      <Text style={[type.body, { marginTop: 16, color: colors.secondary }]}>
        Nhập địa chỉ IP của ESP32 CoolBox trên mạng Wi-Fi. Bạn có thể xem IP trên màn hình TFT hoặc trong bảng quản lý router.
      </Text>

      <Group style={{ marginTop: 20 }}>
        <View style={{ paddingVertical: 16 }}>
          <Text style={[type.caption, { marginBottom: 8 }]}>Địa chỉ IP</Text>
          <TextInput
            value={ip}
            onChangeText={setIp}
            placeholder="192.168.1.100"
            keyboardType="numeric"
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              ...type.body,
              paddingVertical: 12,
              paddingHorizontal: 14,
              backgroundColor: colors.surface,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          />
        </View>
        <View style={{ paddingVertical: 16, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Text style={[type.caption, { marginBottom: 8 }]}>Cổng (Port)</Text>
          <TextInput
            value={port}
            onChangeText={setPort}
            placeholder="80"
            keyboardType="numeric"
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              ...type.body,
              paddingVertical: 12,
              paddingHorizontal: 14,
              backgroundColor: colors.surface,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          />
        </View>
      </Group>

      <PressableScale
        onPress={testConnection}
        disabled={testing}
        style={{
          marginTop: 20,
          paddingVertical: 14,
          backgroundColor: testing ? colors.border : colors.primary,
          borderRadius: radius.lg,
          alignItems: 'center',
          ...shadow.soft,
        }}
      >
        <Text style={{ ...type.body, color: '#fff', fontWeight: '700' }}>
          {testing ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}
        </Text>
      </PressableScale>

      <PressableScale
        onPress={save}
        style={{
          marginTop: 12,
          paddingVertical: 14,
          backgroundColor: saved ? colors.success : colors.text,
          borderRadius: radius.lg,
          alignItems: 'center',
          ...shadow.soft,
        }}
      >
        <Text style={{ ...type.body, color: '#fff', fontWeight: '700' }}>
          {saved ? '✓ Đã lưu' : 'Lưu cấu hình'}
        </Text>
      </PressableScale>

      <PressableScale
        onPress={clear}
        style={{
          marginTop: 12,
          paddingVertical: 14,
          backgroundColor: colors.surface,
          borderRadius: radius.lg,
          alignItems: 'center',
          borderWidth: 1,
          borderColor: colors.border,
        }}
      >
        <Text style={{ ...type.body, color: colors.danger, fontWeight: '700' }}>
          Xóa cấu hình đã lưu
        </Text>
      </PressableScale>

      <View style={{ marginTop: 24, padding: 16, backgroundColor: '#FFF4E5', borderRadius: radius.lg }}>
        <Text style={[type.caption, { color: '#8B6914' }]}>
          💡 <Text style={{ fontWeight: '700' }}>Lưu ý:</Text> Sau khi lưu cấu hình, bạn cần khởi động lại ứng dụng để kết nối với thiết bị.
        </Text>
      </View>
    </Page>
  );
}
