import type { ReactNode } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import { Pressable } from './pressable';
import { useTheme } from './theme-provider';

export interface PanelProps {
  children: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export function Panel({ children, onPress, accessibilityLabel, style }: PanelProps) {
  const { c, space, border } = useTheme();
  const base: StyleProp<ViewStyle> = {
    backgroundColor: c.surface,
    borderWidth: border.hairline,
    borderColor: c.line,
    padding: space.xl,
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
