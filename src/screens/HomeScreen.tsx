import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Bell, CircleCheck, MessageCircle, Thermometer, Wifi, WifiOff } from 'lucide-react-native';
import { colors, radius, shadow, type } from '../theme';
import { Motion, easeOutBack, easeOutCubic } from '../motion';
import { useFridgeDoor } from '../motion/doorSequence';
import { CoolingPhase, useApplianceMood, useCoolingPhase } from '../motion/useApplianceMood';
import { sharedRects } from '../motion/sharedRects';
import { useLayout } from '../hooks/useLayout';
import { useNav } from '../navigation/NavContext';
import { actions, useCoolBox } from '../state/useCoolBox';
import { FridgeStage } from '../components/fridge/FridgeStage';
import { PressableScale } from '../components/ui/PressableScale';
import { Reveal } from '../components/ui/Reveal';
import { RollingNumber } from '../components/ui/RollingNumber';
import { PulsingSnow, SpinningFan } from '../components/ui/Motion';
import { Slider } from '../components/ui/Slider';
import { Page } from './Page';
import { HomeAiSummary } from './ai/HomeAiSummary';
import { CoolingMonitorCard } from './ai/CoolingMonitorCard';
import { useCoolingAlerts } from '../services/coolingAlerts';
import { SWING_PAD, VB_H, VB_W } from '../components/fridge/geometry';

/** BottomNavigation: bar height 66 + 6 gap above the inset + breathing room */
const TAB_BAR_FOOTPRINT = 66 + 6 + 10;

const PHASES: Record<CoolingPhase, { label: string; color: string; bg: string; idx: number }> = {
  cooling: { label: 'Đang làm lạnh', color: colors.primary, bg: '#E3EFFF', idx: 0 },
  approaching: { label: 'Sắp đạt mục tiêu', color: '#2B8CE8', bg: '#E6F3FF', idx: 1 },
  reached: { label: 'Đã đạt nhiệt độ mục tiêu', color: '#1E9E4A', bg: '#E7F7EC', idx: 2 },
  off: { label: 'Làm lạnh đã tắt', color: colors.secondary, bg: '#EEF1F5', idx: 3 },
};
const BG = [PHASES.cooling.bg, PHASES.approaching.bg, PHASES.reached.bg, PHASES.off.bg];
const FG = [PHASES.cooling.color, PHASES.approaching.color, PHASES.reached.color, PHASES.off.color];

const fmtTarget = (t: number) => (t % 1 ? t.toFixed(1) : String(t));

