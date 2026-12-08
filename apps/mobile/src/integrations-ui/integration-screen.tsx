import type { IntegrationDiff, IntegrationListItem, IntegrationVersion } from '@hector/protocol';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { dateTime, errorText } from '../chat-ui/format';
import {
  installIntegration,
  integrationDiff,
  listIntegrations,
  listIntegrationVersions,
  uninstallIntegration,
  updateIntegration,
} from '../integrations-api';
import { SettingsPage } from '../settings-ui/settings-page';
import {
  Badge,
  Button,
  Ellipsis,
  Index,
  IndexRow,
  Pressable,
  Section,
  Sheet,
  Switch,
  Text,
  useIsWide,
  useTheme,
  useToast,
} from '../ui';
import { FileDiff } from './diff-view';
import {
  addedNames,
  authorText,
  diffStats,
  hasChanges,
  onlyAdded,
  permissionView,
  releasePermissions,
  shownRelease,
  toolsCount,
  uninstallCopy,
  updateSummary,
  updateView,
  versionAction,
  versionActionLabel,
  versionAuthor,
} from './integration-format';
import { PermissionList } from './permission-list';

const SOURCE_LABELS: Record<IntegrationListItem['source'], string> = {
  own: 'yours',
  household: 'household',
  catalog: 'catalog',
};

function pickItem(items: IntegrationListItem[], name: string): IntegrationListItem | null {
  const named = items.filter((item) => item.name === name);
  return named.find((item) => item.source === 'own') ?? named[0] ?? null;
}

function versionChange(version: IntegrationVersion, previous: IntegrationVersion | undefined): string {
  if (previous === undefined) {
    return 'first version';
  }
  return addedNames(permissionView(version.permissions, previous.permissions)) ?? 'code only · same permissions';
}

function Breadcrumb({ source, onBack }: { source: string; onBack: () => void }) {
  const { c, space } = useTheme();
  return (
    <View style={[styles.row, { gap: space.sm }]}>
      <Pressable onPress={onBack} accessibilityRole="link" hoverStyle={{ backgroundColor: c.wash }}>
        <Text variant="meta" tone="ink2">
          integrations
        </Text>
      </Pressable>
      <Text variant="meta" tone="ink3">
        /
      </Text>
      <Text variant="meta" tone="ink3">
        {source}
      </Text>
    </View>
  );
}

