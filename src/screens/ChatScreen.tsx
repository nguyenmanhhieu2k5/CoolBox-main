import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CircleAlert, RotateCcw, SendHorizontal, Sparkles, Trash2 } from 'lucide-react-native';
import { colors, radius, shadow, type } from '../theme';
import { useLayout } from '../hooks/useLayout';
import { useNav } from '../navigation/NavContext';
import { useCoolBox } from '../state/useCoolBox';
import { useAi } from '../services/aiService';
import { PressableScale } from '../components/ui/PressableScale';
import { ScreenHeader } from '../components/ui/kit';
import { buildSystemInstruction } from '../services/chatContext';
import { GEMINI_MODEL, GeminiError, generateReply, hasGeminiKey, stripMarkdown } from '../services/geminiService';

/**
 * Chat box với trợ lý Gemini. Mỗi câu hỏi được gửi kèm ảnh chụp trạng thái tủ + AI (chatContext.ts)
 * nên trợ lý trả lời được "tủ đang thế nào". Lịch sử lưu cục bộ trên máy (AsyncStorage).
 */

type Role = 'user' | 'model' | 'error';
interface ChatMessage {
  id: string;
  role: Role;
  text: string;
  at: number;
}

const STORAGE_KEY = '@coolbox:chat_history';
const MAX_STORED = 60;
/** số lượt gần nhất gửi lên Gemini (mỗi lượt ≈ vài chục token) */
const CONTEXT_TURNS = 20;

const SUGGESTIONS = [
  'Tủ đang ở trạng thái nào?',
  'Bao lâu nữa tủ đạt nhiệt độ mục tiêu?',
  'Nên để bao nhiêu độ cho nước ngọt và bia?',
  'Chế độ Tiết kiệm điện khác gì Làm lạnh nhanh?',
  'AI của tủ đang học đến đâu rồi?',
  'Tủ có cảnh báo gì không?',
];

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const p2 = (n: number) => String(n).padStart(2, '0');
const hhmm = (ms: number) => `${p2(new Date(ms).getHours())}:${p2(new Date(ms).getMinutes())}`;

