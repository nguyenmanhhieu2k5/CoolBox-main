/**
 * "Mức làm lạnh" hiển thị trên app <-> duty PWM THẬT của sò lạnh (TEC).
 *
 * Người dùng đo trên tủ thật ngày 27/11/2026 và thấy sò chạy 30 % lạnh ngang, thậm chí hơn, khi chạy 60–100 %.
 * Lý do là tản nhiệt mặt nóng nhỏ, nên chạy mạnh hơn chỉ sinh thêm nhiệt.
 * Vì vậy app hiển thị:
 *   - duty 30 % là mức làm lạnh 100 %;
 *   - mọi duty từ 30 % trở lên cũng là 100 %;
 *   - dưới 30 % thì đổi tỉ lệ thẳng (duty 15 % = mức 50 %).
 * Thanh kéo trên app dùng cùng thang này, nên kéo hết 100 % sẽ gửi duty 30 % xuống ESP32.
 *
 * Cố ý: đây là cách hiển thị người dùng chọn, KHÔNG phải lỗi. Chỉ app đổi thang.
 * Firebase /state.peltierPercent, telemetry, backend AI và báo cáo vẫn dùng duty THẬT.
 * Trong app, duty thật nằm ở state.tecDuty; màn Thông tin thiết bị và khung chat cũng hiện số này.
 * Muốn đổi mốc thì sửa TEC_FULL_DUTY.
 */
export const TEC_FULL_DUTY = 30;

/** duty thật (%) -> mức làm lạnh hiển thị (%), đạt 100 từ TEC_FULL_DUTY trở lên. */
export function dutyToLevel(duty: number): number {
  if (!(duty > 0)) return 0;
  return Math.min(100, Math.round((duty * 100) / TEC_FULL_DUTY));
}

/** Mức làm lạnh người dùng chọn (%) -> duty thật gửi xuống ESP32 (số nguyên %, firmware đọc intValue). */
export function levelToDuty(level: number): number {
  if (!(level > 0)) return 0;
  return Math.min(TEC_FULL_DUTY, Math.max(1, Math.round((level * TEC_FULL_DUTY) / 100)));
}
