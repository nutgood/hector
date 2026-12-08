import { dateTime } from '@hector/client/format';
import {
  authorText,
  diffStats,
  groupIntegrations,
  hasUpdate,
  permissionView,
  releasePermissions,
  rowDetail,
  shownRelease,
  tierLabel,
  uninstallCopy,
  updateSummary,
  updateView,
  versionAction,
  versionActionLabel,
  versionAuthor,
} from '@hector/client/integration-format';
import {
  installIntegration,
  integrationDiff,
  listIntegrations,
  listIntegrationVersions,
  uninstallIntegration,
  updateIntegration,
} from '@hector/client/integrations-api';
import type { IntegrationListItem, IntegrationVersion } from '@hector/protocol';
import { BlocksIcon, GlobeIcon, KeyRoundIcon, PackageIcon, WrenchIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, notifySuccess } from '~/lib/notify';
import { cn } from '~/lib/utils';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Switch } from '../ui/switch';
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog';
import { FileDiff } from './DiffView';
import {
  MonoText,
  SettingsEmptyRow,
  SettingsLoadingRows,
  SettingsNotice,
  SettingsPageContainer,
  SettingsSection,
} from './SettingsLayout';
import { SettingsSplit, SplitDetailHeader, SplitDetailHeading, SplitDetailRow, SplitListRow } from './SettingsSplit';

const GROUP_LABELS = { installed: 'Installed', drafts: 'Drafts', household: 'Household', catalog: 'Catalog' } as const;

function tierVariant(tier: number): 'secondary' | 'info' | 'warning' | 'error' {
  return tier <= 1 ? 'secondary' : tier === 2 ? 'info' : tier === 3 ? 'warning' : 'error';
}

function Permissions({ item }: { item: IntegrationListItem }) {
  const release = shownRelease(item);
  const view = permissionView(releasePermissions(release), null);
  return (
    <>
      <SplitDetailHeading>Permissions</SplitDetailHeading>
      <PermissionGroup icon={<WrenchIcon />} label="Tools" empty="No tools">
        {view.tools.map((tool) => (
          <li key={tool.name} className="flex items-center gap-2">
            <MonoText className="min-w-0 flex-1 truncate">{tool.name}</MonoText>
            <Badge variant={tierVariant(tool.tier)}>
              tier {tool.tier} · {tierLabel(tool.tier)}
            </Badge>
          </li>
        ))}
      </PermissionGroup>
      <PermissionGroup icon={<GlobeIcon />} label="Hosts" empty="No network access">
        {view.hosts.map((host) => (
          <li key={host.host}>
            <MonoText>{host.host}</MonoText>
          </li>
        ))}
      </PermissionGroup>
      <PermissionGroup icon={<KeyRoundIcon />} label="Secrets" empty="No secrets">
        {view.secrets.map((secret) => (
          <li key={secret.name} className="flex items-center gap-2">
            <MonoText className="min-w-0 flex-1 truncate">{secret.name}</MonoText>
            <span className="text-xs text-muted-foreground">{secret.kind.replace('_', ' ')}</span>
          </li>
        ))}
      </PermissionGroup>
    </>
  );
}

function PermissionGroup({
  icon,
  label,
  empty,
  children,
}: {
  icon: ReactNode;
  label: string;
  empty: string;
  children: ReactNode[];
}) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 px-4 py-2.5 text-sm">
      <div className="flex items-center gap-2 self-start text-xs font-medium text-muted-foreground [&_svg]:size-3.5">
        {icon}
        {label}
      </div>
      {children.length === 0 ? (
        <span className="text-xs text-muted-foreground">{empty}</span>
      ) : (
        <ul className="space-y-1.5">{children}</ul>
      )}
    </div>
  );
}

