import { decideApproval } from '@hector/client/approvals-api';
import { listRunners } from '@hector/client/runners-api';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { api } from '~/api';
import { AppRouteModal, useCloseAppModal } from '~/components/AppRouteModal';
import { BrowserLiveView, type LiveTakeover } from '~/components/live/BrowserLiveView';
import { useBrowserLive } from '~/hooks/useBrowserLive';
import { useResource } from '~/hooks/useResource';
import { attempt, notifySuccess } from '~/lib/notify';
import { parseLiveViewSearch } from '~/live-view';

export const Route = createFileRoute('/_app/runners/$id/live')({
  validateSearch: parseLiveViewSearch,
  component: LiveViewPage,
});

function LiveViewPage() {
  const { id } = Route.useParams();
  const search = Route.useSearch();
  const close = useCloseAppModal();
  const runners = useResource(() => listRunners(api), []);
  const live = useBrowserLive(id);
  const [busy, setBusy] = useState(false);
  const runnerName = runners.data?.items.find((runner) => runner.id === id)?.name ?? 'Runner';
  const takeover: LiveTakeover | null =
    search.takeover === undefined
      ? null
      : { approvalId: search.takeover, reason: search.reason ?? null, host: search.host ?? null };

  const resolve = async (decision: 'approve' | 'deny') => {
    if (takeover === null) {
      close();
      return;
    }
    setBusy(true);
    const done = await attempt('Could not hand the browser back', () =>
      decideApproval(api, takeover.approvalId, decision),
    );
    setBusy(false);
    if (done !== undefined) {
      if (decision === 'approve') notifySuccess('Browser handed back', 'Hector carries on from here.');
      close();
    }
  };

  return (
    <AppRouteModal label={takeover === null ? 'Live view' : 'Take over the browser'} className="sm:max-w-[84rem]">
      <BrowserLiveView
        state={live.state}
        send={live.send}
        onReconnect={live.reconnect}
        runnerName={runnerName}
        takeover={takeover}
        busy={busy}
        onDone={() => void resolve('approve')}
        onCancel={() => void resolve('deny')}
      />
    </AppRouteModal>
  );
}
