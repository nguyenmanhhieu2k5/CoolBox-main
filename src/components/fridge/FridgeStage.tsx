import React, { memo } from 'react';
import { View } from 'react-native';
import Animated, { SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { PressableScale } from '../ui/PressableScale';
import { CoolBoxFridge, CoolBoxFridgeProps } from './CoolBoxFridge';
import { HINGE_X, SWING_PAD, VB_H, VB_W, doorSwing } from './geometry';

/**
 * Largest fridge width whose swinging door still fits an area of `areaW` x `areaH` (px):
 * the door needs SWING_PAD above/below the cabinet and pokes out to the right when wide open.
 * Not clamped to a fixed size: the area decides, so every phone aspect ratio gets its own fit.
 */
export function fitFridgeWidth(areaW: number, areaH: number, min = 120, max = 420) {
  const sW = Math.max(0, areaW - 4) / (VB_W + 2 * SWING_PAD.right);
  const sH = Math.max(0, areaH - 4) / (VB_H + 2 * SWING_PAD.y);
  return Math.min(max, Math.max(min, Math.min(sW, sH) * VB_W));
}

interface Props extends Omit<CoolBoxFridgeProps, 'width' | 'door' | 'style'> {
  /** measured free area for the fridge, in px */
  areaW: number;
  areaH: number;
  door: SharedValue<number>;
  open: boolean;
  onToggle: () => void;
}

/**
 * The fridge plus everything its door can sweep through, as one touch target.
 *
 * The door swings outside the cabinet's own box, and Android only delivers touches inside a
 * view's bounds, so the pressable is made as large as the swing. The cabinet slides left by half
 * the door's overhang while it opens so the composition stays centred on the screen.
 */
export const FridgeStage = memo(function FridgeStage({ areaW, areaH, door, open, onToggle, ...fridge }: Props) {
  const fw = fitFridgeWidth(areaW, areaH);
  const s = fw / VB_W;
  const fh = VB_H * s;
  const padY = SWING_PAD.y * s;
  const poke = SWING_PAD.right * s;
  const boxW = fw + poke * 2;
  const boxH = fh + padY * 2;

  const shift = useAnimatedStyle(() => {
    const sw = doorSwing(Math.max(0, door.value));
    const over = Math.max(0, HINGE_X + sw.edge - VB_W) * s;
    return { transform: [{ translateX: -over / 2 }] };
  });

  return (
    <PressableScale
      onPress={onToggle}
      pressedScale={0.99}
      accessibilityRole="button"
      accessibilityLabel={open ? 'Cửa tủ đang mở. Chạm để đóng' : 'Cửa tủ đang đóng. Chạm để mở'}
      accessibilityState={{ expanded: open }}
      style={{ width: boxW, height: boxH }}
    >
      <Animated.View style={[{ position: 'absolute', left: poke, top: padY, width: fw, height: fh }, shift]}>
        <CoolBoxFridge width={fw} door={door} {...fridge} />
      </Animated.View>
    </PressableScale>
  );
});
