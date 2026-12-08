import { clockTime } from '@hector/client/format';
import { type ApprovalView, approvalInputText } from '@hector/client/live-tools';
import { StyleSheet, View } from 'react-native';
import { Badge, Button, StatusDot, Text, useIsWide, useTheme } from '../ui';
import type { Decision } from './transcript-tools';

const TIER_LABELS: Record<number, string> = {
  1: 'read',
  2: 'write',
  3: 'external',
  4: 'shell',
};

function runnerLabel(approval: ApprovalView): string {
  if (approval.runner === null) {
    return 'control plane';
  }
  return `${approval.runner.name} · ${approval.runner.kind}`;
}

export interface ApprovalCardProps {
  approval: ApprovalView;
  busy: boolean;
  onDecide: (decision: Decision) => void;
}

export function ApprovalCard({ approval, busy, onDecide }: ApprovalCardProps) {
  const { c, space, border } = useTheme();
  const wide = useIsWide();
  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel={`Approval needed for ${approval.tool}`}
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
        <View style={[styles.row, { gap: space.sm }]}>
          <Text variant="label" tone="accent" style={styles.flex}>
            Approval needed
          </Text>
          {approval.tainted ? <Badge label="tainted" tone="danger" /> : null}
          <Badge label={`tier ${approval.tier} · ${TIER_LABELS[approval.tier] ?? 'tool'}`} />
        </View>
        <View style={{ gap: space.xxs }}>
          <Text variant="monoStrong" numberOfLines={1}>
            {approval.tool}
          </Text>
          <Text variant="meta" tone="ink3" numberOfLines={1}>
            {`on ${runnerLabel(approval)}`}
          </Text>
        </View>
        <View
          style={{
            backgroundColor: c.sunken,
            borderWidth: border.hairline,
            borderColor: c.line,
            paddingHorizontal: space.md,
            paddingVertical: space.sm + 2,
          }}
        >
          <Text variant="code" selectable>
            {approvalInputText(approval.tool, approval.input)}
          </Text>
        </View>
        {approval.tainted ? (
          <Text variant="meta" tone="ink2">
            This turn read web or file content, so Hector asks even with bypass on.
          </Text>
        ) : null}
      </View>
      <View
        style={[
          styles.row,
          {
            gap: space.sm,
            paddingHorizontal: space.lg,
            paddingBottom: space.lg,
          },
        ]}
      >
        <Button
          label="Approve"
          size="sm"
          loading={busy}
          disabled={busy}
          fill={!wide}
          style={wide ? styles.button : styles.flex}
          onPress={() => onDecide('approve')}
        />
        <Button
          label="Deny"
          size="sm"
          variant="danger"
          disabled={busy}
          fill={!wide}
          style={wide ? styles.button : styles.flex}
          onPress={() => onDecide('deny')}
        />
      </View>
    </View>
  );
}

export function ApprovalLine({ approval }: { approval: ApprovalView }) {
  const time = approval.decidedAt === null ? null : clockTime(approval.decidedAt);
  const takeover = approval.kind === 'takeover';
  if (approval.status === 'approved') {
    const label = takeover ? 'taken over · done' : 'approved';
    return <StatusDot label={time === null ? label : `${label} · ${time}`} tone="success" />;
  }
  if (approval.status === 'denied') {
    return <StatusDot label={takeover ? 'takeover cancelled' : 'denied'} tone={takeover ? 'ink3' : 'danger'} />;
  }
  return <StatusDot label="expired" tone="ink3" />;
}

const styles = StyleSheet.create({
  card: { width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  button: { minWidth: 120 },
});
