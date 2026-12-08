import { Text, View } from 'react-native';
import { fonts } from './theme';
import { useTheme } from './theme-provider';

export type WordmarkSize = 18 | 28 | 56;

export interface WordmarkProps {
  size?: WordmarkSize;
}

export function Wordmark({ size = 28 }: WordmarkProps) {
  const { c } = useTheme();
  const mark = Math.round(size * 0.55);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(size * 0.28) }}>
      <View style={{ width: mark, height: mark, backgroundColor: c.accent }} />
      <Text
        style={{
          fontFamily: fonts.display,
          fontSize: size,
          lineHeight: Math.round(size * 1.2),
          letterSpacing: size >= 56 ? -0.7 : -0.2,
          color: c.ink,
        }}
      >
        hector
      </Text>
    </View>
  );
}
