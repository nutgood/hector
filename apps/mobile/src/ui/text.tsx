import { Text as RNText, type TextProps as RNTextProps, type StyleProp, type TextStyle } from 'react-native';
import type { Palette, TypeVariant } from './theme';
import { useTheme } from './theme-provider';

export type TextVariant = TypeVariant;
export type TextTone = 'ink' | 'ink2' | 'ink3' | 'accent' | 'danger' | 'success';

export interface TextProps extends RNTextProps {
  variant?: TextVariant;
  tone?: TextTone;
}

function toneColor(c: Palette, tone: TextTone): string {
  if (tone === 'ink2') {
    return c.ink2;
  }
  if (tone === 'ink3') {
    return c.ink3;
  }
  if (tone === 'accent') {
    return c.accent;
  }
  if (tone === 'danger') {
    return c.danger;
  }
  if (tone === 'success') {
    return c.success;
  }
  return c.ink;
}

const upperLabel: TextStyle = { textTransform: 'uppercase' };

export function Text({ variant = 'body', tone = 'ink', style, ...rest }: TextProps) {
  const { c, type } = useTheme();
  const merged: StyleProp<TextStyle> = [
    type[variant],
    variant === 'label' ? upperLabel : undefined,
    { color: toneColor(c, tone) },
    style,
  ];
  return <RNText {...rest} style={merged} />;
}
