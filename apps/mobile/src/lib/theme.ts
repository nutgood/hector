import { useColorScheme } from 'react-native';

export type SchemeName = 'light' | 'dark';

const light = {
  screen: '#fcfcfc',
  sheet: '#fcfcfc',
  card: '#ffffff',
  cardAlt: '#fcfcfc',
  groupedCard: '#f4f4f5',
  rowHover: '#f4f4f5',
  composerSurface: 'rgba(244, 244, 245, 0.94)',
  composerBorder: 'rgba(228, 228, 231, 0.8)',
  foreground: '#27272a',
  foregroundMuted: '#6f6f79',
  foregroundTertiary: '#71717b',
  border: '#e4e4e7',
  separator: 'rgba(228, 228, 231, 0.55)',
  subtle: '#fafafa',
  primary: '#9a6a1e',
  primaryForeground: '#ffffff',
  primaryText: '#9a6a1e',
  primaryWash: 'rgba(154, 106, 30, 0.09)',
  prominentAction: '#27272a',
  prominentActionForeground: '#fcfcfc',
  subtleStrong: '#fafafa',
  secondary: '#fafafa',
  secondaryForeground: '#27272a',
  secondaryBorder: '#e4e4e7',
  warning: '#fcf4e8',
  warningBorder: 'rgba(254, 154, 0, 0.32)',
  warningForeground: '#bb4d00',
  danger: '#fcebec',
  dangerBorder: 'rgba(251, 44, 54, 0.32)',
  dangerForeground: '#c10007',
  success: '#e8f5ec',
  successForeground: '#2f7a45',
  input: '#ffffff',
  inputBorder: '#d4d4d8',
  searchField: '#f4f4f5',
  placeholder: '#6f6f79',
  icon: '#27272a',
  iconMuted: '#71717b',
  glassSurface: 'rgba(255, 255, 255, 0.74)',
  glassFallback: 'rgba(244, 244, 245, 0.94)',
  glassTint: 'rgba(255, 255, 255, 0.22)',
  mdCodeBackground: '#ffffff',
  mdInlineCodeBackground: '#f4f4f5',
  mdBlockquoteBorder: '#e4e4e7',
  userBubble: '#efeff1',
  userBubbleForeground: '#27272a',
  backdrop: 'rgba(0, 0, 0, 0.22)',
  chevron: 'rgba(113, 113, 123, 0.42)',
  dotSeparator: 'rgba(113, 113, 123, 0.35)',
  sendDisabled: '#e4e4e7',
  stop: '#ef4444',
};

export type Palette = typeof light;

const dark: Palette = {
  screen: '#0a0a0a',
  sheet: '#0a0a0a',
  card: '#111111',
  cardAlt: '#111111',
  groupedCard: '#1a1b1b',
  rowHover: '#141414',
  composerSurface: 'rgba(26, 27, 27, 0.9)',
  composerBorder: 'rgba(38, 38, 38, 0.8)',
  foreground: '#f5f5f5',
  foregroundMuted: '#838383',
  foregroundTertiary: '#818181',
  border: '#191919',
  separator: 'rgba(38, 38, 38, 0.7)',
  subtle: '#111111',
  primary: '#d9a863',
  primaryForeground: '#0a0a0a',
  primaryText: '#d9a863',
  primaryWash: 'rgba(217, 168, 99, 0.12)',
  prominentAction: '#f5f5f5',
  prominentActionForeground: '#0a0a0a',
  subtleStrong: '#111111',
  secondary: '#111111',
  secondaryForeground: '#f5f5f5',
  secondaryBorder: '#262626',
  warning: '#312108',
  warningBorder: 'rgba(254, 154, 0, 0.32)',
  warningForeground: '#ffb900',
  danger: '#301214',
  dangerBorder: 'rgba(251, 65, 74, 0.32)',
  dangerForeground: '#ff6467',
  success: '#0f2416',
  successForeground: '#6fcf8b',
  input: '#111111',
  inputBorder: '#262626',
  searchField: '#1a1b1b',
  placeholder: '#838383',
  icon: '#f5f5f5',
  iconMuted: '#818181',
  glassSurface: 'rgba(17, 17, 17, 0.74)',
  glassFallback: 'rgba(26, 27, 27, 0.9)',
  glassTint: 'rgba(17, 17, 17, 0.22)',
  mdCodeBackground: '#111111',
  mdInlineCodeBackground: '#1a1b1b',
  mdBlockquoteBorder: '#262626',
  userBubble: '#1a1a1a',
  userBubbleForeground: '#f5f5f5',
  backdrop: 'rgba(0, 0, 0, 0.48)',
  chevron: 'rgba(129, 129, 129, 0.42)',
  dotSeparator: 'rgba(129, 129, 129, 0.35)',
  sendDisabled: '#262626',
  stop: '#ef4444',
};

export const palettes: Record<SchemeName, Palette> = { light, dark };

export const fonts = {
  regular: 'DMSans-Regular',
  medium: 'DMSans-Medium',
  bold: 'DMSans-Bold',
  mono: 'Menlo',
} as const;

export const typography = {
  micro: { fontSize: 11, lineHeight: 14 },
  caption: { fontSize: 12, lineHeight: 16 },
  label: { fontSize: 13, lineHeight: 17 },
  footnote: { fontSize: 14, lineHeight: 19 },
  body: { fontSize: 16, lineHeight: 23 },
  headline: { fontSize: 18, lineHeight: 23 },
  title: { fontSize: 21, lineHeight: 28 },
  largeTitle: { fontSize: 26, lineHeight: 32 },
  display: { fontSize: 30, lineHeight: 36 },
} as const;

export type TextRole = keyof typeof typography;

export const shape = {
  group: 24,
  card: 18,
  control: 12,
  glass: 32,
  pill: 999,
} as const;

export interface Theme {
  scheme: SchemeName;
  c: Palette;
}

export function useTheme(): Theme {
  const scheme: SchemeName = useColorScheme() === 'dark' ? 'dark' : 'light';
  return { scheme, c: palettes[scheme] };
}
