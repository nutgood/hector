import { Text as RNText, View } from 'react-native';
import { fonts } from './theme';
import { useTheme } from './theme-provider';

function initials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  const first = parts[0]?.charAt(0) ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '';
  const text = (first + last).toUpperCase();
  return text.length > 0 ? text : '?';
}

export interface AvatarProps {
  name: string;
  id?: string;
  size?: number;
}

export function Avatar({ name, size = 40 }: AvatarProps) {
  const { c, border } = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        backgroundColor: c.sunken,
        borderWidth: border.hairline,
        borderColor: c.line,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <RNText
        style={{
          fontFamily: fonts.monoMedium,
          fontSize: Math.round(size * 0.36),
          lineHeight: Math.round(size * 0.46),
          color: c.ink,
        }}
      >
        {initials(name)}
      </RNText>
    </View>
  );
}
