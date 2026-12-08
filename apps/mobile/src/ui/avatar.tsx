import { Text as RNText, View } from 'react-native';
import { fonts } from './theme';
import { useTheme } from './theme-provider';

function hash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h = Math.imul(h ^ value.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

function channel(color: string, shift: number): number {
  return (parseInt(color.slice(1), 16) >> shift) & 255;
}

function mix(from: string, to: string, t: number): string {
  const parts = [16, 8, 0].map((shift) => {
    const value = Math.round(channel(from, shift) + (channel(to, shift) - channel(from, shift)) * t);
    return value.toString(16).padStart(2, '0');
  });
  return `#${parts.join('')}`;
}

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

export function Avatar({ name, id, size = 40 }: AvatarProps) {
  const { c, radius } = useTheme();
  const blend = (hash(id ?? name) % 1000) / 1000;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius.pill,
        backgroundColor: mix(c.gradient[0], c.gradient[1], blend),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <RNText
        style={{
          fontFamily: fonts.semibold,
          fontSize: Math.round(size * 0.38),
          lineHeight: Math.round(size * 0.5),
          color: c.onAccent,
        }}
      >
        {initials(name)}
      </RNText>
    </View>
  );
}
