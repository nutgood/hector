import type { LucideIcon } from 'lucide-react-native';
import { Text as RNText, View } from 'react-native';
import { fonts } from './theme';
import { useTheme } from './theme-provider';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'danger';

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: LucideIcon;
}

export function Badge({ label, tone = 'neutral', icon: Icon }: BadgeProps) {
  const { c, radius, space, type } = useTheme();
  const bg =
    tone === 'accent' ? c.accentSoft : tone === 'success' ? c.successSoft : tone === 'danger' ? c.dangerSoft : c.sunken;
  const fg =
    tone === 'accent' ? c.accentText : tone === 'success' ? c.success : tone === 'danger' ? c.danger : c.textMuted;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.xs,
        alignSelf: 'flex-start',
        backgroundColor: bg,
        borderRadius: radius.pill,
        paddingVertical: space.xxs,
        paddingHorizontal: space.sm,
      }}
    >
      {Icon !== undefined ? <Icon size={12} color={fg} strokeWidth={1.75} /> : null}
      <RNText style={[type.caption, { color: fg, fontFamily: fonts.medium, lineHeight: 18 }]}>{label}</RNText>
    </View>
  );
}
