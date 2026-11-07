import { push, ref, set } from 'firebase/database';
import { database } from '../config/firebase';

/** A command that has not reached the device within this window is dropped by the ESP32 (e.g. after reconnecting). */
export const COMMAND_TTL_MS = 60_000;

/**
 * Khai báo vật phẩm cho cảm biến nhiệt ảo (Edge AI trên ESP32). Đây là THÔNG TIN NGƯỜI DÙNG KHAI BÁO, không phải số đo.
 * Firmware kiểm tra lại phạm vi và trả kết quả qua commands_ack ("applied" / "rejected").
 */
export interface ObjectCommand {
  op: 'start' | 'stop';
  id?: string;
  /** tối đa ~20 ký tự (firmware lưu 23 byte UTF-8) */
  name?: string;
  kind?: 'water';
  volumeMl?: number;
  /** khoảng nhiệt độ ban đầu của nước do người dùng ước lượng (°C) */
  t0Lo?: number;
  t0Hi?: number;
  targetC?: number;
  /** epoch ms lúc đặt vào tủ; 0 = vừa đặt vào */
  placedAt?: number;
}

export interface CommandFields {
  setpoint?: number;
  peltier?: { on: boolean; percent: number };
  fan?: { percent: number };
  auto?: { enabled: boolean };
  /** AI Adaptive mode — applied by the firmware after `auto` */
  ai?: { enabled: boolean };
  /** Virtual Thermal Sensor: bắt đầu / kết thúc phiên vật phẩm */
  object?: ObjectCommand;
}

export interface DeviceCommand extends CommandFields {
  /** unique id, echoed back by the ESP32 in commands_ack */
  id: string;
  timestamp: number;
  /** ESP32 (once NTP-synced) ignores the command after this epoch ms */
  expiresAt: number;
}

export function makeCommand(deviceId: string, fields: CommandFields, now = Date.now()): DeviceCommand {
  return {
    ...fields,
    // push() without a value only generates a unique key locally; nothing is written there
    id: push(ref(database, `devices/${deviceId}/command_ids`)).key ?? `${now}`,
    timestamp: now,
    expiresAt: now + COMMAND_TTL_MS,
  };
}

/**
 * set (not update): the node holds only the latest command, so fields of an older command
 * (e.g. a previous setpoint) are not re-applied by the ESP32 together with a new one.
 */
export async function writeCommand(deviceId: string, fields: CommandFields): Promise<string> {
  const cmd = makeCommand(deviceId, fields);
  await set(ref(database, `devices/${deviceId}/commands`), cmd);
  return cmd.id;
}
