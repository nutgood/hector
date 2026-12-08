import { View } from 'react-native';
import { Text } from './text';
import { useTheme } from './theme-provider';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'danger';

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
}

export function Badge({ label, tone = 'neutral' }: BadgeProps) {
  const { c, space, border } = useTheme();
  const tones = {
    neutral: { fg: c.ink2, line: c.lineStrong, bg: 'transparent' },
    accent: { fg: c.accent, line: c.accent, bg: c.accentWash },
    success: { fg: c.success, line: c.success, bg: c.successWash },
    danger: { fg: c.danger, line: c.danger, bg: c.dangerWash },
  } as const;
  const { fg, line, bg } = tones[tone];
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        borderWidth: border.hairline,
        borderColor: line,
        backgroundColor: bg,
        paddingVertical: space.xxs,
        paddingHorizontal: 6,
      }}
    >
      <Text variant="micro" numberOfLines={1} style={{ color: fg }}>
        {label}
      </Text>
    </View>
  );
}
