import type { ApprovalView, OutputChunk } from '@hector/client/live-tools';
import type { ApprovalStatus } from '@hector/protocol';
import { createContext, useContext } from 'react';

export type Decision = 'approve' | 'deny';

export interface TranscriptTools {
  outputs: Record<string, OutputChunk[]>;
  approvals: ApprovalView[];
  deciding: string | null;
  browserHost: string | null;
  decide: (id: string, decision: Decision) => void;
  settle: (id: string, status: ApprovalStatus) => void;
  openTakeover: (approval: ApprovalView) => void;
  sendText: (text: string) => void;
}

const noTools: TranscriptTools = {
  outputs: {},
  approvals: [],
  deciding: null,
  browserHost: null,
  decide: () => undefined,
  settle: () => undefined,
  openTakeover: () => undefined,
  sendText: () => undefined,
};

export const TranscriptToolsContext = createContext<TranscriptTools>(noTools);

export function useTranscriptTools(): TranscriptTools {
  return useContext(TranscriptToolsContext);
}

export function approvalForCall(tools: TranscriptTools, callId: string): ApprovalView | undefined {
  return tools.approvals.find((approval) => approval.callId === callId);
}
