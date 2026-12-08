import { takeoverTitle } from '@hector/client/browser-tools';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Card, StatusLine } from '../../components/ui/Card';

export interface TakeoverCardProps {
  reason: string | null;
  host: string | null;
  runnerName: string | null;
  busy: boolean;
  onTakeOver: () => void;
  onCancel: () => void;
}

export function TakeoverCard({ reason, host, runnerName, busy, onTakeOver, onCancel }: TakeoverCardProps) {
  const title = takeoverTitle(reason, host);
  return (
    <Card alert accessibilityLabel={`Hector needs you: ${title}`}>
      <StatusLine
        icon="hand.raised"
        label={runnerName === null ? 'Browser paused' : `Browser on ${runnerName} paused`}
        tone="warningForeground"
      />
      <View style={styles.body}>
        <AppText textRole="headline" weight="bold" numberOfLines={2}>
          {title}
        </AppText>
        <AppText textRole="footnote" tone="foregroundMuted">
          Take over the browser, finish this step yourself, then press Done so Hector can continue.
        </AppText>
      </View>
      <View style={styles.actions}>
        <Button label="Cancel" size="compact" loading={busy} onPress={onCancel} style={styles.flex} fullWidth />
        <Button
          label="Take over"
          size="compact"
          tone="primary"
          icon="hand.tap"
          disabled={busy}
          onPress={onTakeOver}
          style={styles.flex}
          fullWidth
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { gap: 4 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 2 },
  flex: { flex: 1, minWidth: 0 },
});
