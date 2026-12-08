import { decideApproval } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import { installRequestOf } from '@hector/client/integrations-api';
import { approvalViews } from '@hector/client/live-tools';
import { secretRequestOf } from '@hector/client/secrets-api';
import type { Approval, ApprovalStatus } from '@hector/protocol';
import { type ReactNode, useState } from 'react';
import { api } from '../../app-context';
import { Notice } from '../../components/ui/Notice';
import { useRootNavigation } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { publishDecision } from '../../state/thread-settings';
import { ApprovalCard } from '../threads/ApprovalCard';
import { InstallCard } from '../threads/InstallCard';
import { SecureCard } from '../threads/SecureCard';
import { TakeoverCard } from '../threads/TakeoverCard';
import type { Decision } from '../threads/transcript-tools';

export interface BlockingRequestProps {
  approval: Approval;
  onSettled: () => void;
}

export function BlockingRequest({ approval, onSettled }: BlockingRequestProps) {
  const navigation = useRootNavigation();
  const { runners, reloadApprovals } = useAppData();
  const [status, setStatus] = useState<ApprovalStatus>(approval.status);
  const [decidedAt, setDecidedAt] = useState<string | null>(approval.decidedAt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runner = runners.find((entry) => entry.id === approval.runnerId) ?? null;

  function settle(next: ApprovalStatus, at: string | null): void {
    setStatus(next);
    setDecidedAt(at ?? new Date().toISOString());
    reloadApprovals().catch(() => undefined);
    onSettled();
  }

  async function decide(decision: Decision): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const decided = await decideApproval(api, approval.id, decision);
      publishDecision(decided);
      settle(decided.status, decided.decidedAt);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const install = installRequestOf(approval);
  const secret = secretRequestOf(approval);
  let card: ReactNode;
  if (install !== null) {
    card = (
      <InstallCard
        request={install}
        status={status}
        decidedAt={decidedAt}
        cancelling={busy}
        onCancel={() => void decide('deny')}
        onSettled={(next) => settle(next, null)}
      />
    );
  } else if (secret !== null) {
    card = (
      <SecureCard
        approvalId={approval.id}
        request={secret}
        status={status}
        decidedAt={decidedAt}
        cancelling={busy}
        onCancel={() => void decide('deny')}
        onSettled={(next) => settle(next, null)}
      />
    );
  } else if (approval.kind === 'takeover') {
    card =
      status === 'pending' ? (
        <TakeoverCard
          reason={approval.reason}
          host={null}
          runnerName={runner?.name ?? null}
          busy={busy}
          onTakeOver={() => {
            if (runner !== null) {
              navigation.navigate('Takeover', {
                runnerId: runner.id,
                runnerName: runner.name,
                approvalId: approval.id,
                ...(approval.reason === null ? {} : { reason: approval.reason }),
              });
            } else {
              navigation.navigate('Thread', { threadId: approval.threadId });
            }
          }}
          onCancel={() => void decide('deny')}
        />
      ) : null;
  } else {
    const [view] = approvalViews(
      [{ ...approval, status, decidedAt }],
      [],
      runners.map((entry) => ({ id: entry.id, name: entry.name, kind: entry.kind })),
    );
    card =
      view === undefined || status !== 'pending' ? null : (
        <ApprovalCard approval={view} busy={busy} onDecide={(decision) => void decide(decision)} />
      );
  }
  return (
    <>
      {card}
      {error !== null ? <Notice message={error} /> : null}
    </>
  );
}
