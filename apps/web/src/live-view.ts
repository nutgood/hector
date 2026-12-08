import { IdParam } from '@hector/protocol';

export const LIVE_VIEW_ROUTE = '/runners/$id/live';

export type LiveViewSearch = { takeover?: string; reason?: string; host?: string };

function text(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined;
}

export function parseLiveViewSearch(search: Record<string, unknown>): LiveViewSearch {
  const takeover = IdParam.safeParse({ id: search.takeover }).success ? text(search.takeover, 64) : undefined;
  const reason = text(search.reason, 300);
  const host = text(search.host, 253);
  return {
    ...(takeover === undefined ? {} : { takeover }),
    ...(reason === undefined ? {} : { reason }),
    ...(host === undefined ? {} : { host }),
  };
}

export function liveViewLink(
  runnerId: string,
  takeover?: { approvalId: string; reason: string | null; host: string | null },
): { to: typeof LIVE_VIEW_ROUTE; params: { id: string }; search: LiveViewSearch } {
  const search: LiveViewSearch =
    takeover === undefined
      ? {}
      : {
          takeover: takeover.approvalId,
          ...(takeover.reason === null ? {} : { reason: takeover.reason }),
          ...(takeover.host === null ? {} : { host: takeover.host }),
        };
  return { to: LIVE_VIEW_ROUTE, params: { id: runnerId }, search };
}
