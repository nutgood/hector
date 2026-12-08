import { firstPendingThread } from '@hector/client/approvals-api';
import { useRouter } from 'expo-router';
import { Badge, Pressable, useTheme } from '../ui';
import { useAppData } from './app-data';

export function ApprovalsBadge() {
  const { c } = useTheme();
  const router = useRouter();
  const { pendingApprovals } = useAppData();
  const count = pendingApprovals.length;
  const threadId = firstPendingThread(pendingApprovals);
  if (count === 0 || threadId === null) {
    return null;
  }
  const label = `${count} ${count === 1 ? 'approval' : 'approvals'}`;
  return (
    <Pressable
      onPress={() => router.navigate(`/threads/${threadId}`)}
      accessibilityRole="button"
      accessibilityLabel={`${label} waiting. Open the first one.`}
      hoverStyle={{ backgroundColor: c.accentWash }}
      hitSlop={6}
    >
      <Badge label={`${count} pending`} tone="accent" />
    </Pressable>
  );
}
