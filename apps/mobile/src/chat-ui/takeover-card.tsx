import { takeoverTitle } from '@hector/client/browser-tools';
import { StyleSheet, View } from 'react-native';
import { Button, Text, useIsWide, useTheme } from '../ui';

export interface TakeoverCardProps {
  reason: string | null;
  host: string | null;
  runnerName: string | null;
  busy: boolean;
  onTakeOver: () => void;
  onCancel: () => void;
}

export function TakeoverCard({ reason, host, runnerName, busy, onTakeOver, onCancel }: TakeoverCardProps) {
  const { c, space, border } = useTheme();
  const wide = useIsWide();
  const title = takeoverTitle(reason, host);
  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel={`Hector needs you: ${title}`}
      style={[
        styles.card,
        {
          backgroundColor: c.surface,
          borderWidth: border.hairline,
          borderColor: c.line,
          borderLeftWidth: 2,
          borderLeftColor: c.accent,
        },
      ]}
    >
      <View style={{ padding: space.lg, gap: space.md }}>
        <Text variant="label" tone="accent">
          Hector needs you
        </Text>
        <View style={{ gap: space.xs }}>
          <Text variant="heading" numberOfLines={2}>
            {title}
          </Text>
          <Text variant="meta" tone="ink3" numberOfLines={1}>
            {runnerName === null ? 'browser · paused' : `browser on ${runnerName} · paused`}
          </Text>
        </View>
        <Text variant="small" tone="ink2">
          Take over the browser, finish this step yourself, then press Done so Hector can continue.
        </Text>
      </View>
      <View style={[styles.row, { gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.lg }]}>
        <Button
          label="Take over"
          arrow
          size="sm"
          disabled={busy}
          fill={!wide}
          style={wide ? styles.primary : styles.flex}
          onPress={onTakeOver}
        />
        <Button
          label="Cancel"
          size="sm"
          variant="secondary"
          loading={busy}
          disabled={busy}
          fill={!wide}
          style={wide ? styles.button : styles.flex}
          onPress={onCancel}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  primary: { minWidth: 140 },
  button: { minWidth: 112 },
});
