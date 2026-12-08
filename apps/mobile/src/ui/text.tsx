import { Text as RNText, type TextProps as RNTextProps, type StyleProp, type TextStyle } from 'react-native';
import type { Palette } from './theme';
import { useTheme } from './theme-provider';

export type TextVariant = 'display' | 'title' | 'heading' | 'body' | 'bodyStrong' | 'caption' | 'mono';
export type TextTone = 'default' | 'muted' | 'accent' | 'danger';

export interface TextProps extends RNTextProps {
  variant?: TextVariant;
  tone?: TextTone;
}

function toneColor(c: Palette, tone: TextTone): string {
  if (tone === 'muted') {
    return c.textMuted;
  }
  if (tone === 'accent') {
    return c.accentText;
  }
  if (tone === 'danger') {
    return c.danger;
  }
  return c.text;
}

export function Text({ variant = 'body', tone = 'default', style, ...rest }: TextProps) {
  const { c, type } = useTheme();
  const merged: StyleProp<TextStyle> = [type[variant], { color: toneColor(c, tone) }, style];
  return <RNText {...rest} style={merged} />;
}
