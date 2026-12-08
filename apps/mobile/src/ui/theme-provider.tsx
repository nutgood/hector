import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react';
import { Platform, useColorScheme, useWindowDimensions, type ViewStyle } from 'react-native';
import type { Palette, SchemeName } from './theme';
import * as tokens from './theme';

export interface Theme {
  scheme: SchemeName;
  c: Palette;
  type: typeof tokens.type;
  space: typeof tokens.space;
  radius: typeof tokens.radius;
  layout: typeof tokens.layout;
  shadow: (level: 1 | 2) => ViewStyle;
}

const ThemeContext = createContext<Theme | null>(null);

export interface ThemeProviderProps {
  children?: ReactNode;
  forcedScheme?: SchemeName;
}

export function ThemeProvider({ children, forcedScheme }: ThemeProviderProps) {
  const systemScheme = useColorScheme();
  const scheme: SchemeName = forcedScheme ?? (systemScheme === 'light' ? 'light' : 'dark');
  const theme = useMemo<Theme>(
    () => ({
      scheme,
      c: tokens.palettes[scheme],
      type: tokens.type,
      space: tokens.space,
      radius: tokens.radius,
      layout: tokens.layout,
      shadow: (level) => tokens.shadow(scheme, level),
    }),
    [scheme],
  );

  useEffect(() => {
    if (Platform.OS !== 'web') {
      return;
    }
    document.documentElement.style.backgroundColor = theme.c.bg;
    document.body.style.backgroundColor = theme.c.bg;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta !== null) {
      meta.setAttribute('content', theme.c.bg);
    }
  }, [theme]);

  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext);
  if (theme === null) {
    throw new Error('useTheme must be used inside a ThemeProvider');
  }
  return theme;
}

export function useIsWide(): boolean {
  const { layout } = useTheme();
  return useWindowDimensions().width >= layout.wideBreakpoint;
}
