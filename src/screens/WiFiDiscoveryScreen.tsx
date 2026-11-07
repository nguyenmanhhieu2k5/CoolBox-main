import React, { useState, useEffect } from 'react';
import { Text, View, ActivityIndicator, Alert } from 'react-native';
import { Wifi, WifiOff, CheckCircle } from 'lucide-react-native';
import { colors, radius, shadow, type } from '../theme';
import { PressableScale } from '../components/ui/PressableScale';
import { Page } from './Page';

interface WiFiDiscoveryScreenProps {
  onComplete: () => void;
}

export function WiFiDiscoveryScreen({ onComplete }: WiFiDiscoveryScreenProps) {
  const [scanning, setScanning] = useState(true);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Kiểm tra kết nối WiFi
    checkWiFiConnection();
  }, []);

  const checkWiFiConnection = async () => {
    setScanning(true);
    setError(null);

    try {
      // Giả lập quá trình kiểm tra WiFi
      await new Promise(resolve => setTimeout(resolve, 2000));

      // Trong production, bạn sẽ kiểm tra WiFi thật:
      // const netInfo = await NetInfo.fetch();
      // if (netInfo.isConnected && netInfo.type === 'wifi') { ... }

      // Hiện tại giả định đã kết nối WiFi
      setConnected(true);
      setScanning(false);

      // Tự động chuyển sang màn hình chính sau 1.5s
      setTimeout(() => {
        onComplete();
      }, 1500);
    } catch (err: any) {
      setScanning(false);
      setError(err.message || 'Không thể kiểm tra kết nối WiFi');
    }
  };

  const retryConnection = () => {
    checkWiFiConnection();
  };

  const skipSetup = () => {
    Alert.alert(
      'Bỏ qua thiết lập?',
      'Ứng dụng cần WiFi để kết nối với Firebase. Bạn có chắc muốn bỏ qua?',
      [
        { text: 'Hủy', style: 'cancel' },
        { text: 'Bỏ qua', style: 'destructive', onPress: onComplete }
      ]
    );
  };

  return (
    <Page>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 }}>
        {/* Icon */}
        <View style={{
          width: 120,
          height: 120,
          borderRadius: 60,
          backgroundColor: connected ? colors.success + '20' : colors.primary + '20',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: 32,
          ...shadow.soft
        }}>
          {scanning ? (
            <ActivityIndicator size="large" color={colors.primary} />
          ) : connected ? (
            <CheckCircle size={64} color={colors.success} strokeWidth={2} />
          ) : (
            <WifiOff size={64} color={colors.warning} strokeWidth={2} />
          )}
        </View>

        {/* Tiêu đề */}
        <Text style={[type.title, { textAlign: 'center', marginBottom: 12 }]}>
          {scanning ? 'Đang tìm WiFi...' : connected ? 'Đã kết nối!' : 'Không tìm thấy WiFi'}
        </Text>

        {/* Mô tả */}
        <Text style={[type.body, { color: colors.secondary, textAlign: 'center', marginBottom: 40 }]}>
          {scanning
            ? 'Vui lòng đợi trong khi chúng tôi kiểm tra kết nối WiFi của bạn.'
            : connected
            ? 'Kết nối WiFi thành công. Đang khởi động ứng dụng...'
            : 'Ứng dụng cần kết nối WiFi để điều khiển CoolBox qua Firebase.'
          }
        </Text>

        {/* Hiển thị lỗi nếu có */}
        {error && (
          <View style={{
            padding: 16,
            backgroundColor: colors.danger + '15',
            borderRadius: radius.lg,
            marginBottom: 24,
            width: '100%'
          }}>
            <Text style={[type.caption, { color: colors.danger }]}>{error}</Text>
          </View>
        )}

        {/* Nút hành động */}
        {!scanning && !connected && (
          <View style={{ width: '100%', gap: 12 }}>
            <PressableScale
              onPress={retryConnection}
              style={{
                paddingVertical: 16,
                backgroundColor: colors.primary,
                borderRadius: radius.lg,
                alignItems: 'center',
                ...shadow.soft
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Wifi size={20} color="#fff" strokeWidth={2} />
                <Text style={{ ...type.body, color: '#fff', fontWeight: '700' }}>
                  Thử lại
                </Text>
              </View>
            </PressableScale>

            <PressableScale
              onPress={skipSetup}
              style={{
                paddingVertical: 16,
                backgroundColor: colors.surface,
                borderRadius: radius.lg,
                alignItems: 'center',
                borderWidth: 1,
                borderColor: colors.border
              }}
            >
              <Text style={{ ...type.body, color: colors.secondary, fontWeight: '600' }}>
                Bỏ qua
              </Text>
            </PressableScale>
          </View>
        )}

        {/* Ghi chú */}
        <View style={{ marginTop: 40 }}>
          <Text style={[type.caption, { color: colors.secondary, textAlign: 'center' }]}>
            💡 Đảm bảo thiết bị của bạn đã kết nối WiFi{'\n'}để sử dụng tính năng điều khiển từ xa
          </Text>
        </View>
      </View>
    </Page>
  );
}
