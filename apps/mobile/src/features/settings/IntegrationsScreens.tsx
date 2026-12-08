import { dateTime, errorText } from '@hector/client/format';
import {
  addedNames,
  authorText,
  groupIntegrations,
  hasChanges,
  onlyAdded,
  type PermissionView,
  permissionView,
  releasePermissions,
  shownRelease,
  toolsCount,
  uninstallCopy,
  updateSummary,
  updateText,
  updateView,
  versionAction,
  versionActionLabel,
  versionAuthor,
} from '@hector/client/integration-format';
import {
  installIntegration,
  listIntegrations,
  listIntegrationVersions,
  uninstallIntegration,
  updateIntegration,
} from '@hector/client/integrations-api';
import { secretHandle } from '@hector/client/secrets-api';
import type { IntegrationListItem, IntegrationVersion } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { type ReactElement, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Pill } from '../../components/ui/Card';
import { confirmDestructive, showActions } from '../../components/ui/confirm';
import { EmptyState } from '../../components/ui/EmptyState';
import { ThemedSwitch } from '../../components/ui/Form';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { useResource } from '../../lib/use-resource';
import type { RootParamList } from '../../navigation';

const SOURCE_LABELS: Record<IntegrationListItem['source'], string> = {
  own: 'Yours',
  household: 'Household',
  catalog: 'Catalog',
};

function pickItem(items: IntegrationListItem[], name: string): IntegrationListItem | null {
  const named = items.filter((item) => item.name === name);
  return named.find((item) => item.source === 'own') ?? named[0] ?? null;
}

type ListProps = NativeStackScreenProps<RootParamList, 'Integrations'>;

export function IntegrationsScreen({ navigation }: ListProps) {
  const items = useResource(() => listIntegrations(api));
  const groups = groupIntegrations(items.data ?? []);

  async function toggle(item: IntegrationListItem, enabled: boolean): Promise<void> {
    const previous = items.data;
    if (previous === null || item.installed === null) return;
    const installed = item.installed;
    items.setData(
      previous.map((entry) =>
        entry.name === item.name && entry.source === item.source
          ? { ...entry, installed: { ...installed, enabled } }
          : entry,
      ),
    );
    try {
      await updateIntegration(api, item.name, { enabled });
      toast.success(`${enabled ? 'Enabled' : 'Disabled'} ${item.name}`);
    } catch (cause) {
      items.setData(previous);
      toast.error('Could not change the integration', errorText(cause));
    }
  }

  const sections: { key: string; title: string; footer?: string; items: IntegrationListItem[] }[] = [
    { key: 'installed', title: 'Installed', items: groups.installed },
    { key: 'drafts', title: 'Drafts', footer: 'Your own integrations that are not installed.', items: groups.drafts },
    {
      key: 'household',
      title: 'Household',
      footer: 'Published by other members. Installing uses your own secrets, never theirs.',
      items: groups.household,
    },
    { key: 'catalog', title: 'Catalog', footer: 'Bundled with Hector.', items: groups.catalog },
  ];

  return (
    <ScreenScroll onRefresh={items.refresh} refreshing={items.refreshing}>
      <AppText tone="foregroundMuted">
        Services Hector can use for you. Each runs in its own sandbox, reaches only the hosts it lists and asks before
        it is installed or given more access.
      </AppText>
      {items.error !== null ? <Notice message={items.error} /> : null}
      {items.data === null && items.error === null ? <ActivityIndicator /> : null}
      {items.data !== null && items.data.length === 0 ? (
        <EmptyState
          icon="puzzlepiece.extension"
          title="Nothing to install yet"
          detail="Ask Hector to connect a service, for example your calendar. It writes the integration, tests it against your account and asks before installing."
        />
      ) : null}
      {sections
        .filter((section) => section.items.length > 0)
        .map((section) => (
          <ListSection key={section.key} title={section.title} footer={section.footer}>
            {section.items.map((item) => {
              const release = shownRelease(item);
              const update = updateText(item);
              const installed = item.installed;
              return (
                <ListRow
                  key={`${item.source}-${item.name}`}
                  icon="puzzlepiece.extension"
                  label={item.name}
                  mono
                  description={update ?? `${release.version} · ${authorText(item)} · ${toolsCount(release.toolCount)}`}
                  control={
                    installed === null ? undefined : (
                      <ThemedSwitch
                        value={installed.enabled}
                        onValueChange={(enabled) => void toggle(item, enabled)}
                        accessibilityLabel={`${installed.enabled ? 'Disable' : 'Enable'} ${item.name}`}
                      />
                    )
                  }
                  onPress={() => navigation.navigate('Integration', { name: item.name })}
                />
              );
            })}
          </ListSection>
        ))}
    </ScreenScroll>
  );
}