function VersionChanges({
  item,
  versions,
  selected,
  busy,
  onInstall,
}: {
  item: IntegrationListItem;
  versions: IntegrationVersion[];
  selected: IntegrationVersion;
  busy: boolean;
  onInstall: (version: IntegrationVersion) => void;
}) {
  const installedId = item.installed?.versionId;
  const from = installedId !== undefined && installedId !== selected.id ? installedId : undefined;
  const diff = useResource(() => integrationDiff(api, item.name, selected.id, from), [item.name, selected.id, from]);
  const base = diff.data === null ? undefined : versions.find((version) => version.id === diff.data?.fromVersionId);
  const stats = diff.data === null ? null : diffStats(diff.data.files);
  const action = versionAction(selected.version, selected.id, item);
  return (
    <div className="space-y-3 border-t border-border/50 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-xs text-foreground">
            {diff.data === null
              ? ' '
              : base === undefined
                ? `${selected.version} · first version, every file is new`
                : `${selected.version} vs ${base.version}${base.id === installedId ? ' (installed)' : ''}`}
          </div>
          <div className="text-xs text-muted-foreground">
            {stats === null || diff.data === null
              ? ' '
              : `${diff.data.files.length} ${diff.data.files.length === 1 ? 'file' : 'files'} · +${stats.added} −${stats.removed}`}
          </div>
        </div>
        {action === null ? null : (
          <Button
            size="sm"
            variant={action === 'rollback' ? 'outline' : 'default'}
            disabled={busy}
            onClick={() => onInstall(selected)}
          >
            {busy ? <Spinner size="sm" /> : null}
            {versionActionLabel(action, selected.version)}
          </Button>
        )}
      </div>
      {diff.error !== null ? (
        <SettingsNotice tone="error">{diff.error}</SettingsNotice>
      ) : diff.data === null ? (
        <div className="flex justify-center py-4">
          <Spinner />
        </div>
      ) : diff.data.files.length === 0 ? (
        <p className="text-xs text-muted-foreground">No file changes.</p>
      ) : (
        <div className="space-y-2">
          {diff.data.files.map((file) => (
            <FileDiff key={file.path} file={file} />
          ))}
        </div>
      )}
    </div>
  );
}

