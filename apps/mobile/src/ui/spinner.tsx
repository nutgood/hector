import { ActivityIndicator } from 'react-native';
import { useTheme } from './theme-provider';

export interface SpinnerProps {
  size?: number;
  color?: string;
}

export function Spinner({ size = 18, color }: SpinnerProps) {
  const { c } = useTheme();
  return <ActivityIndicator size={size} color={color ?? c.accent} />;
}
