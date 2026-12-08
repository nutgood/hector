import { Pressable, StyleSheet } from 'react-native';
import { useTheme } from '../../lib/theme';
import { AppSymbol, type AppSymbolName } from './AppSymbol';

export interface HeaderButtonProps {
  icon: AppSymbolName;
  accessibilityLabel: string;
  onPress: () => void;
  tint?: string;
}

export function HeaderButton({ icon, accessibilityLabel, onPress, tint }: HeaderButtonProps) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.button, { opacity: pressed ? 0.5 : 1 }]}
    >
      <AppSymbol name={icon} size={20} color={tint ?? c.icon} weight="medium" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
