import { LinearGradient } from 'expo-linear-gradient';
import { Text } from './text';
import { fonts } from './theme';
import { useTheme } from './theme-provider';

export interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 28 }: BrandMarkProps) {
  const { c } = useTheme();
  return (
    <LinearGradient
      colors={c.gradient}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        style={{
          fontFamily: fonts.display,
          fontSize: Math.round(size * 0.56),
          lineHeight: Math.round(size * 0.72),
          color: c.onAccent,
          includeFontPadding: false,
          textAlignVertical: 'center',
        }}
      >
        H
      </Text>
    </LinearGradient>
  );
}
