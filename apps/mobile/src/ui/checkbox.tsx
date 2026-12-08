import { Check } from 'lucide-react-native';
import { View } from 'react-native';
import { Pressable } from './pressable';
import { Text } from './text';
import { useTheme } from './theme-provider';

export interface CheckboxProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

const BOX = 18;

export function Checkbox({ label, checked, onChange }: CheckboxProps) {
  const { c, space, border } = useTheme();
  return (
    <Pressable
      onPress={() => onChange(!checked)}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, alignSelf: 'flex-start', minHeight: 32 }}
    >
      <View
        style={{
          width: BOX,
          height: BOX,
          borderWidth: border.hairline,
          borderColor: checked ? c.ink : c.lineStrong,
          backgroundColor: checked ? c.ink : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? <Check size={14} color={c.onInk} strokeWidth={2} /> : null}
      </View>
      <Text variant="body">{label}</Text>
    </Pressable>
  );
}