export function ChatScreen() {
  const { pop } = useNav();
  const l = useLayout();
  const device = useCoolBox((s) => s);
  const ai = useAi((s) => s);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const abortRef = useRef<AbortController | null>(null);
  const keyOk = useMemo(() => hasGeminiKey(), []);

  // Khôi phục lịch sử đã lưu
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (!alive || !raw) return;
        const parsed = JSON.parse(raw) as ChatMessage[];
        if (Array.isArray(parsed)) setMessages(parsed.filter((m) => m && (m.role === 'user' || m.role === 'model') && typeof m.text === 'string'));
      })
      .catch((e) => console.warn('[chat] không đọc được lịch sử:', e))
      .finally(() => alive && setLoaded(true));
    return () => {
      alive = false;
      abortRef.current?.abort();
    };
  }, []);

  // Lưu lịch sử (bỏ các bong bóng lỗi)
  useEffect(() => {
    if (!loaded) return;
    const keep = messages.filter((m) => m.role !== 'error').slice(-MAX_STORED);
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(keep)).catch((e) => console.warn('[chat] không lưu được lịch sử:', e));
  }, [messages, loaded]);

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
  }, []);

  /** Gọi Gemini với lịch sử hiện có (lượt cuối phải là của người dùng). */
  const ask = useCallback(
    async (history: ChatMessage[]) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(true);
      try {
        const turns = history
          .filter((m) => m.role === 'user' || m.role === 'model')
          .slice(-CONTEXT_TURNS)
          .map((m) => ({ role: m.role as 'user' | 'model', text: m.text }));
        const { text } = await generateReply({
          system: buildSystemInstruction(device, ai),
          history: turns,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setMessages((m) => [...m, { id: newId(), role: 'model', text: stripMarkdown(text), at: Date.now() }]);
      } catch (e) {
        if (controller.signal.aborted) return;
        const msg = e instanceof GeminiError ? e.message : 'Có lỗi không xác định khi gọi Gemini.';
        setMessages((m) => [...m, { id: newId(), role: 'error', text: msg, at: Date.now() }]);
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setBusy(false);
        }
      }
    },
    [device, ai],
  );

  const send = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || busy) return;
      const userMsg: ChatMessage = { id: newId(), role: 'user', text, at: Date.now() };
      // Gửi lại sau lỗi: bỏ bong bóng lỗi cũ để hội thoại gửi lên Gemini được sạch
      const base = messages.filter((m) => m.role !== 'error');
      const next = [...base, userMsg];
      setMessages([...messages.filter((m) => m.role !== 'error'), userMsg]);
      setInput('');
      void ask(next);
    },
    [busy, messages, ask],
  );

  const retry = useCallback(() => {
    if (busy) return;
    const base = messages.filter((m) => m.role !== 'error');
    if (!base.length || base[base.length - 1].role !== 'user') return;
    setMessages(base);
    void ask(base);
  }, [busy, messages, ask]);

  const clear = useCallback(() => {
    Alert.alert('Xoá hội thoại', 'Xoá toàn bộ tin nhắn trên máy này?', [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Xoá',
        style: 'destructive',
        onPress: () => {
          abortRef.current?.abort();
          abortRef.current = null;
          setBusy(false);
          setMessages([]);
          AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
        },
      },
    ]);
  }, []);

  const canSend = input.trim().length > 0 && !busy && keyOk;
  const columnWidth = Math.min(l.columnWidth, 560);

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding" keyboardVerticalOffset={0}>
      <View style={[styles.column, { width: columnWidth, paddingTop: l.insets.top + 8 }]}>
        <ScreenHeader
          title="Trợ lý CoolBox"
          onBack={pop}
          right={
            messages.length ? (
              <PressableScale onPress={clear} style={styles.round} accessibilityLabel="Xoá hội thoại" hitSlop={8}>
                <Trash2 size={18} color={colors.secondary} strokeWidth={2} />
              </PressableScale>
            ) : null
          }
        />
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.list}
        contentContainerStyle={{ alignItems: 'center', paddingBottom: 12 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
        onContentSizeChange={scrollToEnd}
      >
        <View style={{ width: columnWidth, paddingHorizontal: 20 }}>
          {!keyOk ? (
            <Notice text="Chưa cấu hình API key Gemini. Thêm EXPO_PUBLIC_GEMINI_API_KEY vào file .env rồi build lại app." />
          ) : null}
          {loaded && !messages.length ? <Intro onPick={send} disabled={!keyOk} /> : null}
          {messages.map((m) => (
            <Bubble key={m.id} msg={m} onRetry={m.role === 'error' ? retry : undefined} />
          ))}
          {busy ? <Typing /> : null}
        </View>
      </ScrollView>

      <View style={[styles.composerWrap, { paddingBottom: l.insets.bottom + 8 }]}>
        <View style={[styles.composer, { width: columnWidth - 40 }]}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder={keyOk ? 'Hỏi về tủ, nhiệt độ, cách dùng app…' : 'Chưa có API key Gemini'}
            placeholderTextColor="#9AA3B2"
            style={styles.input}
            multiline
            maxLength={2000}
            editable={keyOk}
            returnKeyType="send"
            blurOnSubmit={false}
            onSubmitEditing={() => send(input)}
            accessibilityLabel="Nhập câu hỏi"
          />
          <PressableScale
            onPress={() => send(input)}
            disabled={!canSend}
            pressedScale={0.9}
            accessibilityLabel="Gửi"
            accessibilityState={{ disabled: !canSend }}
            style={[styles.send, !canSend && styles.sendOff]}
          >
            {busy ? <ActivityIndicator color="#fff" size="small" /> : <SendHorizontal size={18} color="#fff" strokeWidth={2.2} />}
          </PressableScale>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------------------------------------- Các mảnh UI

function Intro({ onPick, disabled }: { onPick: (q: string) => void; disabled: boolean }) {
  return (
    <View style={styles.intro}>
      <View style={styles.introHead}>
        <View style={styles.avatar}>
          <Sparkles size={18} color={colors.primary} strokeWidth={2} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={type.heading}>Xin chào!</Text>
          <Text style={[type.caption, { marginTop: 2 }]}>Gemini · {GEMINI_MODEL}</Text>
        </View>
      </View>
      <Text style={[type.body, { marginTop: 12, lineHeight: 22, fontWeight: '400' }]}>
        Mình là trợ lý của CoolBox. Mình đọc được trạng thái tủ và dữ liệu AI hiện tại, nên bạn có thể hỏi về nhiệt độ, dự báo, cảnh báo, cách bảo quản đồ uống hay cách dùng app.
      </Text>
      <Text style={[type.micro, { marginTop: 16, marginBottom: 8 }]}>GỢI Ý</Text>
      <View style={{ gap: 8 }}>
        {SUGGESTIONS.map((q) => (
          <PressableScale key={q} onPress={() => onPick(q)} disabled={disabled} pressedScale={0.97} style={styles.suggestion}>
            <Text style={[type.body, { color: colors.primary }]}>{q}</Text>
          </PressableScale>
        ))}
      </View>
    </View>
  );
}

function Bubble({ msg, onRetry }: { msg: ChatMessage; onRetry?: () => void }) {
  if (msg.role === 'error') {
    return (
      <View style={[styles.rowLeft, { marginTop: 10 }]}>
        <View style={styles.errorCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <CircleAlert size={16} color={colors.danger} strokeWidth={2.2} />
            <Text style={[type.caption, { color: colors.danger, flex: 1 }]}>{msg.text}</Text>
          </View>
          {onRetry ? (
            <PressableScale onPress={onRetry} pressedScale={0.96} style={styles.retry} accessibilityLabel="Gửi lại">
              <RotateCcw size={14} color={colors.primary} strokeWidth={2.2} />
              <Text style={[type.caption, { color: colors.primary, fontWeight: '700' }]}>Gửi lại</Text>
            </PressableScale>
          ) : null}
        </View>
      </View>
    );
  }
  const mine = msg.role === 'user';
  return (
    <View style={[mine ? styles.rowRight : styles.rowLeft, { marginTop: 10 }]}>
      {!mine ? (
        <View style={[styles.avatar, { width: 28, height: 28, borderRadius: 10, marginRight: 8, marginTop: 2 }]}>
          <Sparkles size={14} color={colors.primary} strokeWidth={2} />
        </View>
      ) : null}
      <View style={{ maxWidth: '82%' }}>
        <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
          <Text selectable style={[styles.bubbleText, mine && { color: '#fff' }]}>{msg.text}</Text>
        </View>
        <Text style={[type.micro, { marginTop: 4, textAlign: mine ? 'right' : 'left', letterSpacing: 0.2, fontWeight: '500' }]}>{hhmm(msg.at)}</Text>
      </View>
    </View>
  );
}

function Typing() {
  return (
    <View style={[styles.rowLeft, { marginTop: 10 }]}>
      <View style={[styles.avatar, { width: 28, height: 28, borderRadius: 10, marginRight: 8 }]}>
        <Sparkles size={14} color={colors.primary} strokeWidth={2} />
      </View>
      <View style={[styles.bubble, styles.bubbleTheirs, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={type.caption}>Đang trả lời…</Text>
      </View>
    </View>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <View style={styles.notice}>
      <CircleAlert size={16} color={colors.warning} strokeWidth={2.2} />
      <Text style={[type.caption, { color: colors.text, flex: 1 }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  column: { alignSelf: 'center', paddingHorizontal: 20 },
  list: { flex: 1 },
  round: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.soft,
  },
  intro: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, marginTop: 4, ...shadow.soft },
  introHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  suggestion: { paddingHorizontal: 14, paddingVertical: 11, borderRadius: radius.md, backgroundColor: colors.primarySoft },
  rowLeft: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'flex-start' },
  rowRight: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'flex-end' },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20 },
  bubbleMine: { backgroundColor: colors.primary, borderBottomRightRadius: 6 },
  bubbleTheirs: { backgroundColor: colors.surface, borderBottomLeftRadius: 6, ...shadow.soft },
  bubbleText: { ...type.body, fontWeight: '400', lineHeight: 21 },
  errorCard: { backgroundColor: '#FFF0EF', borderRadius: radius.md, padding: 12, maxWidth: '88%', gap: 10, borderWidth: 1, borderColor: '#FFD2CF' },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 4, paddingHorizontal: 2 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFF4E5',
    borderRadius: radius.md,
    padding: 12,
    marginTop: 4,
    borderWidth: 1,
    borderColor: '#FFE1B8',
  },
  composerWrap: { alignItems: 'center', paddingTop: 8, backgroundColor: colors.background },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: colors.surface,
    borderRadius: 26,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow.soft,
  },
  input: { ...type.body, fontWeight: '400', flex: 1, maxHeight: 120, paddingVertical: Platform.OS === 'ios' ? 10 : 8, paddingRight: 8 },
  send: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  sendOff: { backgroundColor: '#B9D4FF' },
});
