import type { InboxItem } from '@hector/protocol';
import type { AppSymbolName } from '../../components/ui/AppSymbol';

const KIND_ICONS: Record<InboxItem['kind'], AppSymbolName> = {
  job: 'calendar.badge.clock',
  watch: 'eye',
  heartbeat: 'heart.text.square',
  approval: 'checkmark.shield',
  system: 'info.circle',
  digest: 'newspaper',
  pursuit: 'scope',
};

export function inboxKindIcon(item: Pick<InboxItem, 'kind' | 'approvalKind'>): AppSymbolName {
  if (item.kind === 'approval') {
    if (item.approvalKind === 'secret') return 'key';
    if (item.approvalKind === 'install') return 'shippingbox';
    if (item.approvalKind === 'takeover') return 'hand.tap';
  }
  return KIND_ICONS[item.kind];
}

const KIND_TITLES: Record<string, string> = {
  job: 'Job',
  watch: 'Watch',
  heartbeat: 'Heartbeat',
  approval: 'Approval',
  system: 'System',
  digest: 'Digest',
  pursuit: 'Pursuit',
  takeover: 'Takeover',
  install: 'Install',
  credential: 'Credential',
};

export function kindTitle(kind: string): string {
  return KIND_TITLES[kind] ?? kind;
}
