import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import * as Haptics from 'expo-haptics';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../lib/theme';
import { AppSymbol, type AppSymbolName } from './AppSymbol';
import { AppText } from './AppText';
import { RowPressable } from './RowPressable';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

// Native pickers read local hours, and 2000-01-01 has no DST change in any zone, unlike today.
function pickerDate(clock: string): Date {
  const [hours = 9, minutes = 0] = clock.split(':').map(Number);
  const date = new Date(2000, 0, 1);
  date.setHours(Number.isInteger(hours) ? hours : 9, Number.isInteger(minutes) ? minutes : 0, 0, 0);
  return date;
}

export function clockOf(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface TimeRowProps {
  label: string;
  value: string;
  open: boolean;
  onToggle: () => void;
  onChange: (value: string) => void;
  icon?: AppSymbolName;
  trailing?: ReactNode;
}

export function TimeRow({ label, value, open, onToggle, onChange, icon, trailing }: TimeRowProps) {
  const { scheme, c } = useTheme();
  return (
    <View>
      <View style={styles.line}>
        <RowPressable
          onPress={() => {
            void Haptics.selectionAsync();
            onToggle();
          }}
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${value}`}
          accessibilityState={{ expanded: open }}
          style={styles.press}
        >
          <View style={styles.row}>
            {icon !== undefined ? <AppSymbol name={icon} size={22} color={c.icon} style={styles.icon} /> : null}
            <AppText style={styles.label} numberOfLines={1}>
              {label}
            </AppText>
            <AppText tone={open ? 'primaryText' : 'foregroundMuted'} style={styles.value}>
              {value}
            </AppText>
            <AppSymbol name={open ? 'chevron.up' : 'chevron.down'} size={13} color={c.chevron} weight="semibold" />
          </View>
        </RowPressable>
        {trailing}
      </View>
      {open ? (
        <DateTimePicker
          value={pickerDate(value)}
          mode="time"
          display="spinner"
          accentColor={c.primary}
          themeVariant={scheme}
          locale="en_GB"
          onValueChange={(_, selected) => onChange(clockOf(selected))}
          style={styles.picker}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center' },
  press: { flex: 1, minWidth: 0 },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  icon: { width: 24 },
  label: { flex: 1, minWidth: 0 },
  value: { fontVariant: ['tabular-nums'] },
  picker: { alignSelf: 'stretch', height: 200 },
});
