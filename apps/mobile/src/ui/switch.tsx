import { useEffect, useRef } from 'react';
import { Animated, Easing, Platform } from 'react-native';
import { animatedViewStyle, Pressable } from './pressable';
import { useTheme } from './theme-provider';

export interface SwitchProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  accessibilityLabel: string;
  disabled?: boolean;
}

const TRACK_WIDTH = 36;
const TRACK_HEIGHT = 20;
const THUMB_SIZE = 12;
const INSET = 3;

export function Switch({ value, onValueChange, accessibilityLabel, disabled = false }: SwitchProps) {
  const { c, border } = useTheme();
  const pos = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(pos, {
      toValue: value ? 1 : 0,
      duration: 120,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [value, pos]);

  const travel = TRACK_WIDTH - THUMB_SIZE - INSET * 2 - border.hairline * 2;

  return (
    <Pressable
      onPress={disabled ? undefined : () => onValueChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value }}
      hitSlop={8}
      style={{
        width: TRACK_WIDTH,
        height: TRACK_HEIGHT,
        borderWidth: border.hairline,
        borderColor: value ? c.ink : c.lineStrong,
        backgroundColor: value ? c.ink : 'transparent',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Animated.View
        style={[
          {
            position: 'absolute',
            left: INSET,
            top: INSET,
            width: THUMB_SIZE,
            height: THUMB_SIZE,
            backgroundColor: value ? c.onInk : c.ink2,
          },
          animatedViewStyle({
            transform: [{ translateX: pos.interpolate({ inputRange: [0, 1], outputRange: [0, travel] }) }],
          }),
        ]}
      />
    </Pressable>
  );
}
