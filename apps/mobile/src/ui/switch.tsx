import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import { animatedViewStyle, Pressable } from './pressable';
import { useTheme } from './theme-provider';

export interface SwitchProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  accessibilityLabel: string;
  disabled?: boolean;
}

const TRACK_WIDTH = 46;
const TRACK_HEIGHT = 28;
const THUMB_SIZE = 24;

export function Switch({ value, onValueChange, accessibilityLabel, disabled = false }: SwitchProps) {
  const { c, radius, scheme, shadow } = useTheme();
  const pos = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(pos, {
      toValue: value ? 1 : 0,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [value, pos]);

  return (
    <Pressable
      onPress={disabled ? undefined : () => onValueChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value }}
      hitSlop={4}
      style={{
        width: TRACK_WIDTH,
        height: TRACK_HEIGHT,
        borderRadius: radius.pill,
        backgroundColor: value ? c.accent : c.borderStrong,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Animated.View
        style={[
          {
            position: 'absolute',
            left: 2,
            top: (TRACK_HEIGHT - THUMB_SIZE) / 2,
            width: THUMB_SIZE,
            height: THUMB_SIZE,
            borderRadius: radius.pill,
            backgroundColor: c.onAccent,
            ...(scheme === 'light' ? shadow(1) : null),
          },
          animatedViewStyle({
            transform: [
              { translateX: pos.interpolate({ inputRange: [0, 1], outputRange: [0, TRACK_WIDTH - THUMB_SIZE - 4] }) },
            ],
          }),
        ]}
      />
    </Pressable>
  );
}
