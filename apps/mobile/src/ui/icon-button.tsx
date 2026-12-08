import type { LucideIcon } from 'lucide-react-native';
import { StyleSheet } from 'react-native';
import { Pressable } from './pressable';
import { useTheme } from './theme-provider';

export interface IconButtonProps {
  icon: LucideIcon;
  onPress?: () => void;
  accessibilityLabel: string;
  variant?: 'ghost' | 'filled';
  tone?: 'default' | 'accent' | 'danger' | 'muted';
  size?: number;
  disabled?: boolean;
}

const SIDE = 36;

export function IconButton({
  icon: Icon,
  onPress,
  accessibilityLabel,
  variant = 'ghost',
  tone = 'default',
  size = 18,
  disabled = false,
}: IconButtonProps) {
  const { c, radius } = useTheme();
  const color =
    tone === 'accent' ? c.accentText : tone === 'danger' ? c.danger : tone === 'muted' ? c.textMuted : c.text;
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.base,
        { width: SIDE, height: SIDE, borderRadius: radius.pill },
        variant === 'filled' && { backgroundColor: c.elevated, borderWidth: 1, borderColor: c.border },
        disabled && { opacity: 0.45 },
      ]}
    >
      <Icon size={size} color={color} strokeWidth={1.75} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
