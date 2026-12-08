import type { ReactNode } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import { Pressable } from './pressable';
import { useTheme } from './theme-provider';

export interface CardProps {
  children: ReactNode;
  padded?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export function Card({ children, padded = true, onPress, accessibilityLabel, style }: CardProps) {
  const { c, scheme, radius, space, shadow } = useTheme();
  const base: ViewStyle = {
    backgroundColor: c.surface,
    borderRadius: radius.xl,
    borderWidth: scheme === 'dark' ? 1 : 0,
    borderColor: c.border,
    padding: padded ? space.xl : 0,
    ...(scheme === 'light' ? shadow(1) : null),
  };
  if (onPress !== undefined) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={[base, style]}
      >
        {children}
      </Pressable>
    );
  }
  return <View style={[base, style]}>{children}</View>;
}