function Changes({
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
  const { space } = useTheme();
  const wide = useIsWide();
  const [diff, setDiff] = useState<IntegrationDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const installedId = item.installed?.versionId;
  const from = installedId !== undefined && installedId !== selected.id ? installedId : undefined;

  useEffect(() => {
    let live = true;
    setDiff(null);
    setError(null);
    integrationDiff(api, item.name, selected.id, from).then(
      (next) => {
        if (live) {
          setDiff(next);
        }
      },
      (cause: unknown) => {
        if (live) {
          setError(errorText(cause));
        }
      },
    );
    return () => {
      live = false;
    };
  }, [item.name, selected.id, from]);

  const base = diff === null ? undefined : versions.find((version) => version.id === diff.fromVersionId);
  const baseText =
    diff === null
      ? ''
      : base === undefined
        ? `${selected.version} · first version, every file is new`
        : `${selected.version} vs ${base.version}${base.id === installedId ? ' (installed)' : ''}`;
  const stats = diff === null ? null : diffStats(diff.files);
  const action = versionAction(selected.version, selected.id, item);

  return (
    <View style={{ gap: space.lg }}>
      <View style={[wide ? styles.row : undefined, { gap: space.md }]}>
        <View style={[styles.flex, { gap: space.xxs }]}>
          <Text variant="mono">{diff === null ? ' ' : baseText}</Text>
          <Text variant="meta" tone="ink3">
            {stats === null || diff === null
              ? ' '
              : `${diff.files.length} ${diff.files.length === 1 ? 'file' : 'files'} · +${stats.added} −${stats.removed}`}
          </Text>
        </View>
        {action !== null ? (
          <Button
            label={versionActionLabel(action, selected.version)}
            variant={action === 'rollback' ? 'secondary' : 'primary'}
            size="sm"
            arrow={action !== 'rollback'}
            loading={busy}
            disabled={busy}
            onPress={() => onInstall(selected)}
          />
        ) : null}
      </View>
      {error !== null ? (
        <Text variant="meta" tone="danger">
          {error}
        </Text>
      ) : diff === null ? (
        <Ellipsis variant="meta" />
      ) : diff.files.length === 0 ? (
        <Text variant="body" tone="ink2">
          No file changes.
        </Text>
      ) : (
        diff.files.map((file) => <FileDiff key={file.path} file={file} />)
      )}
    </View>
  );
}

export function IntegrationScreen({ name }: { name: string }) {
  const { space } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const wide = useIsWide();
  const [item, setItem] = useState<IntegrationListItem | null>(null);
  const [missing, setMissing] = useState(false);
  const [versions, setVersions] = useState<IntegrationVersion[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'install' | 'enabled' | 'published' | 'remove' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    try {
      const found = pickItem(await listIntegrations(api), name);
      setItem(found);
      setMissing(found === null);
      if (found !== null && found.source !== 'catalog') {
        const next = await listIntegrationVersions(api, name);
        setVersions(next);
        setSelectedId((current) =>
          current !== null && next.some((version) => version.id === current) ? current : (next[0]?.id ?? null),
        );
      } else {
        setVersions([]);
      }
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [name]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/settings/integrations'));

  async function run(kind: NonNullable<typeof busy>, action: () => Promise<string>): Promise<void> {
    setBusy(kind);
    setError(null);
    try {
      toast(await action());
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(null);
    }
  }

  function install(version: IntegrationVersion | null): void {
    if (item === null) {
      return;
    }
    const target = version?.version ?? item.latest.version;
    const rollback = version !== null && versionAction(version.version, version.id, item) === 'rollback';
    void run('install', async () => {
      await installIntegration(api, item.name, version?.id ?? item.latest.versionId ?? undefined);
      return rollback ? `rolled back · ${item.name} to ${target}` : `installed · ${item.name} ${target}`;
    });
  }

  function setEnabled(enabled: boolean): void {
    if (item === null || item.installed === null) {
      return;
    }
    const current = item;
    setItem({ ...current, installed: { ...item.installed, enabled } });
    void run('enabled', async () => {
      await updateIntegration(api, current.name, { enabled });
      return `${enabled ? 'enabled' : 'disabled'} · ${current.name}`;
    });
  }

  function setPublished(published: boolean): void {
    if (item === null) {
      return;
    }
    const current = item;
    setItem({ ...current, published });
    void run('published', async () => {
      await updateIntegration(api, current.name, { published });
      return published ? `published · ${current.name} to the household` : `unpublished · ${current.name}`;
    });
  }

  async function remove(): Promise<void> {
    if (item === null) {
      return;
    }
    setBusy('remove');
    setError(null);
    try {
      await uninstallIntegration(api, item.name);
      setConfirming(false);
      toast(`${item.source === 'own' ? 'deleted' : 'uninstalled'} · ${item.name}`);
      router.replace('/settings/integrations');
    } catch (cause) {
      setError(errorText(cause));
      setConfirming(false);
    } finally {
      setBusy(null);
    }
  }

  if (item === null) {
    return (
      <SettingsPage title={missing ? 'Not found' : ' '} backLabel="integrations" onBack={back}>
        {missing ? (
          <Text variant="body" tone="ink2">
            {`There is no integration called ${name}. It may have been deleted.`}
          </Text>
        ) : error !== null ? (
          <Text variant="meta" tone="danger">
            {error}
          </Text>
        ) : (
          <Ellipsis variant="meta" />
        )}
      </SettingsPage>
    );
  }

  const installed = item.installed;
  const own = item.source === 'own';
  const shown = shownRelease(item);
  const update = updateView(item);
  const selected = versions?.find((version) => version.id === selectedId) ?? null;
  const copy = uninstallCopy(item, versions === null ? null : versions.length);
  const canRemove = installed !== null || own;
  const meta = [
    SOURCE_LABELS[item.source],
    item.source === 'catalog' ? null : authorText(item),
    installed === null ? 'not installed' : `${installed.version} installed`,
    item.published && own ? 'published' : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');

  let position = 0;
  const next = () => {
    position += 1;
    return String(position).padStart(2, '0');
  };

  return (
    <SettingsPage
      title={item.name}
      eyebrow={<Breadcrumb source={SOURCE_LABELS[item.source]} onBack={back} />}
      lede={shown.description}
      backLabel="integrations"
      onBack={back}
      action={
        <Text variant="meta" tone="ink3">
          {meta}
        </Text>
      }
    >
      {error !== null ? (
        <Text variant="meta" tone="danger" accessibilityRole="alert" style={{ marginTop: -space.xl }}>
          {error}
        </Text>
      ) : null}

      <Section ordinal={next()} label="Status">
        {installed === null ? (
          <View style={{ gap: space.lg }}>
            <Text variant="body" tone="ink2">
              {item.source === 'household'
                ? 'Not installed. Installing gives you your own copy of its tools; it uses your secrets, never the publisher’s.'
                : 'Not installed. Its tools become available to Hector once you install it.'}
            </Text>
            <View style={styles.start}>
              <Button
                label={`Install ${item.latest.version}`}
                arrow
                loading={busy === 'install'}
                disabled={busy !== null}
                onPress={() => install(null)}
              />
            </View>
          </View>
        ) : null}
        {installed !== null || own ? (
          <Index>
            {installed !== null ? (
              <IndexRow
                title="Enabled"
                description={
                  installed.enabled
                    ? `Hector can call its ${toolsCount(installed.toolCount)}`
                    : 'Its tools are hidden from Hector'
                }
                trailing={
                  <Switch
                    value={installed.enabled}
                    disabled={busy === 'enabled'}
                    onValueChange={setEnabled}
                    accessibilityLabel={`Enable ${item.name}`}
                  />
                }
              />
            ) : null}
            {update !== null ? (
              <IndexRow
                title={`${item.latest.version} available`}
                description={`${updateSummary(update)} · review below`}
                trailing={<Badge label="update" tone="accent" />}
              />
            ) : null}
            {own ? (
              <IndexRow
                title="Publish to household"
                description="Members can install it with their own secrets"
                trailing={
                  <Switch
                    value={item.published}
                    disabled={busy === 'published'}
                    onValueChange={setPublished}
                    accessibilityLabel={`Publish ${item.name} to the household`}
                  />
                }
              />
            ) : null}
          </Index>
        ) : null}
      </Section>

      <Section ordinal={next()} label="Permissions">
        <Text variant="meta" tone="ink2">
          {`${shown.version} · ${installed === null ? 'latest version' : 'installed version'}`}
        </Text>
        <PermissionList view={permissionView(releasePermissions(shown), null)} />
      </Section>

      {update !== null && installed !== null ? (
        <Section ordinal={next()} label={`Available in ${item.latest.version}`}>
          <View style={{ gap: space.xs }}>
            {item.latest.description !== installed.description ? (
              <Text variant="body" tone="ink2">
                {item.latest.description}
              </Text>
            ) : null}
            <Text variant="meta" tone={addedNames(update) !== null ? 'accent' : 'ink3'}>
              {addedNames(update) !== null ? 'new access · not active until you update' : updateSummary(update)}
            </Text>
          </View>
          {hasChanges(update) ? <PermissionList view={onlyAdded(update)} changesOnly /> : null}
          <View style={styles.start}>
            <Button
              label={`Update to ${item.latest.version}`}
              arrow
              loading={busy === 'install'}
              disabled={busy !== null}
              onPress={() => install(null)}
            />
          </View>
        </Section>
      ) : null}

      {versions !== null && versions.length > 0 ? (
        <Section ordinal={next()} label="Versions">
          <Index inset={space.md} bleed>
            {versions.map((version, index) => (
              <IndexRow
                key={version.id}
                title={version.version}
                monoTitle
                description={`${versionAuthor(version.createdBy, item)} · ${dateTime(version.createdAt)}`}
                monoDescription
                detail={versionChange(version, versions[index + 1])}
                selected={version.id === selectedId}
                trailing={version.id === installed?.versionId ? <Badge label="installed" tone="success" /> : undefined}
                onPress={() => setSelectedId(version.id)}
                accessibilityLabel={`Show changes in ${version.version}`}
              />
            ))}
          </Index>
        </Section>
      ) : null}

      {selected !== null && versions !== null ? (
        <Section ordinal={next()} label="Changes">
          <Changes item={item} versions={versions} selected={selected} busy={busy === 'install'} onInstall={install} />
        </Section>
      ) : null}

      {canRemove ? (
        <Section ordinal={next()} label={own ? 'Delete' : 'Uninstall'}>
          <Text variant="body" tone="ink2">
            {own
              ? 'Deleting removes the integration and its history for good.'
              : 'Uninstalling removes its tools from Hector. You can install it again later.'}
          </Text>
          <View style={styles.start}>
            <Button label={copy.action} variant="danger" disabled={busy !== null} onPress={() => setConfirming(true)} />
          </View>
        </Section>
      ) : null}

      <Sheet
        visible={confirming}
        onDismiss={() => setConfirming(false)}
        title={copy.title}
        footer={
          wide ? (
            <>
              <Button label="Cancel" variant="ghost" onPress={() => setConfirming(false)} />
              <View style={styles.flex} />
              <Button
                label={copy.action}
                variant="danger"
                loading={busy === 'remove'}
                disabled={busy !== null}
                onPress={() => void remove()}
              />
            </>
          ) : (
            <View style={[styles.flex, { gap: space.sm }]}>
              <Button
                label={copy.action}
                variant="danger"
                fill
                loading={busy === 'remove'}
                disabled={busy !== null}
                onPress={() => void remove()}
              />
              <Button label="Cancel" variant="ghost" onPress={() => setConfirming(false)} style={styles.centered} />
            </View>
          )
        }
      >
        <Text variant="body" tone="ink2">
          {copy.body}
        </Text>
      </Sheet>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  start: { alignItems: 'flex-start' },
  centered: { alignSelf: 'center' },
});
