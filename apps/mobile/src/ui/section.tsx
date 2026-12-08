import type { ReactNode } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';
import { Text } from './text';
import { useTheme } from './theme-provider';

export interface SectionProps {
  label: string;
  ordinal?: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Section({ label, ordinal, children, style }: SectionProps) {
  const { space } = useTheme();
  return (
    <View style={[{ gap: space.lg }, style]}>
      <Text variant="label" tone="ink2" accessibilityRole="header">
        {ordinal !== undefined ? (
          <Text variant="label" tone="ink3">
            {`${ordinal} · `}
          </Text>
        ) : null}
        {label}
      </Text>
      <View style={{ gap: space.lg }}>{children}</View>
    </View>
  );
}
