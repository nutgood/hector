import { View } from 'react-native';
import { Text } from './text';
import { useTheme } from './theme-provider';

export type StatusDotTone = 'success' | 'danger' | 'accent' | 'ink3';

export interface StatusDotProps {
  label: string;
  tone?: StatusDotTone;
}

export function StatusDot({ label, tone = 'success' }: StatusDotProps) {
  const { c, space } = useTheme();
  const color = tone === 'danger' ? c.danger : tone === 'accent' ? c.accent : tone === 'ink3' ? c.ink3 : c.success;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
      <View style={{ width: 6, height: 6, backgroundColor: color }} />
      <Text variant="meta" tone="ink2">
        {label}
      </Text>
    </View>
  );
}
