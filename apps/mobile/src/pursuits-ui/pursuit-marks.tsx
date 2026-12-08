import type { Pursuit } from '@hector/protocol';
import { Telescope } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { IconButton, StatusDot, Text, useTheme } from '../ui';
import { runningLabel, statusTone, statusWord } from './pursuit-format';

export function RunningCount({ count }: { count: number }) {
  if (count === 0) {
    return (
      <Text variant="meta" tone="ink3">
        →
      </Text>
    );
  }
  return <StatusDot label={runningLabel(count)} tone="accent" />;
}

export function PursuitsIconButton({ running, onPress }: { running: number; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <View>
      <IconButton
        icon={Telescope}
        accessibilityLabel={running > 0 ? `Pursuits, ${runningLabel(running)}` : 'Pursuits'}
        onPress={onPress}
      />
      {running > 0 ? (
        <View pointerEvents="none" style={[styles.dot, { backgroundColor: c.accent, borderColor: c.bg }]} />
      ) : null}
    </View>
  );
}

export function PursuitStatus({ pursuit }: { pursuit: Pick<Pursuit, 'status' | 'stopRequestedAt'> }) {
  return <StatusDot label={statusWord(pursuit)} tone={statusTone(pursuit)} />;
}

const styles = StyleSheet.create({
  dot: { position: 'absolute', top: 7, right: 7, width: 8, height: 8, borderWidth: 1 },
});
