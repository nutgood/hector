import { View } from 'react-native';
import { Text } from './text';
import { useTheme } from './theme-provider';

export interface KbdProps {
  keys: string;
  action?: string;
}

export function Kbd({ keys, action }: KbdProps) {
  const { c, space, border } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 }}>
      <View
        style={{ borderWidth: border.hairline, borderColor: c.line, paddingHorizontal: space.xs + 1, minWidth: 20 }}
      >
        <Text variant="micro" tone="ink3" style={{ textAlign: 'center' }}>
          {keys}
        </Text>
      </View>
      {action !== undefined ? (
        <Text variant="micro" tone="ink3">
          {action}
        </Text>
      ) : null}
    </View>
  );
}
