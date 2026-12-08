import { Minus, Plus } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { IconButton, Text, useTheme } from '../ui';

export function Stepper({
  value,
  label,
  onStep,
  canDecrease,
  canIncrease,
}: {
  value: string;
  label: string;
  onStep: (direction: 1 | -1) => void;
  canDecrease: boolean;
  canIncrease: boolean;
}) {
  const { c, border } = useTheme();
  const divider = { width: border.hairline, alignSelf: 'stretch' as const, backgroundColor: c.line };
  return (
    <View style={[styles.row, { borderWidth: border.hairline, borderColor: c.line }]}>
      <IconButton
        icon={Minus}
        size={16}
        accessibilityLabel={`Decrease ${label}`}
        disabled={!canDecrease}
        onPress={() => onStep(-1)}
      />
      <View style={divider} />
      <Text variant="mono" style={styles.value} accessibilityLabel={`${label}: ${value}`}>
        {value}
      </Text>
      <View style={divider} />
      <IconButton
        icon={Plus}
        size={16}
        accessibilityLabel={`Increase ${label}`}
        disabled={!canIncrease}
        onPress={() => onStep(1)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  value: { width: 92, textAlign: 'center' },
});
