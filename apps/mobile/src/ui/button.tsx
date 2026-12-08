import type { LucideIcon } from 'lucide-react-native';
import { createContext, useContext, useState } from 'react';
import { Platform, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { Ellipsis } from './ellipsis';
import { Pressable } from './pressable';
import { Text } from './text';
import { useTheme } from './theme-provider';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'ghost-danger' | 'danger';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
  icon?: LucideIcon;
  arrow?: boolean;
  loading?: boolean;
  disabled?: boolean;
  fill?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export const ButtonFillContext = createContext(false);

const noSelect: ViewStyle | undefined = Platform.OS === 'web' ? { userSelect: 'none' } : undefined;

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  arrow = false,
  loading = false,
  disabled = false,
  fill = false,
  accessibilityLabel,
  style,
}: ButtonProps) {
  const { c, space, layout, border } = useTheme();
  const [hovered, setHovered] = useState(false);
  const fillFromContext = useContext(ButtonFillContext);
  const inert = loading || disabled;
  const muted = disabled && !loading;
  const ghost = variant === 'ghost' || variant === 'ghost-danger';
  const foreground = muted
    ? c.ink3
    : variant === 'primary'
      ? c.onInk
      : variant === 'danger' || variant === 'ghost-danger'
        ? c.danger
        : c.ink;
  const padded = !ghost || muted;

  const hoverStyle: StyleProp<ViewStyle> =
    variant === 'primary'
      ? { backgroundColor: c.ink2 }
      : variant === 'secondary'
        ? { borderColor: c.lineStrong, backgroundColor: c.wash }
        : variant === 'danger'
          ? { backgroundColor: c.dangerWash }
          : undefined;

  return (
    <Pressable
      onPress={inert ? undefined : onPress}
      disabled={inert}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: inert, busy: loading }}
      hoverStyle={hoverStyle}
      onHoverChange={ghost ? setHovered : undefined}
      style={[
        styles.base,
        {
          height: size === 'md' ? layout.controlHeight : layout.controlHeightSm,
          paddingHorizontal: padded ? (size === 'md' ? space.xl : space.md + space.xs) : 0,
        },
        variant === 'primary' && { backgroundColor: c.ink },
        variant === 'secondary' && { borderWidth: border.hairline, borderColor: c.line },
        variant === 'danger' && { borderWidth: border.hairline, borderColor: c.danger },
        (fill || fillFromContext) && styles.fill,
        muted && { backgroundColor: 'transparent', borderWidth: border.hairline, borderColor: c.line },
        style,
      ]}
    >
      {loading ? (
        <Ellipsis color={foreground} variant={size === 'md' ? 'monoStrong' : 'mono'} />
      ) : (
        <View style={[styles.content, { gap: space.sm }]}>
          {Icon !== undefined ? <Icon size={16} color={foreground} strokeWidth={1.5} /> : null}
          <View>
            <Text
              variant={size === 'md' ? 'monoStrong' : 'mono'}
              numberOfLines={1}
              style={[{ color: foreground }, size === 'sm' && styles.smLabel, noSelect]}
            >
              {label}
            </Text>
            {ghost && hovered ? <View style={[styles.underline, { backgroundColor: foreground }]} /> : null}
          </View>
          {arrow ? (
            <Text variant={size === 'md' ? 'monoStrong' : 'mono'} style={[{ color: foreground }, noSelect]}>
              →
            </Text>
          ) : null}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  fill: { alignSelf: 'stretch' },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  smLabel: { fontSize: 13, lineHeight: 18 },
  underline: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -4,
    height: 1,
  },
});
