import type { InboxItem } from '@hector/protocol';
import {
  BellRingIcon,
  CalendarClockIcon,
  CompassIcon,
  EyeIcon,
  HeartPulseIcon,
  InfoIcon,
  KeyRoundIcon,
  type LucideIcon,
  MousePointerClickIcon,
  NewspaperIcon,
  PackagePlusIcon,
  ShieldQuestionIcon,
} from 'lucide-react';

const KIND_ICONS: Record<InboxItem['kind'], LucideIcon> = {
  job: CalendarClockIcon,
  watch: EyeIcon,
  heartbeat: HeartPulseIcon,
  approval: ShieldQuestionIcon,
  system: InfoIcon,
  digest: NewspaperIcon,
  pursuit: CompassIcon,
};

export function inboxKindIcon(item: Pick<InboxItem, 'kind' | 'approvalKind'>): LucideIcon {
  if (item.kind === 'approval') {
    if (item.approvalKind === 'secret') return KeyRoundIcon;
    if (item.approvalKind === 'install') return PackagePlusIcon;
    if (item.approvalKind === 'takeover') return MousePointerClickIcon;
  }
  return KIND_ICONS[item.kind];
}

export const NEEDS_YOU_ICON = BellRingIcon;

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
