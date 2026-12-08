import { type ReactNode, useRef, useState } from 'react';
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

const webOnly = Platform.OS === 'web';
const webCursor: ViewStyle | undefined = webOnly ? { cursor: 'pointer' } : undefined;
const webNotAllowed: ViewStyle | undefined = webOnly ? { cursor: 'not-allowed' } : undefined;

export interface PressableProps {
  children?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  hoverStyle?: StyleProp<ViewStyle>;
  onHoverChange?: (hovered: boolean) => void;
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
  hoverStyle,
  onHoverChange,
  accessibilityRole = 'button',
  accessibilityLabel,
  accessibilityState,
  hitSlop = 6,
  testID,
}: PressableProps) {
  const press = useRef(new Animated.Value(0)).current;
  const [hovered, setHovered] = useState(false);

  function dim(value: number): void {
    Animated.timing(press, {
      toValue: value,
      duration: 100,
      easing: Easing.out(Easing.quad),
      useNativeDriver: !webOnly,
    }).start();
  }

  function hover(next: boolean): void {
    if (disabled) {
      return;
    }
    setHovered(next);
    onHoverChange?.(next);
  }

  return (
    <AnimatedPressable
      testID={testID}
      disabled={disabled}
      hitSlop={hitSlop}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={() => dim(1)}
      onPressOut={() => dim(0)}
      onHoverIn={webOnly ? () => hover(true) : undefined}
      onHoverOut={webOnly ? () => hover(false) : undefined}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={disabled ? { ...accessibilityState, disabled: true } : accessibilityState}
      style={[
        disabled ? webNotAllowed : webCursor,
        style,
        hovered && !disabled ? hoverStyle : undefined,
        animatedViewStyle({
          opacity: press.interpolate({ inputRange: [0, 1], outputRange: [1, motion.pressOpacity] }),
        }),
      ]}
    >
      {children}
    </AnimatedPressable>
  );
}
