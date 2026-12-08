import { errorText, relativeAge } from '@hector/client/format';
import { canStop, isStopping, noticedLine, statusLine } from '@hector/client/pursuit-format';
import { stopPursuit } from '@hector/client/pursuits-api';
import type { Pursuit, Runner } from '@hector/protocol';
import * as Haptics from 'expo-haptics';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { RowPressable } from '../../components/ui/RowPressable';
import { toast } from '../../components/ui/Toast';
import { useTheme } from '../../lib/theme';

const STATUS_TITLES: Record<string, string> = {
  running: 'Running',
  queued: 'Queued',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  stopping: 'Stopping',
};

export function statusTitle(word: string): string {
  return STATUS_TITLES[word] ?? word;
}

export function PursuitGlyph({
  pursuit,
  size = 16,
}: {
  pursuit: Pick<Pursuit, 'status' | 'stopRequestedAt'>;
  size?: number;
}) {
  const { c } = useTheme();
  if (isStopping(pursuit) || pursuit.status === 'running') {
    return (
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator
          size="small"
          color={isStopping(pursuit) ? c.foregroundMuted : c.primary}
          style={{ transform: [{ scale: size / 20 }] }}
        />
      </View>
    );
  }
  switch (pursuit.status) {
    case 'queued':
      return <AppSymbol name="circle.dashed" size={size} color={c.iconMuted} />;
    case 'done':
      return <AppSymbol name="checkmark.circle" size={size} color={c.successForeground} />;
    case 'failed':
      return <AppSymbol name="xmark.circle" size={size} color={c.dangerForeground} />;
    default:
      return <AppSymbol name="slash.circle" size={size} color={c.iconMuted} />;
  }
}

async function runStop(pursuit: Pursuit, onStopped: () => void): Promise<void> {
  try {
    const stopped = await stopPursuit(api, pursuit.id);
    toast.success(stopped.status === 'stopped' ? 'Pursuit stopped' : 'Stopping pursuit', pursuit.title);
  } catch (cause) {
    toast.error('Could not stop the pursuit', errorText(cause));
  } finally {
    onStopped();
  }
}

export function requestStop(pursuit: Pursuit, onStopped: () => void): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  if (pursuit.status !== 'running') {
    void runStop(pursuit, onStopped);
    return;
  }
  Alert.alert(`Stop “${pursuit.title}”?`, 'It stops within a few seconds and posts what it has so far to your inbox.', [
    { text: 'Keep running', style: 'cancel' },
    { text: 'Stop pursuit', style: 'destructive', onPress: () => void runStop(pursuit, onStopped) },
  ]);
}

export function PursuitRow({
  pursuit,
  now,
  runners,
  onPress,
  onStopped,
}: {
  pursuit: Pursuit;
  now: Date;
  runners: Runner[];
  onPress: () => void;
  onStopped: () => void;
}) {
  const { c } = useTheme();
  const line = statusLine(pursuit, now, runners);
  const live = pursuit.status === 'running' || pursuit.status === 'queued';
  return (
    <View style={styles.wrap}>
      <RowPressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${pursuit.title}, ${line}`}
        style={styles.press}
      >
        <View style={[styles.row, live && canStop(pursuit) && styles.rowWithStop]}>
          <View style={styles.glyph}>
            <PursuitGlyph pursuit={pursuit} />
          </View>
          <View style={styles.text}>
            <View style={styles.titleLine}>
              <AppText weight="medium" numberOfLines={1} style={styles.title}>
                {pursuit.title}
              </AppText>
              {live ? null : (
                <AppText textRole="label" tone="foregroundTertiary">
                  {relativeAge(pursuit.finishedAt ?? pursuit.createdAt, now)}
                </AppText>
              )}
            </View>
            <AppText textRole="label" tone="foregroundMuted" numberOfLines={1}>
              {line.charAt(0).toUpperCase() + line.slice(1)}
            </AppText>
            <AppText textRole="label" tone="foregroundTertiary" numberOfLines={1}>
              {noticedLine(pursuit.why)}
            </AppText>
          </View>
        </View>
      </RowPressable>
      {live && canStop(pursuit) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Stop ${pursuit.title}`}
          hitSlop={8}
          onPress={() => requestStop(pursuit, onStopped)}
          style={({ pressed }) => [styles.stop, { backgroundColor: c.groupedCard, opacity: pressed ? 0.6 : 1 }]}
        >
          <AppSymbol
            name="stop.fill"
            size={11}
            color={pursuit.status === 'running' ? c.dangerForeground : c.foreground}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 20, paddingVertical: 11 },
  glyph: { paddingTop: 3 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, minWidth: 0 },
  wrap: { position: 'relative' },
  press: { flex: 1 },
  rowWithStop: { paddingRight: 62 },
  stop: {
    position: 'absolute',
    right: 20,
    top: 15,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
