import { installRequestOf } from '@hector/client/integrations-api';
import { commandOf, exitCodeOf, isWebTool, shellChunks } from '@hector/client/live-tools';
import { secretRequestOf } from '@hector/client/secrets-api';
import { toolErrorText } from '@hector/client/tool-parts';
import { StyleSheet, View } from 'react-native';
import { ApprovalCard, ApprovalLine } from './ApprovalCard';
import { InstallCard } from './InstallCard';
import { SecureCard } from './SecureCard';
import { TakeoverCard } from './TakeoverCard';
import { TerminalPanel } from './TerminalPanel';
import { ToolRow, type ToolSegment } from './ToolRow';
import { approvalForCall, type TranscriptTools, useTranscriptTools } from './transcript-tools';

export function needsOwnBlock(segment: ToolSegment, tools: TranscriptTools): boolean {
  const name = segment.call.name;
  return name === 'shell_run' || isWebTool(name) || approvalForCall(tools, segment.call.id) !== undefined;
}

export function CallBlock({ segment, pending }: { segment: ToolSegment; pending: boolean }) {
  const tools = useTranscriptTools();
  const { call, result } = segment;
  const approval = approvalForCall(tools, call.id);
  const waiting = approval?.status === 'pending';
  const refused = approval?.status === 'denied' || approval?.status === 'expired';
  const command = commandOf(call.input);
  const secretRequest = approval === undefined ? null : secretRequestOf(approval);
  const installRequest = approval === undefined ? null : installRequestOf(approval);

  if (approval !== undefined && secretRequest !== null) {
    return (
      <SecureCard
        approvalId={approval.id}
        request={secretRequest}
        status={approval.status}
        decidedAt={approval.decidedAt}
        cancelling={tools.deciding === approval.id}
        onCancel={() => tools.decide(approval.id, 'deny')}
        onSettled={(status) => tools.settle(approval.id, status)}
      />
    );
  }

  if (approval !== undefined && installRequest !== null) {
    return (
      <InstallCard
        request={installRequest}
        status={approval.status}
        decidedAt={approval.decidedAt}
        cancelling={tools.deciding === approval.id}
        onCancel={() => tools.decide(approval.id, 'deny')}
        onSettled={(status) => tools.settle(approval.id, status)}
      />
    );
  }

  let body = null;
  if (!waiting && call.name === 'shell_run' && command !== null && !refused) {
    const live = tools.outputs[call.id];
    const chunks = live !== undefined && live.length > 0 ? live : result === null ? [] : shellChunks(result.output);
    body = (
      <TerminalPanel
        command={command}
        chunks={chunks}
        exitCode={result === null ? null : exitCodeOf(result.output)}
        running={pending && result === null}
        failure={toolErrorText(result)}
        runnerName={approval?.runner?.name ?? null}
      />
    );
  } else if (!waiting) {
    body = <ToolRow segment={segment} pending={pending} />;
  }

  return (
    <View style={styles.block}>
      {approval !== undefined && waiting && approval.kind === 'takeover' ? (
        <TakeoverCard
          reason={approval.reason}
          host={tools.browserHost}
          runnerName={approval.runner?.name ?? null}
          busy={tools.deciding === approval.id}
          onTakeOver={() => tools.openTakeover(approval)}
          onCancel={() => tools.decide(approval.id, 'deny')}
        />
      ) : null}
      {approval !== undefined && waiting && approval.kind !== 'takeover' ? (
        <ApprovalCard
          approval={approval}
          busy={tools.deciding === approval.id}
          onDecide={(decision) => tools.decide(approval.id, decision)}
        />
      ) : null}
      {approval !== undefined && !waiting ? <ApprovalLine approval={approval} /> : null}
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 8 },
});