function permissionRows(view: PermissionView): ReactElement[] {
  const rows = view.tools.map((tool) => (
    <ListRow
      key={`tool-${tool.name}`}
      label={tool.name}
      mono
      description={tool.description ?? undefined}
      accessory={
        <View style={styles.tags}>
          {tool.change !== null ? <Pill label={tool.change === 'new' ? 'New' : 'Raised'} tone="primaryText" /> : null}
          <Pill label={`Tier ${tool.tier}`} tone={tool.tier >= 3 ? 'warningForeground' : 'foregroundMuted'} />
        </View>
      }
    />
  ));
  if (view.hosts.length > 0) {
    rows.push(
      <ListRow
        key="hosts"
        icon="network"
        label="Network"
        description={view.hosts.map((host) => host.host).join(', ')}
      />,
    );
  }
  if (view.secrets.length > 0) {
    rows.push(
      <ListRow
        key="secrets"
        icon="key"
        label="Credentials"
        description={view.secrets.map((secret) => secretHandle(secret.name)).join(', ')}
      />,
    );
  }
  return rows;
}

function versionChange(version: IntegrationVersion, previous: IntegrationVersion | undefined): string {
  if (previous === undefined) return 'First version';
  const added = addedNames(permissionView(version.permissions, previous.permissions));
  return added === null ? 'Code only · same permissions' : `A${added.slice(1)}`;
}

type DetailProps = NativeStackScreenProps<RootParamList, 'Integration'>;