export function HomeScreen() {
  const l = useLayout();
  const { intro, push } = useNav();
  const target = useCoolBox((s) => s.targetTemperature);
  const temp = useCoolBox((s) => s.currentTemperature);
  const monitor = useCoolingAlerts();
  const unread = useCoolBox((s) => s.notifications.filter((n) => !n.read).length)
    + monitor.events.filter(e => e.at > monitor.readThrough).length;
  const mood = useApplianceMood();

  const door = useSharedValue(0);
  const activation = useSharedValue(1);
  // Home swings the door wide (inner liner visible); Splash keeps its 90° choreography.
  const doorState = useFridgeDoor(door, { openDeg: Motion.physics.doorWideDeg, overshootDeg: Motion.physics.doorWideOvershootDeg });

  const heroRef = useRef<React.ComponentRef<typeof View>>(null);
  const measureHero = () =>
    heroRef.current?.measureInWindow((x, y, w, h) => {
      if (w > 0) sharedRects.setHero({ x, y, w, h });
    });
  const openTemperature = () => {
    heroRef.current?.measureInWindow((x, y, w, h) => {
      if (w > 0) sharedRects.setHero({ x, y, w, h });
      push('temperature', w > 0 ? { x: x + w / 2, y: y + h / 2 } : undefined);
    });
  };

  // The fridge stabilises out of the push-in: arrives large (near the lens), settles with a hair of overshoot.
  const fridgeStyle = useAnimatedStyle(() => {
    const t = interpolate(intro.value, [0.18, 0.66], [0, 1], 'clamp');
    const p = easeOutBack(t, 0.9);
    return { opacity: Math.min(1, t * 2), transform: [{ scale: 1.2 - p * 0.2 }, { translateY: (1 - p) * 14 }] };
  });

  // Bell rings a little when something new arrives
  const ring = useSharedValue(0);
  const lastUnread = useRef(unread);
  useEffect(() => {
    if (unread > lastUnread.current) {
      ring.value = withSequence(
        withTiming(14, { duration: 70 }),
        withTiming(-11, { duration: 110 }),
        withTiming(7, { duration: 100 }),
        withTiming(-3, { duration: 90 }),
        withSpring(0, Motion.spring.settle),
      );
    }
    lastUnread.current = unread;
  }, [unread]);
  const bellStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${ring.value}deg` }] }));

  const wifi = useCoolBox((s) => s.wifiConnected);
  const dense = l.height < 700;
  // Thu gọn chip Wi-Fi và các nút trên điện thoại hẹp.
  const tight = l.width < 400;
  const btn = tight ? 40 : 44;
  const headerBtn = { width: btn, height: btn, borderRadius: btn / 2, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', ...shadow.soft } as const;

  const header = (
    <Reveal progress={intro} from={0.2} to={0.48} rise={8} depth={0.98}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexShrink: 1 }}>
          <Text style={[type.title, dense && { fontSize: 24 }]} numberOfLines={1}>CoolBox</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: mood.online ? colors.success : colors.warning, marginRight: 7 }} />
            <Text style={type.caption}>{mood.online ? 'Đang hoạt động' : 'Đang kết nối lại…'}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: tight ? 8 : 10, flexShrink: 0 }}>
          {l.wide ? null : <WifiChip connected={wifi} compact={l.width < 460} size={btn} />}
          <PressableScale
            onPress={() => push('chat')}
            accessibilityLabel="Trợ lý CoolBox"
            style={headerBtn}
          >
            <MessageCircle size={20} color={colors.primary} strokeWidth={2} />
          </PressableScale>
          <PressableScale
            onPress={() => push('notifications')}
            accessibilityLabel="Thông báo"
            style={headerBtn}
          >
            <Animated.View style={bellStyle}>
              <Bell size={20} color={colors.text} strokeWidth={2} />
            </Animated.View>
            {unread > 0 ? (
              <View style={{ position: 'absolute', top: 10, right: 11, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.danger, borderWidth: 1.5, borderColor: '#fff' }} />
            ) : null}
          </PressableScale>
        </View>
      </View>
    </Reveal>
  );

  const heroNumber = (size: number) => (
    <Reveal progress={intro} from={0.0} to={0.36} rise={6} depth={1.12} settle>
      <PressableScale onPress={openTemperature} pressedScale={0.985} accessibilityLabel={`Nhiệt độ hiện tại ${temp.toFixed(1)} độ C. Chạm để đặt nhiệt độ`}>
        <RollingNumber
          value={temp}
          textStyle={{ ...type.hero, fontSize: size, letterSpacing: -size / 25 }}
          suffix={<Text style={[type.hero, { fontSize: Math.round(size * 0.4), letterSpacing: -0.5, marginTop: Math.round(size * 0.16), marginLeft: 2, color: colors.primary, fontWeight: '300' }]}>°C</Text>}
        />
      </PressableScale>
    </Reveal>
  );

  const fridgeProps = {
    activation,
    cold: mood.cold,
    calm: mood.calm,
    pulse: mood.pulse,
    online: mood.online,
    label: `${Math.round(target)}°`,
    cooling: mood.phase !== 'off',
  };

  if (l.wide) {
    const fw = l.homeFridgeWidth;
    const s = fw / VB_W;
    return (
      <Page wide>
        {header}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 56, marginTop: 8 }}>
          <View style={{ flex: 1, alignItems: 'center', paddingVertical: 24 }}>
            <Animated.View style={fridgeStyle}>
              <FridgeStage
                areaW={(VB_W + 2 * SWING_PAD.right) * s + 4}
                areaH={(VB_H + 2 * SWING_PAD.y) * s + 4}
                door={door}
                open={doorState.open}
                onToggle={doorState.toggle}
                {...fridgeProps}
              />
            </Animated.View>
          </View>
          <View style={{ flex: 1 }}>
            <View ref={heroRef} onLayout={measureHero} collapsable={false} style={{ alignItems: 'flex-start', marginTop: 28 }}>
              {heroNumber(type.hero.fontSize as number)}
              <Reveal progress={intro} from={0.1} to={0.4} rise={6} depth={1.04}>
                <TargetLine target={target} onPress={openTemperature} />
              </Reveal>
            </View>
            <Reveal progress={intro} from={0.46} to={0.7} rise={8} depth={0.96} settle style={{ alignItems: 'flex-start', marginTop: 12 }}>
              <StatusPill />
            </Reveal>
            <HomeAiSummary />
            <CoolingMonitorCard />
            <Controls l={l} intro={intro} phase={mood.phase} openTemperature={openTemperature} />
          </View>
        </View>
      </Page>
    );
  }

  return (
    <PhoneFrame l={l}>
      {header}

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: dense ? 4 : 10 }}>
        <View ref={heroRef} onLayout={measureHero} collapsable={false}>
          {heroNumber(dense ? 52 : 60)}
        </View>
        <Reveal progress={intro} from={0.1} to={0.4} rise={6} depth={1.04} style={{ alignItems: 'flex-end', gap: 8 }}>
          <TargetLine target={target} onPress={openTemperature} />
          <PowerMini phase={mood.phase} />
        </Reveal>
      </View>

      <Reveal progress={intro} from={0.46} to={0.7} rise={8} depth={0.96} settle style={{ alignItems: 'flex-start', marginTop: dense ? 4 : 8 }}>
        <StatusPill />
      </Reveal>
      <HomeAiSummary />
      <CoolingMonitorCard />

      <StageArea style={fridgeStyle}>
        {(w, h) => (
          <FridgeStage areaW={w} areaH={h} door={door} open={doorState.open} onToggle={doorState.toggle} {...fridgeProps} />
        )}
      </StageArea>

      <Dock l={l} intro={intro} phase={mood.phase} openTemperature={openTemperature} dense={dense} />
    </PhoneFrame>
  );
}

/** Allow scrolling when the forecast and controls exceed the available height. */
function PhoneFrame({ l, children }: { l: ReturnType<typeof useLayout>; children: React.ReactNode }) {
  return (
    <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}
      contentContainerStyle={{ flexGrow: 1, alignItems: 'center', paddingTop: l.insets.top + 4, paddingBottom: l.insets.bottom + TAB_BAR_FOOTPRINT }}>
      <View style={{ flexGrow: 1, width: Math.min(l.columnWidth, 560), paddingHorizontal: 16 }}>{children}</View>
    </ScrollView>
  );
}

/** Takes every pixel the other blocks leave, measures it, and hands the size to its child. */
function StageArea({ style, children }: { style: React.ComponentProps<typeof Animated.View>['style']; children: (w: number, h: number) => React.ReactNode }) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  return (
    <View
      style={{ flexGrow: 1, flexBasis: 0, alignItems: 'center', justifyContent: 'center', minHeight: (VB_H + 2 * SWING_PAD.y) * 120 / VB_W + 4 }}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setSize((p) => (Math.abs(p.w - width) < 1 && Math.abs(p.h - height) < 1 ? p : { w: width, h: height }));
      }}
    >
      {size.w > 0 && size.h > 0 ? <Animated.View style={style}>{children(size.w, size.h)}</Animated.View> : null}
    </View>
  );
}

/** "Mục tiêu 10°C" — gives a small tactile pop whenever the target changes. */
function TargetLine({ target, onPress }: { target: number; onPress: () => void }) {
  const pop = useSharedValue(1);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    pop.value = withSequence(withTiming(1.1, { duration: 90 }), withSpring(1, Motion.spring.press));
  }, [target]);
  const s = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  return (
    <PressableScale onPress={onPress} pressedScale={0.97} accessibilityLabel="Đặt nhiệt độ mục tiêu">
      <Animated.Text style={[type.body, { color: colors.secondary, marginTop: 2 }, s]}>
        Mục tiêu <Text style={{ color: colors.text, fontWeight: '700' }}>{fmtTarget(target)}°C</Text>
      </Animated.Text>
    </PressableScale>
  );
}

/** COOLING → APPROACHING → REACHED (or OFF): colours blend, the pill pops on each change. */
function StatusPill() {
  const phase = useCoolingPhase();
  const p = PHASES[phase];
  const idx = useSharedValue(p.idx);
  const pop = useSharedValue(1);
  const check = useSharedValue(phase === 'reached' ? 1 : 0);
  const first = useRef(true);
  useEffect(() => {
    idx.value = withTiming(p.idx, { duration: Motion.duration.product, easing: Motion.easing.ui });
    check.value = withTiming(phase === 'reached' ? 1 : 0, { duration: Motion.duration.ui });
    if (first.current) {
      first.current = false;
      return;
    }
    pop.value = withSequence(withTiming(1.06, { duration: 110 }), withSpring(1, Motion.spring.settle));
  }, [phase]);

  const pill = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(idx.value, [0, 1, 2, 3], BG),
    transform: [{ scale: pop.value }],
  }));
  const label = useAnimatedStyle(() => ({ color: interpolateColor(idx.value, [0, 1, 2, 3], FG) }));
  const icon = useAnimatedStyle(() => ({ opacity: 1 - check.value, transform: [{ scale: 1 - check.value * 0.5 }] }));
  const tick = useAnimatedStyle(() => ({ opacity: check.value, transform: [{ scale: 0.4 + check.value * 0.6 }] }));

  return (
    <Animated.View style={[{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, gap: 8 }, pill]}>
      <View style={{ width: 16, height: 16 }}>
        <Animated.View style={[{ position: 'absolute' }, icon]}>
          <PulsingSnow on={phase === 'cooling' || phase === 'approaching'} calm={phase === 'approaching'} size={16} color={p.color} />
        </Animated.View>
        <Animated.View style={[{ position: 'absolute' }, tick]}>
          <CircleCheck size={16} color={PHASES.reached.color} strokeWidth={2.4} />
        </Animated.View>
      </View>
      <Animated.Text style={[{ ...type.body, fontSize: 14, fontWeight: '600' }, label]}>{p.label}</Animated.Text>
    </Animated.View>
  );
}

function Controls({ l, intro, phase, openTemperature }: {
  l: ReturnType<typeof useLayout>;
  intro: { value: number };
  phase: CoolingPhase;
  openTemperature: () => void;
}) {
  const target = useCoolBox((s) => s.targetTemperature);
  const temp = useCoolBox((s) => s.currentTemperature);
  const peltier = useCoolBox((s) => s.peltierOn);
  const fanOn = useCoolBox((s) => s.fanOn);
  const fanSpeed = useCoolBox((s) => s.fanSpeed);
  const power = useCoolBox((s) => s.coolingPower);
  const wifi = useCoolBox((s) => s.wifiConnected);

  return (
    <View style={{ marginTop: l.wide ? 28 : 18 }}>
      {/* the controls land last (before the tab bar) */}
      <Reveal progress={intro} from={0.68} to={0.94} rise={14} depth={0.94} settle>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Tile label="Nhiệt độ" value={`${fmtTarget(target)}°C`} active onPress={openTemperature}
            icon={<Thermometer size={22} color={colors.primary} strokeWidth={2} />} />
          <Tile label="Peltier" value={peltier ? 'Bật' : 'Tắt'} active={peltier} onPress={() => actions.setPeltier(!peltier)}
            icon={<PulsingSnow on={peltier} calm={phase === 'reached'} size={22} color={peltier ? colors.primary : '#9AA3B2'} />} />
          <Tile label="Quạt" value={fanOn ? `${fanSpeed}%` : 'Tắt'} active={fanOn} onPress={() => actions.setFan(!fanOn)}
            icon={<SpinningFan on={fanOn} speed={fanSpeed} size={22} color={fanOn ? colors.primary : '#9AA3B2'} />} />
        </View>
      </Reveal>

      {/* power / fan status arrives before the controls themselves */}
      <Reveal progress={intro} from={0.56} to={0.8} rise={10} depth={0.97}>
        <View style={{ marginTop: 18, paddingHorizontal: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={type.caption}>Mức làm lạnh</Text>
            <Text style={[type.caption, { color: colors.text, fontVariant: ['tabular-nums'] }]}>{Math.round(power)}%</Text>
          </View>
          <Slider value={power} onChange={actions.setPeltierPower} />
        </View>
        <View style={{ marginTop: 18, paddingHorizontal: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={type.caption}>Tốc độ quạt</Text>
            <Text style={[type.caption, { color: colors.text, fontVariant: ['tabular-nums'] }]}>{fanOn ? fanSpeed : 0}%</Text>
          </View>
          <Slider value={fanOn ? fanSpeed : 0} onChange={actions.setFanSpeed} />
        </View>
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
          <View style={[card, { flex: 1 }]}>
            <Text style={type.caption}>Công suất</Text>
            <Text style={{ ...type.heading, fontSize: 22, marginTop: 4, fontVariant: ['tabular-nums'] }}>{Math.round(power)}%</Text>
            <PowerBar value={power} calm={phase === 'reached'} />
          </View>
          <View style={[card, { flex: 1 }]}>
            <Text style={type.caption}>Wi-Fi</Text>
            <WifiState connected={wifi} />
            <Text style={[type.caption, { marginTop: 8, fontSize: 12 }]}>Nhiệt độ {temp.toFixed(1)}°C</Text>
          </View>
        </View>
      </Reveal>
    </View>
  );
}

const card = { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, ...shadow.soft } as const;

/** Wi-Fi state change is a real event: the icon pops in, and a lost link breathes amber. */
function WifiState({ connected, variant = 'row', compact = false, size = 44 }: { connected: boolean; variant?: 'row' | 'chip'; compact?: boolean; size?: number }) {
  const pop = useSharedValue(1);
  const beat = useSharedValue(0);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current) pop.value = withSequence(withTiming(0.6, { duration: 90 }), withSpring(1, { damping: 9, stiffness: 260 }));
    first.current = false;
    cancelAnimation(beat);
    if (connected) beat.value = withTiming(0, { duration: 250 });
    else beat.value = withRepeat(withTiming(1, { duration: 900, easing: Motion.easing.breathe }), -1, true);
  }, [connected]);
  const icon = useAnimatedStyle(() => ({
    opacity: connected ? 1 : 0.45 + beat.value * 0.55,
    transform: [{ scale: pop.value }],
  }));
  const glyph = (
    <Animated.View style={icon}>
      {connected ? <Wifi size={20} color={colors.primary} strokeWidth={2.2} /> : <WifiOff size={20} color={colors.warning} strokeWidth={2.2} />}
    </Animated.View>
  );
  if (variant === 'chip') {
    return (
      <View
        accessible
        accessibilityLabel={connected ? 'Wi-Fi đã kết nối' : 'Wi-Fi mất kết nối'}
        style={{ height: size, minWidth: size, borderRadius: size / 2, paddingHorizontal: connected || compact ? 0 : 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: colors.surface, ...shadow.soft }}
      >
        {glyph}
        {connected || compact ? null : <Text style={[type.caption, { color: colors.warning, fontWeight: '700' }]}>Mất kết nối</Text>}
      </View>
    );
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
      {glyph}
      <Text style={type.body}>{connected ? 'Đã kết nối' : 'Mất kết nối'}</Text>
    </View>
  );
}

const WifiChip = ({ connected, compact, size }: { connected: boolean; compact?: boolean; size?: number }) => (
  <WifiState connected={connected} variant="chip" compact={compact} size={size} />
);

/** Cooling power as a compact label + bar, for the phone readout row. */
function PowerMini({ phase }: { phase: CoolingPhase }) {
  const power = useCoolBox((s) => s.coolingPower);
  return (
    <View style={{ width: 128 }} accessible accessibilityLabel={`Mức làm lạnh ${Math.round(power)} phần trăm`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Text style={[type.caption, { fontSize: 12 }]}>Mức làm lạnh</Text>
        <Text style={[type.caption, { fontSize: 12, color: colors.text, fontWeight: '700', fontVariant: ['tabular-nums'] }]}>{Math.round(power)}%</Text>
      </View>
      <PowerBar value={power} calm={phase === 'reached'} mt={6} />
    </View>
  );
}

/** Phone controls: three tiles and a one-line fan slider — everything one thumb away, above the tab bar. */
function Dock({ l, intro, phase, openTemperature, dense }: {
  l: ReturnType<typeof useLayout>;
  intro: { value: number };
  phase: CoolingPhase;
  openTemperature: () => void;
  dense: boolean;
}) {
  const target = useCoolBox((s) => s.targetTemperature);
  const peltier = useCoolBox((s) => s.peltierOn);
  const fanOn = useCoolBox((s) => s.fanOn);
  const fanSpeed = useCoolBox((s) => s.fanSpeed);
  const power = useCoolBox((s) => s.coolingPower);
  return (
    <Reveal progress={intro} from={0.68} to={0.94} rise={14} depth={0.94} settle style={{ paddingTop: dense ? 4 : 8 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Tile compact={dense} bare={l.width < 350} label="Nhiệt độ" value={`${fmtTarget(target)}°C`} active onPress={openTemperature}
          icon={<Thermometer size={22} color={colors.primary} strokeWidth={2} />} />
        <Tile compact={dense} bare={l.width < 350} label="Peltier" value={peltier ? 'Bật' : 'Tắt'} active={peltier} onPress={() => actions.setPeltier(!peltier)}
          icon={<PulsingSnow on={peltier} calm={phase === 'reached'} size={22} color={peltier ? colors.primary : '#9AA3B2'} />} />
        <Tile compact={dense} bare={l.width < 350} label="Quạt" value={fanOn ? `${fanSpeed}%` : 'Tắt'} active={fanOn} onPress={() => actions.setFan(!fanOn)}
          icon={<SpinningFan on={fanOn} speed={fanSpeed} size={22} color={fanOn ? colors.primary : '#9AA3B2'} />} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: dense ? 6 : 10, paddingHorizontal: 4 }}>
        <Text style={[type.caption, { width: 90 }]}>Mức làm lạnh</Text>
        <View style={{ flex: 1 }}>
          <Slider value={power} onChange={actions.setPeltierPower} />
        </View>
        <Text style={[type.caption, { width: 36, textAlign: 'right', color: colors.text, fontVariant: ['tabular-nums'] }]}>{Math.round(power)}%</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: dense ? 6 : 10, paddingHorizontal: 4 }}>
        <Text style={[type.caption, { width: 90 }]}>Tốc độ quạt</Text>
        <View style={{ flex: 1 }}>
          <Slider value={fanOn ? fanSpeed : 0} onChange={actions.setFanSpeed} />
        </View>
        <Text style={[type.caption, { width: 36, textAlign: 'right', color: colors.text, fontVariant: ['tabular-nums'] }]}>{fanOn ? fanSpeed : 0}%</Text>
      </View>
    </Reveal>
  );
}

function PowerBar({ value, calm, mt = 12 }: { value: number; calm: boolean; mt?: number }) {
  const p = useSharedValue(value / 100);
  const c = useSharedValue(calm ? 1 : 0);
  useEffect(() => {
    p.value = withSpring(value / 100, Motion.spring.gauge);
  }, [value]);
  useEffect(() => {
    c.value = withTiming(calm ? 1 : 0, { duration: Motion.light.moodMs });
  }, [calm]);
  const s = useAnimatedStyle(() => ({
    width: `${p.value * 100}%`,
    backgroundColor: interpolateColor(c.value, [0, 1], [colors.primary, '#5FB4F5']),
  }));
  return (
    <View style={{ height: 5, borderRadius: 3, backgroundColor: '#E8EDF4', marginTop: mt, overflow: 'hidden' }}>
      <Animated.View style={[{ height: 5, borderRadius: 3 }, s]} />
    </View>
  );
}

function Tile({ label, value, icon, active, onPress, compact = false, bare = false }: {
  label: string;
  value: string;
  icon: React.ReactNode;
  active: boolean;
  onPress: () => void;
  /** short screens: icon beside the text, ~56px tall */
  compact?: boolean;
  /** very narrow screens: no icon, text only, so labels never truncate */
  bare?: boolean;
}) {
  const a = useSharedValue(active ? 1 : 0);
  const lift = useSharedValue(0);
  const first = useRef(true);
  useEffect(() => {
    a.value = withTiming(active ? 1 : 0, { duration: Motion.duration.ui });
    if (!first.current) lift.value = withSequence(withTiming(1, { duration: 120 }), withSpring(0, Motion.spring.settle));
    first.current = false;
  }, [active]);
  const glow = useAnimatedStyle(() => ({ opacity: a.value }));
  const body = useAnimatedStyle(() => ({ transform: [{ translateY: -2 * lift.value }] }));
  return (
    <PressableScale onPress={onPress} style={{ flex: 1 }} accessibilityLabel={`${label} ${value}`}>
      <Animated.View style={[{ backgroundColor: colors.surface, borderRadius: compact ? radius.md : radius.lg, paddingVertical: compact ? 8 : 12, paddingHorizontal: compact ? 10 : 0, alignItems: 'center', flexDirection: compact ? 'row' : 'column', gap: compact ? 6 : 0, overflow: 'hidden', ...shadow.soft }, body]}>
        <Animated.View
          pointerEvents="none"
          style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: colors.primarySoft, opacity: 0.55 }, glow]}
        />
        {bare ? null : <View style={{ width: compact ? 30 : 36, height: compact ? 30 : 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}>{icon}</View>}
        <View style={{ alignItems: compact && !bare ? 'flex-start' : 'center', flexShrink: 1 }}>
          <Text style={[type.caption, { marginTop: compact ? 0 : 4, fontSize: 12 }]} numberOfLines={1}>{label}</Text>
          <Text style={{ ...type.body, fontWeight: '700', marginTop: 1, fontVariant: ['tabular-nums'] }} numberOfLines={1}>{value}</Text>
        </View>
      </Animated.View>
    </PressableScale>
  );
}
