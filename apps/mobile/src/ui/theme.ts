export type SchemeName = 'dark' | 'light';

export interface Palette {
  bg: string;
  bgSidebar: string;
  surface: string;
  elevated: string;
  sunken: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentPressed: string;
  accentSoft: string;
  accentText: string;
  onAccent: string;
  gradient: readonly [string, string];
  glow: string;
  success: string;
  successSoft: string;
  danger: string;
  dangerSoft: string;
  scrim: string;
  userBubble: string;
  codeBg: string;
}

const dark: Palette = {
  bg: '#0C0C0F',
  bgSidebar: '#09090B',
  surface: '#15151A',
  elevated: '#1C1C23',
  sunken: '#101014',
  border: 'rgba(255,255,255,0.08)',
  borderStrong: 'rgba(255,255,255,0.14)',
  text: '#F3EFE8',
  textMuted: '#A29D94',
  textFaint: '#6B675F',
  accent: '#FF6B3D',
  accentPressed: '#E85A2E',
  accentSoft: 'rgba(255,107,61,0.14)',
  accentText: '#FF8A62',
  onAccent: '#FFFFFF',
  gradient: ['#FF7A3D', '#E8456B'],
  glow: 'rgba(255,107,61,0.18)',
  success: '#4ADE80',
  successSoft: 'rgba(74,222,128,0.14)',
  danger: '#F87171',
  dangerSoft: 'rgba(248,113,113,0.14)',
  scrim: 'rgba(0,0,0,0.6)',
  userBubble: '#24242D',
  codeBg: '#101014',
};

const light: Palette = {
  bg: '#F7F4EE',
  bgSidebar: '#F0ECE4',
  surface: '#FFFFFF',
  elevated: '#FFFFFF',
  sunken: '#EFEBE3',
  border: 'rgba(28,22,14,0.09)',
  borderStrong: 'rgba(28,22,14,0.16)',
  text: '#1B1814',
  textMuted: '#6E685F',
  textFaint: '#A39C91',
  accent: '#E5582A',
  accentPressed: '#CC4A20',
  accentSoft: 'rgba(229,88,42,0.10)',
  accentText: '#C9471C',
  onAccent: '#FFFFFF',
  gradient: ['#F26A2E', '#E0406A'],
  glow: 'rgba(242,106,46,0.16)',
  success: '#16A34A',
  successSoft: 'rgba(22,163,74,0.10)',
  danger: '#DC2626',
  dangerSoft: 'rgba(220,38,38,0.08)',
  scrim: 'rgba(20,16,10,0.35)',
  userBubble: '#EDE7DC',
  codeBg: '#F2EEE6',
};

export const palettes: Record<SchemeName, Palette> = { dark, light };

export const fonts = {
  display: 'Fraunces_600SemiBold',
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  mono: 'Menlo',
} as const;

export interface TypeStyle {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
}

export const type = {
  hero: { fontFamily: fonts.display, fontSize: 44, lineHeight: 50, letterSpacing: -0.8 },
  display: { fontFamily: fonts.display, fontSize: 32, lineHeight: 38, letterSpacing: -0.5 },
  title: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, letterSpacing: -0.4 },
  heading: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 24, letterSpacing: -0.2 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, letterSpacing: -0.1 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 24, letterSpacing: -0.1 },
  label: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20, letterSpacing: -0.05 },
  caption: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18, letterSpacing: 0 },
  micro: { fontFamily: fonts.medium, fontSize: 11, lineHeight: 14, letterSpacing: 0.3 },
  mono: { fontFamily: fonts.mono, fontSize: 14, lineHeight: 21, letterSpacing: 0 },
} as const satisfies Record<string, TypeStyle>;

export type TypeVariant = keyof typeof type;

export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32, huge: 48 } as const;

export const radius = { sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, pill: 999 } as const;

export const layout = {
  readingWidth: 720,
  sidebarWidth: 300,
  wideBreakpoint: 960,
  controlHeight: 44,
  controlHeightSm: 34,
  inputHeight: 48,
  rowMinHeight: 52,
} as const;

export const motion = {
  pressScale: 0.97,
  pressOpacity: 0.85,
  enterMs: 180,
  enterOffset: 6,
} as const;

export function shadow(scheme: SchemeName, level: 1 | 2) {
  if (scheme === 'dark') {
    return {
      shadowColor: '#000',
      shadowOpacity: level === 1 ? 0.35 : 0.5,
      shadowRadius: level === 1 ? 12 : 28,
      shadowOffset: { width: 0, height: level === 1 ? 4 : 12 },
      elevation: level === 1 ? 2 : 6,
    };
  }
  return {
    shadowColor: '#3A2A14',
    shadowOpacity: level === 1 ? 0.06 : 0.12,
    shadowRadius: level === 1 ? 10 : 30,
    shadowOffset: { width: 0, height: level === 1 ? 2 : 10 },
    elevation: level === 1 ? 1 : 4,
  };
}
