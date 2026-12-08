import { LinearGradient } from 'expo-linear-gradient';
import type { LucideIcon } from 'lucide-react-native';
import { Platform, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { Pressable } from './pressable';
import { Spinner } from './spinner';
import { Text } from './text';
import { fonts } from './theme';
import { useTheme } from './theme-provider';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  icon?: LucideIcon;
  loading?: boolean;
  disabled?: boolean;
  fill?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

const noSelect: ViewStyle | undefined = Platform.OS === 'web' ? { userSelect: 'none' } : undefined;

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  loading = false,
  disabled = false,
  fill = false,
  accessibilityLabel,
  style,
}: ButtonProps) {
  const { c, space, radius, layout, type } = useTheme();
  const busy = loading || disabled;
  const foreground =
    variant === 'primary'
      ? c.onAccent
      : variant === 'secondary'
        ? c.text
        : variant === 'danger'
          ? c.danger
          : c.accentText;
  const iconSize = size === 'md' ? 18 : 16;

  return (
    <Pressable
      onPress={busy ? undefined : onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: busy, busy: loading }}
      style={[
        styles.base,
        {
          height: size === 'md' ? layout.controlHeight : layout.controlHeightSm,
          paddingHorizontal: size === 'md' ? space.xl : space.lg,
          borderRadius: radius.pill,
          borderWidth: 1,
          borderColor: 'transparent',
        },
        variant === 'secondary' && { backgroundColor: c.surface, borderColor: c.border },
        variant === 'danger' && { backgroundColor: c.dangerSoft },
        fill && { alignSelf: 'stretch' },
        busy && { opacity: 0.45 },
        style,
      ]}
    >
      {variant === 'primary' ? (
        <LinearGradient
          colors={c.gradient}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View style={[styles.content, { gap: size === 'md' ? space.sm : space.xs }]}>
        {loading ? (
          <Spinner size={iconSize} color={variant === 'primary' ? c.onAccent : c.accent} />
        ) : Icon ? (
          <Icon size={iconSize} color={foreground} strokeWidth={1.75} />
        ) : null}
        <Text
          variant="body"
          numberOfLines={1}
          style={[
            size === 'md' ? { fontFamily: fonts.semibold } : { ...type.label, fontFamily: fonts.semibold },
            { color: foreground },
            noSelect,
          ]}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    overflow: 'hidden',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
