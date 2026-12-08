import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../lib/theme';
import { AppSymbol, type AppSymbolName } from './AppSymbol';
import { AppText } from './AppText';
import { RowPressable } from './RowPressable';

export interface ListRowProps {
  label: string;
  description?: string;
  detail?: string;
  icon?: AppSymbolName;
  leading?: ReactNode;
  accessory?: ReactNode;
  control?: ReactNode;
  selected?: boolean;
  chevron?: boolean;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  mono?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
}

export function ListRow({
  label,
  description,
  detail,
  icon,
  leading,
  accessory,
  control,
  selected,
  chevron = selected === undefined,
  tone = 'default',
  disabled = false,
  mono = false,
  onPress,
  accessibilityLabel,
}: ListRowProps) {
  const { c } = useTheme();
  const danger = tone === 'danger';
  const split = onPress !== undefined && control !== undefined;
  const body = (
    <View style={[styles.row, description !== undefined && styles.tall, disabled && styles.disabled]}>
      {icon !== undefined ? (
        <View style={styles.leading}>
          <AppSymbol name={icon} size={22} color={danger ? c.dangerForeground : c.icon} />
        </View>
      ) : leading !== undefined ? (
        <View style={styles.leadingSlot}>{leading}</View>
      ) : null}
      <View style={styles.text}>
        <AppText tone={danger ? 'dangerForeground' : 'foreground'} mono={mono} numberOfLines={2}>
          {label}
        </AppText>
        {description !== undefined ? (
          <AppText textRole="footnote" tone="foregroundMuted">
            {description}
          </AppText>
        ) : null}
      </View>
      {detail !== undefined ? (
        <AppText
          textRole="footnote"
          tone="foregroundMuted"
          numberOfLines={1}
          ellipsizeMode="middle"
          style={styles.detail}
        >
          {detail}
        </AppText>
      ) : null}
      {accessory}
      {split ? null : control}
      {selected === true ? <AppSymbol name="checkmark" size={18} color={c.primaryText} weight="semibold" /> : null}
      {selected === false ? <View style={styles.check} /> : null}
      {chevron && onPress !== undefined && !split ? (
        <AppSymbol name="chevron.right" size={14} color={c.chevron} weight="semibold" />
      ) : null}
    </View>
  );
  if (onPress === undefined) {
    return body;
  }
  const pressable = (
    <RowPressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [label, description, detail].filter(Boolean).join(', ')}
      accessibilityState={{ disabled, ...(selected === undefined ? {} : { selected }) }}
      style={split ? styles.splitPress : undefined}
    >
      {body}
    </RowPressable>
  );
  if (!split) {
    return pressable;
  }
  // A control nested in the pressable would merge into its accessibility element and be unreachable.
  return (
    <View style={styles.split}>
      {pressable}
      <View style={styles.splitAccessory}>{control}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  tall: { minHeight: 72 },
  disabled: { opacity: 0.45 },
  leading: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  leadingSlot: { minWidth: 24, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0, gap: 4 },
  detail: { maxWidth: '40%', flexShrink: 1, textAlign: 'right' },
  check: { width: 18 },
  split: { flexDirection: 'row', alignItems: 'center' },
  splitPress: { flex: 1, minWidth: 0 },
  splitAccessory: { paddingRight: 16 },
});
