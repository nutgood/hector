import { installRequestOf } from '@hector/client/integrations-api';
import { commandOf, exitCodeOf, isWebTool, shellChunks, webSources } from '@hector/client/live-tools';
import { secretRequestOf } from '@hector/client/secrets-api';
import type { Segment } from '@hector/client/tool-parts';
import { toolErrorText } from '@hector/client/tool-parts';
import { View } from 'react-native';
import { Rule, useTheme } from '../ui';
import { ApprovalCard, ApprovalLine } from './approval-card';
import { useBrowserChat } from './browser-chat';
import { InstallCard } from './install-card';
import { SecureCard } from './secure-card';
import { TakeoverCard } from './takeover-card';
import { TerminalPanel } from './terminal-panel';
import { ToolGroup, ToolRow } from './tool-row';
import { approvalForCall, type TranscriptTools, useTranscriptTools } from './transcript-tools';
import { SourceRows } from './web-sources';

type ToolSegment = Extract<Segment, { kind: 'tool' }>;

export function needsOwnBlock(segment: ToolSegment, tools: TranscriptTools): boolean {
  const name = segment.call.name;
  return name === 'shell_run' || isWebTool(name) || approvalForCall(tools, segment.call.id) !== undefined;
}

function WebCall({ segment, pending }: { segment: ToolSegment; pending: boolean }) {
  const { c, border } = useTheme();
  const sources =
    segment.result === null || segment.result.isError ? [] : webSources(segment.call.name, segment.result.output);
  return (
    <View style={{ borderWidth: border.hairline, borderColor: c.line }}>
      <ToolRow segment={segment} pending={pending} />
      {sources.length > 0 ? (
        <>
          <Rule />
          <SourceRows sources={sources} />
        </>
      ) : null}
    </View>
  );
}

export function CallBlock({ segment, pending }: { segment: ToolSegment; pending: boolean }) {
  const { space } = useTheme();
  const tools = useTranscriptTools();
  const browser = useBrowserChat();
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
  if (waiting) {
    body = null;
  } else if (call.name === 'shell_run' && command !== null && !refused) {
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
  } else if (isWebTool(call.name)) {
    body = <WebCall segment={segment} pending={pending} />;
  } else {
    body = <ToolGroup segments={[segment]} pending={pending} />;
  }

  return (
    <View style={{ gap: space.sm }}>
      {approval !== undefined && waiting && approval.kind === 'takeover' ? (
        <TakeoverCard
          reason={approval.reason}
          host={browser.host}
          runnerName={approval.runner?.name ?? null}
          busy={tools.deciding === approval.id}
          onTakeOver={() => browser.openTakeover(approval)}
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
