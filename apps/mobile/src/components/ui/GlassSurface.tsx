import { BlurView } from 'expo-blur';
import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { Platform, type StyleProp, View, type ViewStyle } from 'react-native';
import { shape, useTheme } from '../../lib/theme';

export interface GlassSurfaceProps {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  radius?: number;
  interactive?: boolean;
  shadow?: boolean;
}

const glassAvailable = Platform.OS === 'ios' && isGlassEffectAPIAvailable();

export function GlassSurface({
  children,
  style,
  radius = shape.glass,
  interactive = false,
  shadow = true,
}: GlassSurfaceProps) {
  const { c, scheme } = useTheme();
  const frame: ViewStyle = {
    borderRadius: radius,
    shadowColor: '#000000',
    shadowOpacity: shadow ? (scheme === 'dark' ? 0.22 : 0.08) : 0,
    shadowRadius: shadow ? 28 : 0,
    shadowOffset: { width: 0, height: shadow ? 14 : 0 },
  };
  if (glassAvailable) {
    return (
      <GlassView
        glassEffectStyle="regular"
        isInteractive={interactive}
        tintColor={c.glassTint}
        colorScheme={scheme}
        style={[frame, { overflow: 'hidden', borderWidth: 1, borderColor: c.border }, style]}
      >
        {children}
      </GlassView>
    );
  }
  return (
    <View style={[frame, style]}>
      <View style={{ ...absoluteFill, borderRadius: radius, overflow: 'hidden' }}>
        <BlurView intensity={40} tint={scheme === 'dark' ? 'dark' : 'light'} style={absoluteFill} />
        <View style={[absoluteFill, { backgroundColor: c.glassFallback }]} />
      </View>
      <View
        pointerEvents="none"
        style={[absoluteFill, { borderRadius: radius, borderWidth: 1, borderColor: c.border }]}
      />
      {children}
    </View>
  );
}

const absoluteFill = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
