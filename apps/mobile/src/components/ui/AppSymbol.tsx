import IconArrowUp from '@tabler/icons-react-native/IconArrowUp';
import IconPlayerStopFilled from '@tabler/icons-react-native/IconPlayerStopFilled';
import IconTerminal2 from '@tabler/icons-react-native/IconTerminal2';
import { type SFSymbol, SymbolView } from 'expo-symbols';
import type { StyleProp, ViewStyle } from 'react-native';

const TABLER_ICONS = {
  'tabler.terminal': IconTerminal2,
  'tabler.arrow-up': IconArrowUp,
  'tabler.stop': IconPlayerStopFilled,
};

export type AppSymbolName = SFSymbol | keyof typeof TABLER_ICONS;

export interface AppSymbolProps {
  name: AppSymbolName;
  size?: number;
  color: string;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

function isTabler(name: AppSymbolName): name is keyof typeof TABLER_ICONS {
  return name in TABLER_ICONS;
}

export function AppSymbol({ name, size = 20, color, weight = 'regular', style, accessibilityLabel }: AppSymbolProps) {
  if (isTabler(name)) {
    const Icon = TABLER_ICONS[name];
    return <Icon size={size} color={color} strokeWidth={2} style={style} accessibilityLabel={accessibilityLabel} />;
  }
  return (
    <SymbolView
      name={name}
      size={size}
      tintColor={color}
      type="monochrome"
      weight={weight}
      style={[{ width: size, height: size }, style]}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
