import React, { useEffect, useState } from 'react';
import { LogBox } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import 'react-native-reanimated';
import { coolBox } from './src/services';
import { startCoolingMonitor } from './src/services/coolingAlerts';
import { Navigator } from './src/navigation/Navigator';
import { WiFiDiscoveryScreen } from './src/screens/WiFiDiscoveryScreen';

if (__DEV__) {
  LogBox.ignoreLogs(["[Reanimated] Reduced motion setting is overwritten with mode 'never'."]);
}

export default function App() {
  const [wifiSetupComplete, setWifiSetupComplete] = useState(false);

  // The service is the single source of device state; start/stop with the app.
  useEffect(() => {
    if (wifiSetupComplete) {
      coolBox.start();
      const stopMonitor = startCoolingMonitor();
      return () => { stopMonitor(); coolBox.stop(); };
    }
  }, [wifiSetupComplete]);

  // Hiển thị màn hình WiFi Discovery trước
  if (!wifiSetupComplete) {
    return (
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <WiFiDiscoveryScreen onComplete={() => setWifiSetupComplete(true)} />
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Navigator />
    </SafeAreaProvider>
  );
}
