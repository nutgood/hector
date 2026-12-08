import type { LucideIcon } from 'lucide-react-native';
import { StyleSheet } from 'react-native';
import { Pressable } from './pressable';
import { useTheme } from './theme-provider';

export interface IconButtonProps {
  icon: LucideIcon;
  onPress?: () => void;
  accessibilityLabel: string;
  variant?: 'plain' | 'bordered';
  tone?: 'default' | 'accent' | 'danger' | 'muted';
  size?: number;
  disabled?: boolean;
}

const SIDE = 36;

export function IconButton({
  icon: Icon,
  onPress,
  accessibilityLabel,
  variant = 'plain',
  tone = 'default',
  size = 18,
  disabled = false,
}: IconButtonProps) {
  const { c, border } = useTheme();
  const toneColor = tone === 'accent' ? c.accent : tone === 'danger' ? c.danger : tone === 'muted' ? c.ink3 : c.ink2;
  const color = disabled ? c.lineStrong : toneColor;
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hoverStyle={{ backgroundColor: c.wash }}
      style={[
        styles.base,
        { width: SIDE, height: SIDE },
        variant === 'bordered' && { borderWidth: border.hairline, borderColor: c.line },
      ]}
    >
      <Icon size={size} color={color} strokeWidth={1.5} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
