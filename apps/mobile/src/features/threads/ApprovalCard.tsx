import { clockTime } from '@hector/client/format';
import { type ApprovalView, approvalInputText } from '@hector/client/live-tools';
import * as Haptics from 'expo-haptics';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Card, CodeBox, Pill, StatusLine } from '../../components/ui/Card';
import type { Decision } from './transcript-tools';

const TIER_LABELS: Record<number, string> = {
  1: 'Read',
  2: 'Write',
  3: 'External',
  4: 'Shell',
};

function runnerLabel(approval: ApprovalView): string {
  return approval.runner === null ? 'Hector server' : `${approval.runner.name} · ${approval.runner.kind}`;
}

export interface ApprovalCardProps {
  approval: ApprovalView;
  busy: boolean;
  onDecide: (decision: Decision) => void;
}

export function ApprovalCard({ approval, busy, onDecide }: ApprovalCardProps) {
  function decide(decision: Decision): void {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onDecide(decision);
  }
  return (
    <Card alert accessibilityLabel={`Approval needed for ${approval.tool}`}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <StatusLine icon="exclamationmark.shield" label="Waiting for approval" tone="warningForeground" />
        </View>
        {approval.tainted ? <Pill label="Tainted" tone="dangerForeground" /> : null}
        <Pill label={`Tier ${approval.tier} · ${TIER_LABELS[approval.tier] ?? 'Tool'}`} />
      </View>
      <View style={styles.what}>
        <AppText weight="medium" mono numberOfLines={1}>
          {approval.tool}
        </AppText>
        <AppText textRole="footnote" tone="foregroundMuted" numberOfLines={1}>
          {`on ${runnerLabel(approval)}`}
        </AppText>
      </View>
      <CodeBox value={approvalInputText(approval.tool, approval.input)} />
      {approval.tainted ? (
        <AppText textRole="footnote" tone="foregroundMuted">
          This turn read web or file content, so Hector asks even with bypass on.
        </AppText>
      ) : null}
      <View style={styles.actions}>
        <Button
          label="Decline"
          size="compact"
          disabled={busy}
          onPress={() => decide('deny')}
          style={styles.flex}
          fullWidth
        />
        <Button
          label="Approve"
          size="compact"
          tone="primary"
          loading={busy}
          onPress={() => decide('approve')}
          style={styles.flex}
          fullWidth
        />
      </View>
    </Card>
  );
}

export function ApprovalLine({ approval }: { approval: ApprovalView }) {
  const time = approval.decidedAt === null ? undefined : clockTime(approval.decidedAt);
  const takeover = approval.kind === 'takeover';
  if (approval.status === 'approved') {
    return (
      <StatusLine
        icon="checkmark.shield"
        label={takeover ? 'Taken over · done' : 'Approved'}
        tone="successForeground"
        trailing={time}
      />
    );
  }
  if (approval.status === 'denied') {
    return takeover ? (
      <StatusLine icon="xmark.circle" label="Takeover cancelled" tone="foregroundMuted" trailing={time} />
    ) : (
      <StatusLine icon="xmark.shield" label="Declined" tone="dangerForeground" trailing={time} />
    );
  }
  return <StatusLine icon="clock" label="Expired" tone="foregroundMuted" />;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  flex: { flex: 1, minWidth: 0 },
  what: { gap: 2 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 2 },
});
