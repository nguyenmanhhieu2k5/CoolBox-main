/**
 * Gemini REST client cho chat box trong app.
 *
 * Gọi thẳng generativelanguage.googleapis.com từ điện thoại (không qua backend Python).
 * Key đọc từ EXPO_PUBLIC_GEMINI_API_KEY trong file .env → được Expo nhúng vào bundle lúc build,
 * nên hãy giới hạn key này trong Google AI Studio (chỉ Generative Language API).
 */

export interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

export class GeminiError extends Error {
  constructor(message: string, readonly code: number | null = null, readonly retryable = false) {
    super(message);
    this.name = 'GeminiError';
  }
}

// Expo chỉ inline biến môi trường khi truy cập tĩnh theo dạng process.env.EXPO_PUBLIC_X
const API_KEY = (process.env.EXPO_PUBLIC_GEMINI_API_KEY ?? '').trim();
const PRIMARY_MODEL = (process.env.EXPO_PUBLIC_GEMINI_MODEL ?? '').trim() || 'gemini-3.5-flash';
/** Thử lần lượt khi model chính lỗi (không còn cung cấp / hết quota / bận). Kiểm tra 2026-11-15 bằng key của dự án. */
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-2.5-flash'];
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const TIMEOUT_MS = 45_000;
const MAX_OUTPUT_TOKENS = 1024;

export const GEMINI_MODEL = PRIMARY_MODEL;
export const hasGeminiKey = (): boolean => API_KEY.length > 0;

/** Gemini yêu cầu các lượt xen kẽ; gộp các lượt cùng vai trò liên tiếp (vd: user gửi lại sau lỗi). */
function normaliseTurns(turns: ChatTurn[]): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const t of turns) {
    const text = t.text.trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.text = `${last.text}\n${text}`;
    else out.push({ role: t.role, text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

interface GenerateResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string };
}

const FINISH_MESSAGES: Record<string, string> = {
  SAFETY: 'Câu trả lời bị bộ lọc an toàn của Gemini chặn. Hãy hỏi theo cách khác.',
  RECITATION: 'Gemini không trả lời được vì nội dung trùng nguồn có bản quyền.',
  PROHIBITED_CONTENT: 'Nội dung này không được Gemini hỗ trợ.',
  BLOCKLIST: 'Nội dung này không được Gemini hỗ trợ.',
};

async function callModel(model: string, system: string, turns: ChatTurn[], signal: AbortSignal | undefined, withThinkingConfig: boolean): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();
  signal?.addEventListener('abort', onOuterAbort);

  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
    generationConfig: {
      temperature: 0.6,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      // Tắt "suy nghĩ" dài để chat phản hồi trong vài giây; model nào không nhận tham số này sẽ được gọi lại không kèm.
      ...(withThinkingConfig ? { thinkingConfig: { thinkingLevel: 'minimal' } } : {}),
    },
  };

  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    if (signal?.aborted) throw new GeminiError('Đã huỷ.', null, false);
    if (controller.signal.aborted) throw new GeminiError(`Gemini (${model}) phản hồi quá lâu.`, null, true);
    throw new GeminiError('Không kết nối được tới Gemini. Kiểm tra mạng của điện thoại.', null, false);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuterAbort);
  }

  let data: GenerateResponse = {};
  try {
    data = (await res.json()) as GenerateResponse;
  } catch {
    /* thân phản hồi không phải JSON — xử lý theo mã HTTP bên dưới */
  }

  if (!res.ok) {
    const msg = data.error?.message ?? `HTTP ${res.status}`;
    if (res.status === 400 && withThinkingConfig) return callModel(model, system, turns, signal, false);
    if (res.status === 400) throw new GeminiError(`Yêu cầu không hợp lệ: ${msg}`, 400, false);
    if (res.status === 401 || res.status === 403) throw new GeminiError('API key Gemini không hợp lệ hoặc không có quyền. Kiểm tra EXPO_PUBLIC_GEMINI_API_KEY.', res.status, false);
    if (res.status === 404) throw new GeminiError(`Model ${model} không khả dụng với key này.`, 404, true);
    if (res.status === 429) throw new GeminiError('Đã vượt hạn mức gọi Gemini. Thử lại sau ít phút.', 429, true);
    throw new GeminiError(`Gemini đang bận (${res.status}). Thử lại sau.`, res.status, res.status >= 500);
  }

  if (data.promptFeedback?.blockReason) {
    throw new GeminiError(FINISH_MESSAGES[data.promptFeedback.blockReason] ?? 'Câu hỏi bị Gemini từ chối.', null, false);
  }
  const cand = data.candidates?.[0];
  const text = (cand?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('')
    .trim();
  if (!text) {
    const reason = cand?.finishReason ?? '';
    throw new GeminiError(FINISH_MESSAGES[reason] ?? 'Gemini trả về câu trả lời rỗng. Hãy thử lại.', null, reason === 'MAX_TOKENS' ? false : true);
  }
  return text;
}

/**
 * Gửi hội thoại lên Gemini và nhận câu trả lời. Thử model chính trước, lỗi nào do phía Google
 * (model không còn, quá tải, timeout) thì chuyển sang model dự phòng; lỗi key/mạng/nội dung thì báo ngay.
 */
export async function generateReply(opts: { system: string; history: ChatTurn[]; signal?: AbortSignal }): Promise<{ text: string; model: string }> {
  if (!API_KEY) throw new GeminiError('Chưa cấu hình EXPO_PUBLIC_GEMINI_API_KEY trong file .env của app.', null, false);
  const turns = normaliseTurns(opts.history);
  if (!turns.length) throw new GeminiError('Chưa có nội dung để gửi.', null, false);

  const models = [PRIMARY_MODEL, ...FALLBACK_MODELS.filter((m) => m !== PRIMARY_MODEL)];
  let lastError: GeminiError | null = null;
  for (const model of models) {
    try {
      const text = await callModel(model, opts.system, turns, opts.signal, true);
      return { text, model };
    } catch (e) {
      const err = e instanceof GeminiError ? e : new GeminiError(String(e), null, false);
      if (!err.retryable || opts.signal?.aborted) throw err;
      console.warn(`[gemini] ${model}: ${err.message} → thử model tiếp theo`);
      lastError = err;
    }
  }
  throw lastError ?? new GeminiError('Không gọi được Gemini.', null, false);
}

/** Gemini hay trả markdown; UI chat hiển thị văn bản thuần nên bỏ các ký hiệu phổ biến. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/```[a-zA-Z]*\n?([\s\S]*?)```/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
