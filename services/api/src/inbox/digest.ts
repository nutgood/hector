import { wallParts } from './delivery';

export interface DigestItem {
  id: string;
  title: string;
  kind: string;
  createdAt: Date;
}

const KIND_LABELS = new Map([
  ['job', 'Jobs'],
  ['watch', 'Watches'],
  ['heartbeat', 'Heartbeats'],
  ['approval', 'Approvals'],
  ['system', 'System'],
]);

export function renderDigest(items: DigestItem[], timezone: string, now: Date): { title: string; body: string } {
  return { title: `Digest · ${formatTitleDate(timezone, now)}`, body: renderBody(items, timezone) };
}

function formatTitleDate(timezone: string, date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${value('weekday')} ${value('month')} ${Number(value('day'))}, ${value('hour')}:${value('minute')}`;
}

function renderBody(items: DigestItem[], timezone: string): string {
  const groups = new Map<string, DigestItem[]>();
  for (const item of items) {
    const group = groups.get(item.kind);
    if (group === undefined) {
      groups.set(item.kind, [item]);
    } else {
      group.push(item);
    }
  }
  const sections: string[] = [];
  for (const kind of [...groups.keys()].sort()) {
    const group = groups.get(kind) ?? [];
    const lines = [...group]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((item) => `- [${item.title}](/inbox/${item.id}) · \`${formatClock(timezone, item.createdAt)}\``);
    sections.push(`**${labelFor(kind)}**\n\n${lines.join('\n')}`);
  }
  return sections.join('\n\n');
}

function labelFor(kind: string): string {
  const label = KIND_LABELS.get(kind);
  if (label !== undefined) {
    return label;
  }
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

function formatClock(timezone: string, date: Date): string {
  const wall = wallParts(timezone, date);
  return `${String(wall.hour).padStart(2, '0')}:${String(wall.minute).padStart(2, '0')}`;
}
