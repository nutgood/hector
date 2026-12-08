import { ActivityIndicator, Pressable, type StyleProp, StyleSheet, type ViewStyle } from 'react-native';
import { type Palette, useTheme } from '../../lib/theme';
import { AppSymbol, type AppSymbolName } from './AppSymbol';
import { AppText } from './AppText';

export type ButtonTone = 'primary' | 'secondary' | 'danger' | 'contrast' | 'text';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  tone?: ButtonTone;
  size?: 'default' | 'compact';
  icon?: AppSymbolName;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

function toneColors(c: Palette, tone: ButtonTone): { background: string; foreground: keyof Palette; border?: string } {
  switch (tone) {
    case 'primary':
      return { background: c.primary, foreground: 'primaryForeground' };
    case 'danger':
      return { background: c.danger, foreground: 'dangerForeground' };
    case 'contrast':
      return { background: c.prominentAction, foreground: 'prominentActionForeground' };
    case 'text':
      return { background: 'transparent', foreground: 'primaryText' };
    default:
      return { background: c.secondary, foreground: 'secondaryForeground', border: c.secondaryBorder };
  }
}

export function Button({
  label,
  onPress,
  tone = 'secondary',
  size = 'default',
  icon,
  loading = false,
  disabled = false,
  fullWidth = false,
  accessibilityLabel,
  style,
}: ButtonProps) {
  const { c } = useTheme();
  const inactive = disabled || loading;
  const colors = toneColors(c, tone);
  const foreground = inactive ? 'foregroundMuted' : colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        size === 'compact' ? styles.compact : styles.regular,
        fullWidth ? styles.full : styles.self,
        {
          backgroundColor: inactive && tone !== 'text' ? c.subtle : colors.background,
          borderColor: colors.border ?? 'transparent',
          borderWidth: colors.border === undefined ? 0 : 1,
          opacity: pressed ? 0.7 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={c.foregroundMuted} />
      ) : icon !== undefined ? (
        <AppSymbol name={icon} size={17} color={c[foreground]} weight="medium" />
      ) : null}
      <AppText weight="medium" tone={foreground} numberOfLines={1} style={styles.label}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 999 },
  regular: { minHeight: 44, paddingHorizontal: 24 },
  compact: { minHeight: 38, paddingHorizontal: 18 },
  full: { alignSelf: 'stretch' },
  self: { alignSelf: 'flex-start' },
  label: { flexShrink: 1, textAlign: 'center' },
});
