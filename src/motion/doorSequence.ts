import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SharedValue,
  cancelAnimation,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Motion } from './index';

interface DoorOptions {
  /** angle the door rests at when open (default: Motion.physics.doorOpenDeg) */
  openDeg?: number;
  /** small overshoot before it settles (default: Motion.physics.doorOvershootDeg) */
  overshootDeg?: number;
}

/**
 * Physical door choreography (degrees). The door has mass:
 *
 *   lock release   a tiny reverse tick as the latch lets go (-0.7°), then a hair of play
 *   0 → 14°        unstick: quick initial movement as the gasket releases
 *   14 → open      heavy swing: slow build, long glide, soft deceleration at the end
 *   open + a bit   the door overshoots a little and settles back
 *
 * When the door is caught mid-swing (a second tap) the latch/unstick part is skipped and the
 * motion continues from the CURRENT angle, with a duration proportional to the distance left,
 * so a reversal is always continuous: it can never jump to another angle.
 */
export function openDoor(door: SharedValue<number>, delay = 0, onSettled?: () => void, opts: DoorOptions = {}) {
  const open = opts.openDeg ?? Motion.physics.doorOpenDeg;
  const over = opts.overshootDeg ?? Motion.physics.doorOvershootDeg;
  const from = door.value;
  const settle = (done?: boolean) => {
    'worklet';
    if (done && onSettled) onSettled();
  };
  cancelAnimation(door);

  if (from < 2) {
    door.value = withDelay(
      delay,
      withSequence(
        withTiming(-0.7, { duration: 70, easing: Motion.easing.unstick }),
        withTiming(0.4, { duration: 90, easing: Motion.easing.breathe }),
        withTiming(14, { duration: 190, easing: Motion.easing.unstick }),
        withTiming(over, { duration: 820, easing: Motion.easing.swing }),
        withSpring(open, Motion.spring.door, settle),
      ),
    );
    return;
  }

  const left = Math.max(0, over - from) / over; // 0..1 of the swing that remains
  door.value = withSequence(
    withTiming(over, { duration: 160 + 700 * left, easing: Motion.easing.swing }),
    withSpring(open, Motion.spring.door, settle),
  );
}

export function closeDoor(door: SharedValue<number>, opts: DoorOptions = {}) {
  const open = opts.openDeg ?? Motion.physics.doorOpenDeg;
  const from = door.value;
  cancelAnimation(door);

  if (from > open - 6) {
    // fully open: a hair of pull-back, long heavy swing, slap-free landing
    door.value = withSequence(
      withTiming(open + 1.2, { duration: 90, easing: Motion.easing.breathe }),
      withTiming(10, { duration: 640 + (open - 90) * 6, easing: Motion.easing.product }),
      withTiming(-0.6, { duration: 190, easing: Motion.easing.accelerate }),
      withSpring(0, { damping: 16, stiffness: 320, mass: 0.8 }),
    );
    return;
  }

  // caught mid-swing: carry on from where it is
  const frac = Math.min(1, Math.max(0, from / open));
  door.value = withSequence(
    withTiming(from > 12 ? 8 : -0.6, { duration: 120 + 520 * frac, easing: Motion.easing.product }),
    withTiming(-0.6, { duration: from > 12 ? 160 : 90, easing: Motion.easing.accelerate }),
    withSpring(0, { damping: 16, stiffness: 320, mass: 0.8 }),
  );
}

/**
 * The single source of truth for "is the door open" on a screen.
 *
 * `open` is the *intent*: it flips immediately on tap and is what accessibility, labels and any
 * hardware logic should read. The angle follows it on the UI thread. Taps are never dropped and
 * never queued — each one re-targets the animation from the current angle — so hammering the door
 * always ends at the state of the last tap.
 */
export function useFridgeDoor(angle: SharedValue<number>, opts: DoorOptions = {}) {
  const intent = useRef(false);
  const [open, setOpen] = useState(false);
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  }, [opts.openDeg, opts.overshootDeg]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = useCallback((next: boolean) => {
    if (intent.current === next) return;
    intent.current = next;
    setOpen(next);
    if (next) openDoor(angle, 0, undefined, optsRef.current);
    else closeDoor(angle, optsRef.current);
  }, [angle]);

  const toggle = useCallback(() => set(!intent.current), [set]);
  return { open, toggle, set };
}
