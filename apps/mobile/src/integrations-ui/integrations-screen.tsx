import { errorText, ordinal } from '@hector/client/format';
import { groupIntegrations, rowDetail, shownRelease, updateText } from '@hector/client/integration-format';
import { listIntegrations, updateIntegration } from '@hector/client/integrations-api';
import type { IntegrationListItem } from '@hector/protocol';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { api } from '../app-context';
import { SettingsPage } from '../settings-ui/settings-page';
import { Ellipsis, EmptyState, Index, IndexRow, Section, Switch, Text, useIsWide, useTheme, useToast } from '../ui';

function IntegrationRow({
  item,
  index,
  onOpen,
  onToggle,
}: {
  item: IntegrationListItem;
  index: number;
  onOpen: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const wide = useIsWide();
  const installed = item.installed;
  const release = shownRelease(item);
  const update = updateText(item);
  const trailing =
    installed === null ? (
      <Text variant="meta" tone="ink2">
        {wide ? 'View →' : '→'}
      </Text>
    ) : (
      <Switch
        value={installed.enabled}
        onValueChange={onToggle}
        accessibilityLabel={`${installed.enabled ? 'Disable' : 'Enable'} ${item.name}`}
      />
    );
  return (
    <IndexRow
      id={ordinal(index)}
      title={item.name}
      monoTitle
      titleTone={installed !== null && !installed.enabled ? 'ink3' : 'ink'}
      description={release.description}
      detail={rowDetail(item)}
      note={update ?? undefined}
      trailing={trailing}
      onPress={onOpen}
      accessibilityLabel={[item.name, release.description, update].filter(Boolean).join(', ')}
    />
  );
}

interface Group {
  key: string;
  label: string;
  note: string | null;
  items: IntegrationListItem[];
  empty: string | null;
}

export function IntegrationsScreen() {
  const { space } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [items, setItems] = useState<IntegrationListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    try {
      const next = await listIntegrations(api);
      setItems(next);
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
      setItems((current) => current ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  async function toggle(item: IntegrationListItem, enabled: boolean): Promise<void> {
    setItems((current) =>
      (current ?? []).map((entry) =>
        entry.name === item.name && entry.installed !== null
          ? { ...entry, installed: { ...entry.installed, enabled } }
          : entry,
      ),
    );
    try {
      const updated = await updateIntegration(api, item.name, { enabled });
      setItems((current) => (current ?? []).map((entry) => (entry.name === updated.name ? updated : entry)));
      toast(`${enabled ? 'enabled' : 'disabled'} · ${item.name}`);
    } catch (cause) {
      setError(errorText(cause));
      void reload();
    }
  }

  const groups = groupIntegrations(items ?? []);
  const sections: Group[] = [
    {
      key: 'installed',
      label: 'Installed',
      note: null,
      items: groups.installed,
      empty: 'Nothing installed yet. Pick one below, or ask Hector to connect a service.',
    },
    {
      key: 'drafts',
      label: 'Drafts',
      note: 'Your own integrations that are not installed.',
      items: groups.drafts,
      empty: null,
    },
    {
      key: 'household',
      label: 'Household',
      note: 'Published by other members. Installing uses your own secrets, never theirs.',
      items: groups.household,
      empty: 'No one in the household has published an integration.',
    },
    {
      key: 'catalog',
      label: 'Catalog',
      note: 'Bundled with Hector.',
      items: groups.catalog,
      empty: null,
    },
  ].filter((group) => group.items.length > 0 || group.empty !== null);

  const open = (item: IntegrationListItem) => router.push(`/settings/integrations/${item.name}`);

  return (
    <SettingsPage
      title="Integrations"
      lede="Services Hector can use for you. Each one runs in its own sandbox, reaches only the hosts it lists and asks before it is installed or given more access."
      backLabel="settings"
    >
      {items === null ? (
        <Ellipsis variant="meta" />
      ) : items.length === 0 ? (
        <EmptyState
          label="No integrations"
          title="Nothing to install yet."
          body="Ask Hector to connect a service, for example your calendar. It writes the integration, tests it against your account and asks before installing."
        />
      ) : (
        sections.map((group, position) => (
          <Section key={group.key} ordinal={ordinal(position)} label={group.label}>
            {group.note !== null && group.items.length > 0 ? (
              <Text variant="meta" tone="ink2">
                {group.note}
              </Text>
            ) : null}
            {group.items.length === 0 ? (
              <Text variant="body" tone="ink2">
                {group.empty}
              </Text>
            ) : (
              <Index>
                {group.items.map((item, index) => (
                  <IntegrationRow
                    key={`${item.source}-${item.name}`}
                    item={item}
                    index={index}
                    onOpen={() => open(item)}
                    onToggle={(enabled) => void toggle(item, enabled)}
                  />
                ))}
              </Index>
            )}
          </Section>
        ))
      )}
      {error !== null ? (
        <Text variant="meta" tone="danger" style={{ marginTop: -space.xl }}>
          {error}
        </Text>
      ) : null}
    </SettingsPage>
  );
}
