import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Background from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as Tasks from 'expo-task-manager';
import { AppState, Platform } from 'react-native';
import { useSyncExternalStore } from 'react';
import { database } from '../config/firebase';
import recording from './pretrained.json';
import { assessBatches, type CoolingProfile, type CoolingStatus } from './coolingAssessment';

const profile: CoolingProfile | null = recording.coolingProfile;
export const coolingProfile = profile;
const task = 'coolbox-weak-cooling';
const storageKey = task + '/' + recording.recording.deviceId;
const channel = 'cooling-alerts';
const title = 'Tủ làm lạnh yếu hơn thường lệ';
export const coolingAction = 'Kiểm tra nắp tủ và xem có vừa đặt đồ ấm vào không.';
const two = (n: number) => String(n).padStart(2, '0');
/** "17:58" for today, "17:58 27/11" for an earlier day. */
export function alertTime(ms: number) {
  const d = new Date(ms), today = new Date();
  const clock = two(d.getHours()) + ':' + two(d.getMinutes());
  return d.toDateString() === today.toDateString() ? clock : clock + ' ' + two(d.getDate()) + '/' + two(d.getMonth() + 1);
}
type Event = { id: string; at: number; seenAt: number; boot: string; delivered: boolean };
interface MonitorState { current: CoolingStatus; events: Event[]; enabled: boolean; readThrough: number }
let snapshot: MonitorState = { current: { state: 'waiting' }, events: [], enabled: false, readThrough: 0 };
const listeners = new Set<() => void>();
function commit(patch: Partial<MonitorState>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach(fn => fn());
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useCoolingAlerts = () => useSyncExternalStore(subscribe, () => snapshot, () => snapshot);

async function loadEvents(): Promise<Event[]> {
  const text = await AsyncStorage.getItem(storageKey);
  return text ? JSON.parse(text) : [];
}
async function readNode(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error('Không đọc được số đo từ Firebase.');
    return await response.json();
  } finally { clearTimeout(timer); }
}
async function measure(p: CoolingProfile): Promise<CoolingStatus> {
  const base = database.app.options.databaseURL + '/devices/' + encodeURIComponent(p.deviceId);
  const state = await readNode(base + '/state.json') as { boot?: string; ts?: number; sensorOk?: boolean; tecLocked?: boolean } | null;
  const now = Date.now();
  if (!state?.ts || !state.boot || state.ts > now+30_000 || now-state.ts > 120_000) return { state: 'offline' };
  if (!state.sensorOk || state.tecLocked) return { state: 'sensor', at: state.ts };
  const key = (s: string) => encodeURIComponent(JSON.stringify(s));
  const query = 'orderBy=' + key('$key') + '&startAt=' + key(state.boot+'-') +
    '&endAt=' + key(state.boot+'-\uf8ff') + '&limitToLast=24';
  return assessBatches(p, state.boot, await readNode(base+'/telemetry.json?'+query), Date.now());
}

async function refresh() {
  if (!profile) { commit({ current: { state: 'waiting' } }); return; }
  const events = await loadEvents();
  let current: CoolingStatus;
  try { current = await measure(profile); }
  catch { commit({ current: { state: 'offline' }, events }); return; }
  // The episode can be over already: a background check sees up to 24 minutes of telemetry.
  const episode = current.episode;
  if (!episode || !current.boot) { commit({ current, events }); return; }
  let event = events[0];
  if (!event || event.boot !== current.boot || event.seenAt + 60_000 < episode.since) {
    event = { id: task+'-'+current.boot+'-'+episode.since, at: episode.since, seenAt: episode.until,
      boot: current.boot, delivered: false };
    events.unshift(event);
    events.splice(30);
  }
  event.seenAt = Math.max(event.seenAt, episode.until);
  await AsyncStorage.setItem(storageKey, JSON.stringify(events));
  commit({ current, events });
  if (!event.delivered && Platform.OS === 'android' && await AsyncStorage.getItem(storageKey+'/enabled') === '1') {
    try {
      if ((await Notifications.getPermissionsAsync()).granted) {
        await Notifications.scheduleNotificationAsync({ identifier: event.id,
          content: { title, body: 'Phát hiện lúc ' + alertTime(event.at) + '. ' + coolingAction },
          trigger: { channelId: channel } });
        event.delivered = true;
        await AsyncStorage.setItem(storageKey, JSON.stringify(events));
      }
    } catch { /* Keep the in-app alert visible and retry system delivery on the next check. */ }
  }
}
let pending: Promise<void> | null = null;
function refreshOnce() {
  if (!pending) pending = refresh().finally(() => { pending = null; });
  return pending;
}
if (Platform.OS === 'android') {
  Notifications.setNotificationHandler({ handleNotification: async () => ({
    shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
  }) });
  Tasks.defineTask(task, async () => {
    try { await refreshOnce(); return Background.BackgroundTaskResult.Success; }
    catch { return Background.BackgroundTaskResult.Failed; }
  });
}
export async function setCoolingNotifications(enabled: boolean) {
  if (Platform.OS !== 'android') return;
  if (enabled) {
    await Notifications.setNotificationChannelAsync(channel, { name: 'Cảnh báo làm lạnh', importance: AndroidImportance.HIGH });
    const perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) throw new Error('Hãy cho phép thông báo CoolBox trong cài đặt Android.');
    await Background.registerTaskAsync(task, { minimumInterval: 15 });
  } else if (await Tasks.isTaskRegisteredAsync(task)) {
    await Background.unregisterTaskAsync(task);
  }
  await AsyncStorage.setItem(storageKey+'/enabled', enabled ? '1' : '0');
  commit({ enabled });
  if (enabled) await refreshOnce();
}
export function startCoolingMonitor() {
  const poll = () => { if (AppState.currentState === 'active') void refreshOnce().catch(() => commit({ current: { state: 'offline' } })); };
  const restore = async () => {
    const [events, enabled, read] = await Promise.all([loadEvents(), AsyncStorage.getItem(storageKey+'/enabled'),
      AsyncStorage.getItem(storageKey+'/read')]);
    const granted = Platform.OS === 'android' && enabled === '1' && (await Notifications.getPermissionsAsync()).granted;
    commit({ events, enabled: granted, readThrough: Number(read) || 0 });
    poll();
  };
  void restore().catch(poll);
  const timer = setInterval(poll, 60_000);
  const sub = AppState.addEventListener('change', state => { if (state === 'active') void restore().catch(poll); });
  return () => { clearInterval(timer); sub.remove(); };
}
export function markCoolingRead() {
  const readThrough = Date.now();
  commit({ readThrough });
  void AsyncStorage.setItem(storageKey+'/read', String(readThrough)).catch(() => {});
}
export function coolingNotifications(state: MonitorState) {
  return state.events.map(e => ({ id: e.id, kind: 'warm' as const, category: 'alert' as const, title,
    detail: coolingAction, at: e.at, read: e.at <= state.readThrough }));
}
