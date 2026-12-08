import type {
  ApprovalStatus,
  DiffLine,
  IntegrationFileDiff,
  IntegrationListItem,
  IntegrationPermissions,
  SecretKind,
} from '@hector/protocol';
import { compareVersions } from '@hector/protocol';

const TIER_LABELS: Record<number, string> = {
  1: 'read',
  2: 'write',
  3: 'external',
  4: 'shell/secrets',
};

export function tierLabel(tier: number): string {
  return TIER_LABELS[tier] ?? 'unknown';
}

export function tierTag(tier: number): string {
  return `tier ${tier} · ${tierLabel(tier)}`;
}

export interface SummaryDetails {
  description: string;
  tools: Record<string, string>;
  secrets: Record<string, string>;
}

const TOOL_LINE = /^- ([a-z0-9][a-z0-9_-]*): [^(]* \(tier \d\)\. ?(.*)$/;
const SECRET_LINE = /^- ([a-z0-9][a-z0-9_-]*) \([^)]*\): ?(.*)$/;

export function summaryDetails(summary: string): SummaryDetails {
  const [head = '', ...rest] = summary.split('\n');
  const colon = head.indexOf(': ');
  const description = [colon === -1 ? head : head.slice(colon + 2)];
  const tools: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  let section: 'head' | 'tools' | 'hosts' | 'secrets' = 'head';
  let lastTool: string | null = null;
  for (const line of rest) {
    if (section === 'head' && line === 'Tools:') {
      section = 'tools';
    } else if (section === 'head') {
      description.push(line);
    } else if (line.startsWith('Sends requests only to:')) {
      section = 'hosts';
    } else if (line === 'Uses your secrets:') {
      section = 'secrets';
    } else if (section === 'tools') {
      const match = TOOL_LINE.exec(line);
      if (match?.[1] !== undefined) {
        lastTool = match[1];
        tools[lastTool] = match[2] ?? '';
      } else if (lastTool !== null) {
        tools[lastTool] = `${tools[lastTool] ?? ''}\n${line}`;
      }
    } else if (section === 'secrets') {
      const match = SECRET_LINE.exec(line);
      if (match?.[1] !== undefined) {
        secrets[match[1]] = match[2] ?? '';
      }
    }
  }
  return { description: description.join('\n').trim(), tools, secrets };
}

export type ToolChange = 'new' | 'raised' | null;

export interface ToolPermission {
  name: string;
  tier: number;
  change: ToolChange;
  fromTier: number | null;
  description: string | null;
}

export interface HostPermission {
  host: string;
  isNew: boolean;
}

export interface SecretPermission {
  name: string;
  kind: SecretKind;
  isNew: boolean;
  purpose: string | null;
}

export interface PermissionView {
  tools: ToolPermission[];
  hosts: HostPermission[];
  secrets: SecretPermission[];
  removed: { tools: string[]; hosts: string[]; secrets: string[] };
}

export function permissionView(
  next: IntegrationPermissions,
  installed: IntegrationPermissions | null,
  details: SummaryDetails | null = null,
): PermissionView {
  const tiers = new Map(installed?.tools.map((tool) => [tool.name, tool.tier]) ?? []);
  const hosts = new Set(installed?.allowedHosts ?? []);
  const secretKinds = new Map(installed?.secrets.map((secret) => [secret.name, secret.kind]) ?? []);
  const compare = installed !== null;
  const nextTools = new Set(next.tools.map((tool) => tool.name));
  const nextHosts = new Set(next.allowedHosts);
  const nextSecrets = new Set(next.secrets.map((secret) => secret.name));
  return {
    tools: next.tools.map((tool) => {
      const before = tiers.get(tool.name);
      const change: ToolChange = !compare ? null : before === undefined ? 'new' : tool.tier > before ? 'raised' : null;
      return {
        name: tool.name,
        tier: tool.tier,
        change,
        fromTier: change === 'raised' ? (before ?? null) : null,
        description: details?.tools[tool.name] ?? null,
      };
    }),
    hosts: next.allowedHosts.map((host) => ({ host, isNew: compare && !hosts.has(host) })),
    secrets: next.secrets.map((secret) => ({
      name: secret.name,
      kind: secret.kind,
      isNew: compare && secretKinds.get(secret.name) !== secret.kind,
      purpose: details?.secrets[secret.name] ?? null,
    })),
    removed: {
      tools: installed?.tools.map((tool) => tool.name).filter((name) => !nextTools.has(name)) ?? [],
      hosts: installed?.allowedHosts.filter((host) => !nextHosts.has(host)) ?? [],
      secrets: installed?.secrets.map((secret) => secret.name).filter((name) => !nextSecrets.has(name)) ?? [],
    },
  };
}

function counted(count: number, one: string, many: string): string | null {
  if (count === 0) return null;
  return `${count} ${count === 1 ? one : many}`;
}