export function IntegrationScreen({ navigation, route }: DetailProps) {
  const { name } = route.params;
  const detail = useResource(async () => {
    const item = pickItem(await listIntegrations(api), name);
    const versions = item !== null && item.source !== 'catalog' ? await listIntegrationVersions(api, name) : [];
    return { item, versions };
  }, name);
  const [busy, setBusy] = useState<'install' | 'enabled' | 'published' | 'remove' | null>(null);
  const item = detail.data?.item ?? null;
  const versions = detail.data?.versions ?? [];

  useLayoutEffect(() => {
    navigation.setOptions({ title: name });
  }, [navigation, name]);

  async function run(kind: NonNullable<typeof busy>, action: () => Promise<string>): Promise<void> {
    setBusy(kind);
    try {
      toast.success(await action());
      await detail.reload();
    } catch (cause) {
      toast.error('Something went wrong', errorText(cause));
    } finally {
      setBusy(null);
    }
  }

  if (item === null) {
    return (
      <ScreenScroll>
        {detail.data === null && detail.error === null ? (
          <ActivityIndicator />
        ) : (
          <EmptyState
            icon="puzzlepiece.extension"
            title="Not found"
            detail={detail.error ?? `There is no integration called ${name}. It may have been deleted.`}
          />
        )}
      </ScreenScroll>
    );
  }

  const current = item;
  const installed = current.installed;
  const own = current.source === 'own';
  const shown = shownRelease(current);
  const update = updateView(current);
  const copy = uninstallCopy(current, versions.length);

  function install(version: IntegrationVersion | null): void {
    const target = version?.version ?? current.latest.version;
    const rollback = version !== null && versionAction(version.version, version.id, current) === 'rollback';
    void run('install', async () => {
      await installIntegration(api, current.name, version?.id ?? current.latest.versionId ?? undefined);
      return rollback ? `Rolled back to ${target}` : `Installed ${current.name} ${target}`;
    });
  }

  function remove(): void {
    confirmDestructive({
      title: copy.title,
      message: copy.body,
      confirmLabel: copy.action,
      onConfirm: () => {
        setBusy('remove');
        uninstallIntegration(api, current.name).then(
          () => {
            toast.success(own ? 'Deleted' : 'Uninstalled', current.name);
            navigation.goBack();
          },
          (cause: unknown) => {
            setBusy(null);
            toast.error('Could not remove the integration', errorText(cause));
          },
        );
      },
    });
  }

  function versionActions(version: IntegrationVersion): void {
    const action = versionAction(version.version, version.id, current);
    if (action === null) return;
    showActions(version.version, [
      { label: versionActionLabel(action, version.version), onPress: () => install(version) },
    ]);
  }

  return (
    <ScreenScroll onRefresh={detail.refresh} refreshing={detail.refreshing}>
      <View style={styles.header}>
        <AppText textRole="label" tone="foregroundMuted">
          {[
            SOURCE_LABELS[current.source],
            current.source === 'catalog' ? null : authorText(current),
            installed === null ? 'Not installed' : `${installed.version} installed`,
            current.published && own ? 'Published' : null,
          ]
            .filter((part): part is string => part !== null)
            .join(' · ')}
        </AppText>
        <AppText>{shown.description}</AppText>
      </View>
      {installed === null ? (
        <View style={styles.header}>
          <AppText textRole="footnote" tone="foregroundMuted">
            {current.source === 'household'
              ? 'Installing gives you your own copy of its tools; it uses your secrets, never the publisher’s.'
              : 'Its tools become available to Hector once you install it.'}
          </AppText>
          <Button
            label={`Install ${current.latest.version}`}
            tone="primary"
            icon="arrow.down.circle"
            loading={busy === 'install'}
            disabled={busy !== null}
            onPress={() => install(null)}
          />
        </View>
      ) : null}
      {installed !== null || own ? (
        <ListSection>
          {installed !== null ? (
            <ListRow
              icon="power"
              label="Enabled"
              description={
                installed.enabled
                  ? `Hector can call its ${toolsCount(installed.toolCount)}`
                  : 'Its tools are hidden from Hector'
              }
              accessory={
                <ThemedSwitch
                  value={installed.enabled}
                  disabled={busy !== null}
                  onValueChange={(enabled) =>
                    void run('enabled', async () => {
                      await updateIntegration(api, current.name, { enabled });
                      return `${enabled ? 'Enabled' : 'Disabled'} ${current.name}`;
                    })
                  }
                  accessibilityLabel={`Enable ${current.name}`}
                />
              }
            />
          ) : null}
          {own ? (
            <ListRow
              icon="person.2"
              label="Publish to household"
              description="Members can install it with their own secrets"
              accessory={
                <ThemedSwitch
                  value={current.published}
                  disabled={busy !== null}
                  onValueChange={(published) =>
                    void run('published', async () => {
                      await updateIntegration(api, current.name, { published });
                      return published ? `Published ${current.name}` : `Unpublished ${current.name}`;
                    })
                  }
                  accessibilityLabel={`Publish ${current.name} to the household`}
                />
              }
            />
          ) : null}
        </ListSection>
      ) : null}
      {update !== null && installed !== null ? (
        <ListSection
          title={`Available in ${current.latest.version}`}
          footer={addedNames(update) !== null ? 'New access is not active until you update.' : updateSummary(update)}
        >
          {current.latest.description !== installed.description ? <ListRow label={current.latest.description} /> : null}
          {hasChanges(update) ? permissionRows(onlyAdded(update)) : null}
          <ListRow
            icon="arrow.down.circle"
            label={`Update to ${current.latest.version}`}
            chevron={false}
            disabled={busy !== null}
            accessory={busy === 'install' ? <ActivityIndicator /> : undefined}
            onPress={() => install(null)}
          />
        </ListSection>
      ) : null}
      <ListSection
        title="Permissions"
        footer={`${shown.version} · ${installed === null ? 'latest version' : 'installed version'}`}
      >
        {permissionRows(permissionView(releasePermissions(shown), null))}
      </ListSection>
      {versions.length > 0 ? (
        <ListSection title="Versions" footer="Tap a version to install it or roll back.">
          {versions.map((version, index) => (
            <ListRow
              key={version.id}
              label={version.version}
              mono
              description={`${versionAuthor(version.createdBy, current)} · ${dateTime(version.createdAt)} · ${versionChange(
                version,
                versions[index + 1],
              )}`}
              accessory={
                version.id === installed?.versionId ? <Pill label="Installed" tone="successForeground" /> : undefined
              }
              chevron={false}
              onPress={version.id === installed?.versionId ? undefined : () => versionActions(version)}
            />
          ))}
        </ListSection>
      ) : null}
      {installed !== null || own ? (
        <ListSection>
          <ListRow
            icon={own ? 'trash' : 'minus.circle'}
            label={copy.action}
            tone="danger"
            chevron={false}
            disabled={busy !== null}
            onPress={remove}
          />
        </ListSection>
      ) : null}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  header: { gap: 10 },
  tags: { flexDirection: 'row', gap: 6 },
});
