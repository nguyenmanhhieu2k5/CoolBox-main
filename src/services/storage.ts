import AsyncStorage from '@react-native-async-storage/async-storage';

const DEVICE_IP_KEY = '@coolbox:device_ip';
const DEVICE_PORT_KEY = '@coolbox:device_port';

export interface DeviceConfig {
  ip: string;
  port: number;
}

export async function saveDeviceConfig(config: DeviceConfig): Promise<void> {
  await AsyncStorage.multiSet([
    [DEVICE_IP_KEY, config.ip],
    [DEVICE_PORT_KEY, config.port.toString()],
  ]);
}

export async function loadDeviceConfig(): Promise<DeviceConfig | null> {
  try {
    const [[, ip], [, port]] = await AsyncStorage.multiGet([DEVICE_IP_KEY, DEVICE_PORT_KEY]);
    if (!ip) return null;
    return { ip, port: port ? parseInt(port, 10) : 80 };
  } catch (err) {
    console.error('[Storage] Failed to load device config:', err);
    return null;
  }
}

export async function clearDeviceConfig(): Promise<void> {
  await AsyncStorage.multiRemove([DEVICE_IP_KEY, DEVICE_PORT_KEY]);
}
