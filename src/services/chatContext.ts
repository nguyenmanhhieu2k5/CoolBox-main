/**
 * Dựng "system instruction" cho chat box: vai trò trợ lý + ảnh chụp trạng thái tủ và AI tại thời điểm hỏi,
 * để Gemini trả lời dựa trên số liệu thật thay vì đoán.
 */
import type { CoolBoxState } from './types';
import { TARGET_MAX, TARGET_MIN } from './types';
import { TEC_FULL_DUTY } from './tecLevel';
import type { AiState } from './aiService';

const MODE_LABEL: Record<string, string> = { auto: 'Tự động', fast: 'Làm lạnh nhanh', eco: 'Tiết kiệm điện' };
const STATUS_LABEL: Record<string, string> = { cooling: 'đang làm lạnh', reached: 'đã đạt nhiệt độ mục tiêu', off: 'làm lạnh đang tắt' };
const PHASE_LABEL: Record<string, string> = {
  collecting: 'đang thu thập dữ liệu',
  training: 'đang huấn luyện',
  validating: 'đang kiểm định',
  deployed: 'đã triển khai',
  rejected: 'bị từ chối (chưa đạt chuẩn)',
};
const CONTROL_LABEL: Record<string, string> = { manual: 'thủ công', auto: 'tự động', ai: 'AI điều khiển' };
const HABIT_STATE: Record<string, string> = {
  waiting: 'đang chờ tới giờ',
  disabled: 'đang tắt',
  blocked: 'bị chặn',
  sending: 'đang gửi lệnh',
  sent: 'đã gửi, chờ tủ xác nhận',
  done: 'đã áp dụng',
};
const VALIDITY_LABEL: Record<string, string> = { ok: 'tin cậy', degraded: 'giảm độ tin cậy', invalid: 'chưa tin cậy' };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const deg = (v: unknown) => (isNum(v) ? `${v.toFixed(1)} °C` : 'không rõ');
const pct = (v: unknown) => (isNum(v) ? `${Math.round(v)} %` : 'không rõ');
const p2 = (n: number) => String(n).padStart(2, '0');
const clock = (ms: unknown) => (isNum(ms) && ms > 0 ? `${p2(new Date(ms).getHours())}:${p2(new Date(ms).getMinutes())}` : 'không rõ');
const ago = (ms: unknown, now: number) => {
  if (!isNum(ms) || ms <= 0) return 'không rõ';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s} giây trước`;
  if (s < 3600) return `${Math.round(s / 60)} phút trước`;
  return `${(s / 3600).toFixed(1)} giờ trước`;
};

function deviceSection(d: CoolBoxState | null): string[] {
  if (!d || !isNum(d.currentTemperature)) return ['Chưa nhận được dữ liệu từ tủ (app chưa kết nối Firebase hoặc tủ offline).'];
  // Service điền 0 khi chưa nhận được số đo nào; tủ thật không bao giờ đo đúng 0.0 °C (dải đặt 2–20 °C)
  const noReading = d.currentTemperature === 0;
  const lines = [
    noReading
      ? '- Nhiệt độ hiện tại trong tủ: CHƯA CÓ SỐ ĐO. App đang hiển thị 0.0 °C chỉ vì chưa nhận được dữ liệu từ tủ — tuyệt đối không nói nhiệt độ trong tủ là 0 °C.'
      : `- Nhiệt độ hiện tại trong tủ: ${deg(d.currentTemperature)}`,
    `- Nhiệt độ mục tiêu: ${deg(d.targetTemperature)} (cho phép ${TARGET_MIN}–${TARGET_MAX} °C)`,
    `- Trạng thái: ${STATUS_LABEL[d.status] ?? d.status ?? 'không rõ'}`,
    `- Chế độ: ${MODE_LABEL[d.selectedMode] ?? d.selectedMode ?? 'không rõ'}${d.autoMode ? ' (tự động điều chỉnh công suất)' : ''}`,
    `- Sò lạnh Peltier (TEC): ${d.peltierOn ? 'đang bật' : 'đang tắt'}, mức làm lạnh trên app ${pct(d.coolingPower)} ` +
      `(PWM thật ${pct(d.tecDuty)}; app quy ước PWM ${TEC_FULL_DUTY} % trở lên = mức 100 %)`,
    `- Quạt: ${d.fanOn ? 'đang bật' : 'đang tắt'}, tốc độ ${pct(d.fanSpeed)}`,
    `- Wi-Fi của tủ: ${d.wifiConnected ? 'đã kết nối' : 'mất kết nối'}`,
  ];
  const unread = (d.notifications ?? []).filter((n) => !n.read);
  if (unread.length) {
    lines.push(`- Thông báo chưa đọc (${unread.length}): ${unread.slice(0, 3).map((n) => `${n.title} — ${n.detail}`).join('; ')}`);
  }
  if (!d.wifiConnected || noReading) {
    lines.push('- LƯU Ý: tủ đang không gửi dữ liệu mới (mất kết nối hoặc chưa có số đo). Hãy nói rõ với người dùng là chưa có dữ liệu mới từ tủ, các số trên có thể là giá trị cũ, và gợi ý kiểm tra nguồn điện / Wi-Fi của tủ. Không suy diễn tình trạng làm lạnh từ các số này.');
  }
  return lines;
}

function aiSection(ai: AiState | null, now: number): string[] {
  if (!ai || (!ai.connected && !ai.recording)) return ['Chưa đọc được dữ liệu AI (backend chưa chạy hoặc chưa kết nối).'];
  const lines: string[] = [];
  if (ai.device.controlMode) {
    lines.push(`- Chế độ điều khiển của tủ: ${CONTROL_LABEL[ai.device.controlMode] ?? ai.device.controlMode}${ai.device.aiApplied ? ', AI đang được áp dụng' : ''}`);
  }
  if (isNum(ai.device.display)) lines.push(`- Nhiệt độ đang hiển thị trên màn hình tủ: ${deg(ai.device.display)}`);
  if (ai.device.lastUpdate) lines.push(`- Lần cập nhật dữ liệu gần nhất: ${ago(ai.device.lastUpdate, now)}`);

  const m = ai.model;
  if (m) {
    const mae = isNum(m.validationMeanMae) ? `, sai số kiểm định trung bình ${m.validationMeanMae.toFixed(2)} °C` : '';
    lines.push(`- Mô hình nhiệt (backend): ${PHASE_LABEL[m.phase] ?? m.phase}${m.version != null ? `, phiên bản ${m.version}` : ''}${mae}`);
  }
  if (ai.data) {
    lines.push(`- Dữ liệu học: ${ai.data.usableHours.toFixed(1)} giờ hợp lệ, ${ai.data.sessions} phiên, ${ai.data.readyForTraining ? 'đủ để huấn luyện' : 'chưa đủ để huấn luyện'}`);
  }

  const f = ai.forecast;
  if (f) {
    if (f.eta && isNum(f.eta.minutes)) {
      lines.push(`- Dự báo: còn khoảng ${Math.round(f.eta.minutes)} phút nữa đạt mục tiêu${f.eta.note ? ` (${f.eta.note})` : ''}`);
    } else if (f.status !== 'ok') {
      lines.push(`- Dự báo: ${f.status === 'low' ? 'độ tin cậy thấp' : 'chưa có'}${f.reasons?.length ? ` — ${f.reasons.join(', ')}` : ''}`);
    }
    if (f.current) {
      // duty có thể là 0..1 hoặc 0..100 tuỳ phiên bản backend
      const duty = f.current.duty <= 1 ? f.current.duty * 100 : f.current.duty;
      lines.push(`- Backend ghi nhận: cảm biến ${deg(f.current.temp)}, mục tiêu ${deg(f.current.setpoint)}, công suất TEC ${pct(duty)}`);
    }
  }

  const rec = ai.control?.recommendation;
  if (rec) {
    lines.push(`- Khuyến nghị điều khiển AI (${rec.mode === 'active' ? 'đang áp dụng' : 'chạy ngầm, chưa áp dụng'}): công suất ${pct(rec.duty)} thay vì ${pct(rec.baselineDuty)} — ${rec.reason}`);
  }

  if (ai.alerts.active.length) {
    const list = ai.alerts.active.slice(0, 3).map((a) => `[${a.severity}] ${a.message}${a.action ? ` → ${a.action}` : ''}`).join('; ');
    lines.push(`- Cảnh báo đang hoạt động (${ai.alerts.active.length}): ${list}`);
  } else {
    lines.push('- Không có cảnh báo AI nào đang hoạt động.');
  }

  const h = ai.habits;
  if (h) {
    const sw = ai.habitEnabled === true ? 'BẬT' : ai.habitEnabled === false ? 'TẮT' : 'không rõ';
    lines.push(`- Thói quen đặt nhiệt độ: công tắc ${sw}, ${h.status === 'learned' ? `đã học ${h.habits.length} thói quen` : `đang học (${h.daysObserved}/${h.minDays} ngày)`}`);
    if (h.next) {
      const state = HABIT_STATE[h.next.state] ?? h.next.state;
      lines.push(`  Lịch tiếp theo: ${h.next.time} → ${deg(h.next.setpoint)}, bắt đầu làm lạnh lúc ${clock(h.next.applyAt)} (${state}${h.next.blockedReason ? `: ${h.next.blockedReason}` : ''})`);
    }
  }

  const obj = ai.vts.sensor?.object;
  if (obj) {
    const eta = obj.eta && isNum(obj.eta.nomMin) ? `, ước tính ${Math.round(obj.eta.nomMin)} phút nữa đạt ${deg(obj.eta.targetC)}` : '';
    lines.push(`- Cảm biến ảo (Edge AI trên ESP32) ước tính nhiệt độ đồ vật trong tủ: ${deg(obj.estC)} (khoảng ${deg(obj.loC)}–${deg(obj.hiC)}, ${VALIDITY_LABEL[obj.validity] ?? obj.validity})${eta}`);
  }
  if (ai.vts.diag && ai.vts.diag.sensor !== 'ok') {
    lines.push(`- Chẩn đoán cảm biến: ${ai.vts.diag.sensor} (${ai.vts.diag.flags.join(', ') || 'không có cờ'})`);
  }
  if (ai.demo?.simulated) lines.push(`- Nguồn mô phỏng: ${ai.demo.label}.`);
  return lines;
}

const APP_GUIDE = [
  '- Trang chủ: xem nhiệt độ, kéo thanh trượt để đổi nhiệt độ mục tiêu, bật/tắt làm lạnh.',
  '- Nhiệt độ (chạm vào số nhiệt độ ở Trang chủ): đặt mục tiêu chi tiết.',
  '- Cài đặt → Chế độ hoạt động: chọn Tự động / Làm lạnh nhanh / Tiết kiệm điện.',
  '- Cài đặt → CoolBox AI Intelligence: các tab Tổng quan, Cảm biến ảo, Thói quen, Học tập, Dự báo, Điều khiển, Cảnh báo.',
  '- Cài đặt → Cấu hình kết nối: địa chỉ IP của tủ; Thông báo: lịch sử cảnh báo.',
  '- Thống kê: biểu đồ nhiệt độ và năng lượng.',
];

export function buildSystemInstruction(device: CoolBoxState | null, ai: AiState | null, now: number = Date.now()): string {
  const d = new Date(now);
  const stamp = `${p2(d.getHours())}:${p2(d.getMinutes())} ngày ${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
  return [
    'Bạn là trợ lý ảo của CoolBox — tủ lạnh mini thông minh dùng sò lạnh Peltier, điều khiển bằng ESP32 và ứng dụng di động CoolBox.',
    'Nhiệm vụ: trả lời câu hỏi của người dùng về tình trạng tủ, cách dùng app, cách bảo quản đồ uống/thực phẩm trong tủ mini, và giải thích các tính năng AI của tủ.',
    '',
    'QUY TẮC TRẢ LỜI:',
    '- Luôn trả lời bằng tiếng Việt, thân thiện, ngắn gọn (thường 1–4 câu; dùng gạch đầu dòng khi liệt kê).',
    '- Trả lời bằng văn bản thuần, KHÔNG dùng markdown (không **, không #, không bảng).',
    '- Khi nói về tình trạng tủ, chỉ dùng số liệu trong phần DỮ LIỆU bên dưới; không bịa số. Nếu thiếu dữ liệu thì nói rõ là chưa có.',
    '- Bạn KHÔNG điều khiển được tủ. Nếu người dùng muốn đổi nhiệt độ/chế độ, hướng dẫn họ thao tác trong app.',
    `- Nhiệt độ mục tiêu của tủ chỉ đặt được trong khoảng ${TARGET_MIN}–${TARGET_MAX} °C; tủ Peltier làm lạnh chậm hơn tủ lạnh nén và phụ thuộc nhiệt độ phòng.`,
    '- Câu hỏi ngoài phạm vi tủ lạnh/app: trả lời ngắn gọn nếu vô hại, rồi gợi ý quay lại chủ đề CoolBox.',
    '',
    `DỮ LIỆU TỦ (cập nhật lúc ${stamp}):`,
    ...deviceSection(device),
    '',
    ai?.demo?.simulated
      ? 'DỮ LIỆU AI MÔ PHỎNG. Khi trích số liệu phần này, ghi rõ là mô phỏng. Chỉ dùng phần DỮ LIỆU TỦ ở trên để trả lời về thiết bị thật.'
      : ai?.recording
        ? `DỮ LIỆU AI ĐÃ LƯU CỦA ${ai.recording.deviceId} (${new Date(ai.recording.lastSampleAt).toLocaleString('vi-VN')}). Dùng phần DỮ LIỆU TỦ cho trạng thái hiện tại.`
        : 'DỮ LIỆU AI CỦA TỦ:',
    ...aiSection(ai, now),
    '',
    'HƯỚNG DẪN NHANH CÁC MÀN HÌNH APP:',
    ...APP_GUIDE,
  ].join('\n');
}
