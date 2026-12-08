import { runningLabel, statusTone, statusWord } from '@hector/client/pursuit-format';
import type { Pursuit } from '@hector/protocol';
import { StatusDot, Text } from '../ui';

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

export function PursuitStatus({ pursuit }: { pursuit: Pick<Pursuit, 'status' | 'stopRequestedAt'> }) {
  return <StatusDot label={statusWord(pursuit)} tone={statusTone(pursuit)} />;
}
