import { type ReactNode, useRef } from 'react';
import {
  type AccessibilityRole,
  type AccessibilityState,
  Animated,
  Easing,
  Platform,
  Pressable as RNPressable,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { motion } from './theme';

const AnimatedPressable = Animated.createAnimatedComponent(RNPressable);

export function animatedViewStyle(style: Record<string, unknown>): ViewStyle {
  return style as unknown as ViewStyle;
}

const webLift = Platform.OS === 'web';
const webCursor: ViewStyle | undefined = webLift ? { cursor: 'pointer' } : undefined;

export interface PressableProps {
  children?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityRole?: AccessibilityRole;
  accessibilityLabel?: string;
  accessibilityState?: AccessibilityState;
  hitSlop?: number;
  testID?: string;
}

export function Pressable({
  children,
  onPress,
  onLongPress,
  disabled = false,
  style,
  accessibilityRole = 'button',
  accessibilityLabel,
  accessibilityState,
  hitSlop = 6,
  testID,
}: PressableProps) {
  const press = useRef(new Animated.Value(0)).current;
  const lift = useRef(new Animated.Value(0)).current;

  function slide(value: Animated.Value, to: number): void {
    Animated.timing(value, {
      toValue: to,
      duration: 130,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }

  return (
    <AnimatedPressable
      testID={testID}
      disabled={disabled}
      hitSlop={hitSlop}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={() => slide(press, 1)}
      onPressOut={() => slide(press, 0)}
      onHoverIn={webLift ? () => slide(lift, 1) : undefined}
      onHoverOut={webLift ? () => slide(lift, 0) : undefined}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={disabled ? { ...accessibilityState, disabled: true } : accessibilityState}
      style={[
        disabled ? undefined : webCursor,
        style,
        animatedViewStyle({
          opacity: press.interpolate({ inputRange: [0, 1], outputRange: [1, motion.pressOpacity] }),
          transform: [
            { scale: press.interpolate({ inputRange: [0, 1], outputRange: [1, motion.pressScale] }) },
            { translateY: lift.interpolate({ inputRange: [0, 1], outputRange: [0, webLift ? -2 : 0] }) },
          ],
        }),
      ]}
    >
      {children}
    </AnimatedPressable>
  );
}
