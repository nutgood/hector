import { View } from 'react-native';
import { useTheme } from './theme-provider';

export interface RuleProps {
  vertical?: boolean;
}

export function Rule({ vertical = false }: RuleProps) {
  const { c, border } = useTheme();
  if (vertical) {
    return <View style={{ width: border.hairline, alignSelf: 'stretch', backgroundColor: c.line }} />;
  }
  return <View style={{ height: border.hairline, width: '100%', backgroundColor: c.line }} />;
}
