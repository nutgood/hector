export type SchemeName = 'dark' | 'light';

export interface Palette {
  bg: string;
  surface: string;
  sunken: string;
  ink: string;
  ink2: string;
  ink3: string;
  line: string;
  lineStrong: string;
  wash: string;
  accent: string;
  accentWash: string;
  onInk: string;
  success: string;
  successWash: string;
  danger: string;
  dangerWash: string;
  scrim: string;
}

const dark: Palette = {
  bg: '#000000',
  surface: '#0e0e0e',
  sunken: '#141414',
  ink: '#e6e6e6',
  ink2: '#999999',
  ink3: 'rgba(230,230,230,0.55)',
  line: '#242424',
  lineStrong: '#3d3d3d',
  wash: 'rgba(230,230,230,0.06)',
  accent: '#d9a863',
  accentWash: 'rgba(217,168,99,0.10)',
  onInk: '#000000',
  success: '#7cbf87',
  successWash: 'rgba(124,191,135,0.09)',
  danger: '#e58a7c',
  dangerWash: 'rgba(229,138,124,0.09)',
  scrim: 'rgba(0,0,0,0.72)',
};

const light: Palette = {
  bg: '#f7f5f3',
  surface: '#ffffff',
  sunken: '#efece8',
  ink: '#1b1a18',
  ink2: '#504d49',
  ink3: 'rgba(27,26,24,0.6)',
  line: '#ddd9d5',
  lineStrong: '#c4bfb9',
  wash: 'rgba(27,26,24,0.05)',
  accent: '#9a6a1e',
  accentWash: 'rgba(154,106,30,0.09)',
  onInk: '#f7f5f3',
  success: '#2f6b3a',
  successWash: 'rgba(47,107,58,0.09)',
  danger: '#a83a2c',
  dangerWash: 'rgba(168,58,44,0.08)',
  scrim: 'rgba(27,26,24,0.28)',
};

export const palettes: Record<SchemeName, Palette> = { dark, light };

export const fonts = {
  display: 'SpaceGrotesk_700Bold',
  displayMedium: 'SpaceGrotesk_500Medium',
  body: 'Manrope_400Regular',
  bodyMedium: 'Manrope_500Medium',
  bodySemibold: 'Manrope_600SemiBold',
  mono: 'JetBrainsMono_400Regular',
  monoMedium: 'JetBrainsMono_500Medium',
} as const;

export interface TypeStyle {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
}

export const type = {
  hero: { fontFamily: fonts.display, fontSize: 56, lineHeight: 58, letterSpacing: -1.1 },
  display: { fontFamily: fonts.display, fontSize: 36, lineHeight: 40, letterSpacing: -0.7 },
  title: { fontFamily: fonts.display, fontSize: 28, lineHeight: 32, letterSpacing: -0.5 },
  heading: { fontFamily: fonts.display, fontSize: 20, lineHeight: 26, letterSpacing: -0.3 },
  body: { fontFamily: fonts.body, fontSize: 16, lineHeight: 25, letterSpacing: 0 },
  bodyStrong: { fontFamily: fonts.bodySemibold, fontSize: 16, lineHeight: 25, letterSpacing: 0 },
  small: { fontFamily: fonts.body, fontSize: 14, lineHeight: 21, letterSpacing: 0 },
  mono: { fontFamily: fonts.mono, fontSize: 14, lineHeight: 21, letterSpacing: 0 },
  monoStrong: { fontFamily: fonts.monoMedium, fontSize: 14, lineHeight: 21, letterSpacing: 0 },
  code: { fontFamily: fonts.mono, fontSize: 13, lineHeight: 20, letterSpacing: 0 },
  meta: { fontFamily: fonts.mono, fontSize: 12, lineHeight: 16, letterSpacing: 0 },
  micro: { fontFamily: fonts.mono, fontSize: 11, lineHeight: 15, letterSpacing: 0 },
  label: { fontFamily: fonts.monoMedium, fontSize: 11, lineHeight: 14, letterSpacing: 0.9 },
} as const satisfies Record<string, TypeStyle>;

export type TypeVariant = keyof typeof type;

export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48, huge: 72 } as const;

export const radius = 0;

export const border = { hairline: 1 } as const;

export const layout = {
  readingWidth: 720,
  sidebarWidth: 288,
  wideBreakpoint: 960,
  controlHeight: 44,
  controlHeightSm: 34,
  inputHeight: 48,
  rowMinHeight: 56,
  timeColumnWidth: 52,
  headerHeight: 64,
} as const;

export const motion = {
  pressOpacity: 0.72,
  enterMs: 160,
  enterOffset: 4,
} as const;
