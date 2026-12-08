import { decideApproval, listApprovals } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import { type ApprovalView, approvalViews } from '@hector/client/live-tools';
import type { ApprovalStatus } from '@hector/protocol';
import { useRouter } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { api } from '~/api';
import { useAppData } from '~/app-data';
import { ApprovalCard, ApprovalLine, showsApprovalCard } from '~/chat/Cards';
import { useChatData } from '~/chat/chat-data';
import type { Decision } from '~/chat/transcript-context';
import { liveViewLink } from '~/live-view';
import { Skeleton } from '../ui/skeleton';
import { toastManager } from '../ui/toast';

type Loaded = { state: 'loading' } | { state: 'missing' } | { state: 'ready'; view: ApprovalView };

function useApprovalView(approvalId: string): [Loaded, (update: (view: ApprovalView) => ApprovalView) => void] {
  const runners = useChatData((state) => state.runners);
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });

  useEffect(() => {
    let live = true;
    listApprovals(api).then(
      (approvals) => {
        if (!live) return;
        const approval = approvals.find((item) => item.id === approvalId);
        const refs = runners.map((runner) => ({ id: runner.id, name: runner.name, kind: runner.kind }));
        const view = approval === undefined ? undefined : approvalViews([approval], [], refs)[0];
        setLoaded(view === undefined ? { state: 'missing' } : { state: 'ready', view });
      },
      () => {
        if (live) setLoaded({ state: 'missing' });
      },
    );
    return () => {
      live = false;
    };
  }, [approvalId, runners]);

  const update = (change: (view: ApprovalView) => ApprovalView) =>
    setLoaded((current) => (current.state === 'ready' ? { state: 'ready', view: change(current.view) } : current));
  return [loaded, update];
}

export function InboxBlocker({ approvalId }: { approvalId: string }) {
  const router = useRouter();
  const reloadUnread = useAppData((state) => state.reloadUnread);
  const [loaded, update] = useApprovalView(approvalId);
  const [deciding, setDeciding] = useState(false);

  const settle = (status: ApprovalStatus, decidedAt: string | null) => {
    update((view) => ({ ...view, status, decidedAt }));
    reloadUnread().catch(() => undefined);
  };

  const decide = async (decision: Decision): Promise<void> => {
    setDeciding(true);
    try {
      const approval = await decideApproval(api, approvalId, decision);
      settle(approval.status, approval.decidedAt);
    } catch (cause) {
      toastManager.add({ type: 'error', title: 'Could not answer the request', description: errorText(cause) });
    } finally {
      setDeciding(false);
    }
  };

  if (loaded.state === 'loading') {
    return <Skeleton className="h-28 w-full rounded-xl" />;
  }
  if (loaded.state === 'missing') {
    return (
      <p className="rounded-xl border border-border/60 bg-card px-4 py-3 text-sm text-muted-foreground">
        This request is no longer open. The thread has the details.
      </p>
    );
  }

  const { view } = loaded;
  const runnerId = view.runner?.id ?? null;
  const card = (
    <ApprovalCard
      approval={view}
      deciding={deciding}
      browserHost={null}
      runnerName={null}
      onDecide={(decision) => void decide(decision)}
      onSettled={(status) => settle(status, new Date().toISOString())}
      onTakeOver={() => {
        if (runnerId !== null) {
          void router.navigate(liveViewLink(runnerId, { approvalId: view.id, reason: view.reason, host: null }));
        }
      }}
    />
  );

  return !showsApprovalCard(view) ? (
    <div className="rounded-xl border border-border/60 bg-card py-2">
      <ApprovalLine approval={view} />
    </div>
  ) : view.kind === 'tool' ? (
    <div className="rounded-xl border border-border/60 bg-card px-2 py-1.5">{card}</div>
  ) : (
    card
  );
}