function IntegrationDetail({
  item,
  onChanged,
  onRemoved,
  confirm,
}: {
  item: IntegrationListItem;
  onChanged: (item: IntegrationListItem) => void;
  onRemoved: () => void;
  confirm: (request: ConfirmRequest) => void;
}) {
  const versions = useResource(() => listIntegrationVersions(api, item.name), [item.name]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = versions.data ?? [];
  const selected = list.find((version) => version.id === selectedId) ?? list[0] ?? null;
  const release = shownRelease(item);
  const own = item.source === 'own';
  const update = updateView(item);

  const run = async (failure: string, work: () => Promise<IntegrationListItem>, done: string) => {
    setBusy(true);
    const next = await attempt(failure, work);
    setBusy(false);
    if (next !== undefined) {
      onChanged(next);
      notifySuccess(done, `${next.name} ${shownRelease(next).version}`);
      void versions.reload();
    }
  };

  const install = (version: IntegrationVersion | null) =>
    void run(
      'Could not install the integration',
      () => installIntegration(api, item.name, version?.id ?? item.latest.versionId ?? undefined),
      item.installed === null ? 'Installed' : 'Version changed',
    );

  const remove = () => {
    const copy = uninstallCopy(item, versions.data?.length ?? null);
    confirm({
      title: `${copy.title}?`,
      description: copy.body,
      confirmLabel: copy.action,
      run: () =>
        attempt('Could not remove the integration', async () => {
          await uninstallIntegration(api, item.name);
          onRemoved();
        }),
    });
  };

  return (
    <div>
      <SplitDetailHeader
        icon={<BlocksIcon className="size-5 text-muted-foreground" />}
        title={
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate font-mono">{item.name}</span>
            <span className="text-xs font-normal text-muted-foreground">{release.version}</span>
          </span>
        }
        actions={
          item.installed === null ? null : (
            <Switch
              aria-label="Integration enabled"
              checked={item.installed.enabled}
              disabled={busy}
              onCheckedChange={(enabled) =>
                void run(
                  'Could not update the integration',
                  () => updateIntegration(api, item.name, { enabled }),
                  enabled ? 'Enabled' : 'Disabled',
                )
              }
            />
          )
        }
      />
      <p className="px-4 pb-3 text-sm text-muted-foreground">{release.description}</p>
      <SplitDetailRow
        title="Status"
        description={
          item.installed === null
            ? `Not installed · ${authorText(item)}`
            : `${item.installed.enabled ? 'Installed' : 'Installed, disabled'} · ${authorText(item)}`
        }
        control={
          item.installed === null ? (
            <Button size="sm" disabled={busy} onClick={() => install(null)}>
              {busy ? <Spinner size="sm" /> : null}
              Install {item.latest.version}
            </Button>
          ) : null
        }
      />
      {update !== null && hasUpdate(item) ? (
        <SplitDetailRow
          title={
            <span className="flex items-center gap-2">
              {item.latest.version} available <Badge variant="info">Update</Badge>
            </span>
          }
          description={updateSummary(update)}
          control={
            <Button
              size="sm"
              disabled={busy}
              onClick={() => install(list.find((version) => version.id === item.latest.versionId) ?? null)}
            >
              Update to {item.latest.version}
            </Button>
          }
        />
      ) : null}
      {own ? (
        <SplitDetailRow
          title="Publish to household"
          description="Members can install it. They get your updates after approving them."
          control={
            <Switch
              aria-label="Publish to household"
              checked={item.published}
              disabled={busy}
              onCheckedChange={(published) =>
                void run(
                  'Could not change publishing',
                  () => updateIntegration(api, item.name, { published }),
                  published ? 'Published' : 'Unpublished',
                )
              }
            />
          }
        />
      ) : null}
      <Permissions item={item} />
      <SplitDetailHeading>Versions</SplitDetailHeading>
      {versions.data === null ? (
        <div className="px-4 py-3">
          <Spinner />
        </div>
      ) : (
        <div className="px-2 pb-1">
          {list.map((version) => (
            <button
              key={version.id}
              type="button"
              onClick={() => setSelectedId(version.id)}
              aria-pressed={selected?.id === version.id}
              className={cn(
                'flex w-full items-center gap-3 rounded-lg px-2 py-2 text-start text-sm transition-colors',
                selected?.id === version.id ? 'bg-accent/70' : 'hover:bg-accent/40',
              )}
            >
              <span className="w-14 shrink-0 font-mono text-xs">{version.version}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={version.summary}>
                {versionAuthor(version.createdBy, item)}
              </span>
              <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:inline">
                {dateTime(version.createdAt)}
              </span>
              {version.id === item.installed?.versionId ? <Badge variant="success">Installed</Badge> : null}
            </button>
          ))}
        </div>
      )}
      {selected === null ? null : (
        <VersionChanges
          item={item}
          versions={list}
          selected={selected}
          busy={busy}
          onInstall={(version) => install(version)}
        />
      )}
      {item.installed !== null || own ? (
        <div className="flex border-t border-border/50 px-4 py-3">
          <Button size="sm" variant="ghost-destructive" onClick={remove}>
            {uninstallCopy(item, null).action}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ListGroupHeading({ children }: { children: ReactNode }) {
  return <div className="bg-muted/20 px-4 pt-3 pb-1.5 text-xs font-medium text-muted-foreground">{children}</div>;
}

export function IntegrationsSettings({
  selectedName,
  onSelect,
}: {
  selectedName: string | undefined;
  onSelect: (name: string | undefined) => void;
}) {
  const integrations = useResource(() => listIntegrations(api), []);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const items = integrations.data ?? [];
  const groups = groupIntegrations(items);
  const ordered = [...groups.installed, ...groups.drafts, ...groups.household, ...groups.catalog];
  const current = items.find((item) => item.name === selectedName) ?? ordered[0] ?? null;

  return (
    <SettingsPageContainer width="wide">
      <SettingsSection
        title="Integrations"
        variant="plain"
        description="Services Hector can use for you. Each runs in its own sandbox, reaches only the hosts it lists and asks before it is installed."
      >
        {integrations.data === null ? (
          integrations.error === null ? (
            <SettingsLoadingRows rows={4} />
          ) : (
            <SettingsNotice tone="error">{integrations.error}</SettingsNotice>
          )
        ) : items.length === 0 ? (
          <SettingsEmptyRow>
            Nothing to install yet. Ask Hector to build an integration for a service you use.
          </SettingsEmptyRow>
        ) : (
          <SettingsSplit
            detailOpen={selectedName !== undefined}
            backLabel="Integrations"
            onBack={() => onSelect(undefined)}
            list={(Object.keys(GROUP_LABELS) as (keyof typeof GROUP_LABELS)[]).map((key) =>
              groups[key].length === 0 ? null : (
                <div key={key} className="divide-y divide-border/50">
                  <ListGroupHeading>{GROUP_LABELS[key]}</ListGroupHeading>
                  {groups[key].map((item) => (
                    <SplitListRow
                      key={item.name}
                      selected={item.name === current?.name}
                      icon={<PackageIcon className="size-4 text-muted-foreground" />}
                      title={<span className="font-mono">{item.name}</span>}
                      subtitle={rowDetail(item)}
                      trailing={
                        hasUpdate(item) ? (
                          <Badge variant="info">Update</Badge>
                        ) : item.installed !== null && !item.installed.enabled ? (
                          <Badge variant="secondary">Off</Badge>
                        ) : null
                      }
                      onSelect={() => onSelect(item.name)}
                    />
                  ))}
                </div>
              ),
            )}
            detail={
              current === null ? null : (
                <IntegrationDetail
                  key={current.name}
                  item={current}
                  confirm={setRequest}
                  onChanged={(next) =>
                    integrations.setData((list) =>
                      (list ?? []).map((entry) => (entry.name === next.name ? next : entry)),
                    )
                  }
                  onRemoved={() => {
                    onSelect(undefined);
                    void integrations.reload();
                  }}
                />
              )
            }
          />
        )}
      </SettingsSection>
      <ConfirmDialog request={request} onClose={() => setRequest(null)} />
    </SettingsPageContainer>
  );
}