export function addedText(view: PermissionView): string | null {
  const parts = [
    counted(view.tools.filter((tool) => tool.change === 'new').length, 'tool', 'tools'),
    counted(view.tools.filter((tool) => tool.change === 'raised').length, 'higher tier', 'higher tiers'),
    counted(view.hosts.filter((host) => host.isNew).length, 'host', 'hosts'),
    counted(view.secrets.filter((secret) => secret.isNew).length, 'secret', 'secrets'),
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : `adds ${parts.join(' · ')}`;
}

export function toolsCount(count: number): string {
  return `${count} ${count === 1 ? 'tool' : 'tools'}`;
}

export function permissionLine(permissions: IntegrationPermissions): string {
  return [toolsCount(permissions.tools.length), ...permissions.allowedHosts].join(' · ');
}

export interface IntegrationGroups {
  installed: IntegrationListItem[];
  drafts: IntegrationListItem[];
  household: IntegrationListItem[];
  catalog: IntegrationListItem[];
}

export function groupIntegrations(items: IntegrationListItem[]): IntegrationGroups {
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name));
  const available = sorted.filter((item) => item.installed === null);
  return {
    installed: sorted.filter((item) => item.installed !== null),
    drafts: available.filter((item) => item.source === 'own'),
    household: available.filter((item) => item.source === 'household'),
    catalog: available.filter((item) => item.source === 'catalog'),
  };
}

export function hasUpdate(item: IntegrationListItem): boolean {
  return item.installed !== null && compareVersions(item.latest.version, item.installed.version) > 0;
}

export type VersionAction = 'install' | 'update' | 'rollback';

export function versionAction(version: string, versionId: string, item: IntegrationListItem): VersionAction | null {
  if (item.installed === null) return 'install';
  if (item.installed.versionId === versionId) return null;
  return compareVersions(version, item.installed.version) < 0 ? 'rollback' : 'update';
}

export function versionActionLabel(action: VersionAction, version: string): string {
  return action === 'rollback' ? `Roll back to ${version}` : `Install ${version}`;
}

export interface UninstallCopy {
  title: string;
  action: string;
  body: string;
}

export function uninstallCopy(item: IntegrationListItem, versionCount: number | null): UninstallCopy {
  if (item.source === 'own') {
    const versions =
      versionCount === null
        ? 'every version'
        : versionCount === 1
          ? 'its only version'
          : `all ${versionCount} versions`;
    const shared = item.published ? ' Household members who installed it lose it too.' : '';
    return {
      title: `Delete ${item.name}`,
      action: 'Delete integration',
      body: `Deletes ${item.name} and ${versions}. Its tools stop working right away.${shared} Your secrets stay in the vault.`,
    };
  }
  return {
    title: `Uninstall ${item.name}`,
    action: 'Uninstall',
    body: `Removes ${item.name} from your tools. The household copy stays, and your secrets stay in the vault. You can install it again any time.`,
  };
}

export function resolvedInstallLabel(status: ApprovalStatus, name: string, version: string): string {
  if (status === 'approved') return `installed · ${name} ${version}`;
  if (status === 'denied') return 'install cancelled';
  return 'install request expired';
}

export type DiffSign = '+' | '-' | ' ';

export type DiffRow =
  | { kind: 'line'; op: DiffLine['op']; sign: DiffSign; text: string; oldNo: number | null; newNo: number | null }
  | { kind: 'gap'; count: number };

export function diffSign(op: DiffLine['op']): DiffSign {
  return op === 'add' ? '+' : op === 'del' ? '-' : ' ';
}

export function diffRows(lines: DiffLine[], context = 3): DiffRow[] {
  let oldNo = 0;
  let newNo = 0;
  const numbered = lines.map((line) => {
    if (line.op !== 'add') oldNo += 1;
    if (line.op !== 'del') newNo += 1;
    return {
      kind: 'line' as const,
      op: line.op,
      sign: diffSign(line.op),
      text: line.text,
      oldNo: line.op === 'add' ? null : oldNo,
      newNo: line.op === 'del' ? null : newNo,
    };
  });
  const keep = numbered.map((line) => line.op !== 'same');
  numbered.forEach((line, index) => {
    if (line.op === 'same') return;
    for (
      let offset = Math.max(0, index - context);
      offset <= Math.min(numbered.length - 1, index + context);
      offset++
    ) {
      keep[offset] = true;
    }
  });
  const rows: DiffRow[] = [];
  let hidden: DiffRow[] = [];
  const flush = () => {
    if (hidden.length === 1) rows.push(...hidden);
    if (hidden.length > 1) rows.push({ kind: 'gap', count: hidden.length });
    hidden = [];
  };
  numbered.forEach((line, index) => {
    if (keep[index]) {
      flush();
      rows.push(line);
    } else {
      hidden.push(line);
    }
  });
  flush();
  return rows;
}

export function diffStats(files: IntegrationFileDiff[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const file of files) {
    for (const line of file.lines) {
      if (line.op === 'add') added += 1;
      if (line.op === 'del') removed += 1;
    }
  }
  return { added, removed };
}

export function fileStatusLabel(status: IntegrationFileDiff['status']): string {
  return status === 'added' ? 'new file' : status === 'removed' ? 'deleted' : 'modified';
}
