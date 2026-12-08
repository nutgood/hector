import type { PursuitSettings } from '@hector/protocol';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../src/app-context';
import { fetchUserSettings, saveUserSettings } from '../../../src/approvals-api';
import { useAppData } from '../../../src/chat-ui/app-data';
import { errorText } from '../../../src/chat-ui/format';
import { fetchAdminSettings } from '../../../src/pursuits-api';
import { pursuitSettingsSummary } from '../../../src/pursuits-ui/pursuit-format';
import { fetchModelChain, fetchProviders, saveModelChain } from '../../../src/settings-api';
import { ChainEditor } from '../../../src/settings-ui/model-chain';
import { runnerSummary } from '../../../src/settings-ui/runner-format';
import { SettingsPage } from '../../../src/settings-ui/settings-page';
import { Avatar, Button, Index, IndexRow, Section, Switch, Text, useIsWide, useToast } from '../../../src/ui';

export default function SettingsScreen() {
  const router = useRouter();
  const toast = useToast();
  const wide = useIsWide();
  const { me, models, runners } = useAppData();
  const [chain, setChain] = useState<string[]>([]);
  const [providerCount, setProviderCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bypass, setBypass] = useState<boolean | null>(null);
  const [bypassError, setBypassError] = useState<string | null>(null);
  const [pursuits, setPursuits] = useState<PursuitSettings | null>(null);
  const [pursuitsPaused, setPursuitsPaused] = useState<boolean | null>(null);
  const isAdmin = me?.role === 'admin';

  useEffect(() => {
    fetchModelChain(api).then(setChain, (cause: unknown) => setError(errorText(cause)));
  }, []);

  useFocusEffect(
    useCallback(() => {
      fetchUserSettings(api).then(
        (settings) => {
          setBypass(settings.bypassApprovals);
          setPursuits(settings.pursuits);
        },
        (cause: unknown) => setBypassError(errorText(cause)),
      );
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      if (isAdmin) {
        fetchProviders(api).then(
          (items) => setProviderCount(items.length),
          () => undefined,
        );
        fetchAdminSettings(api).then(
          (settings) => setPursuitsPaused(settings.pursuitsPaused),
          () => undefined,
        );
      }
    }, [isAdmin]),
  );

  async function save(next: string[], message: string): Promise<void> {
    const previous = chain;
    setChain(next);
    setError(null);
    try {
      setChain(await saveModelChain(api, next));
      toast(message);
    } catch (cause) {
      setChain(previous);
      setError(errorText(cause));
    }
  }

  async function toggleBypass(next: boolean): Promise<void> {
    const previous = bypass;
    setBypass(next);
    setBypassError(null);
    try {
      const saved = await saveUserSettings(api, { bypassApprovals: next });
      setBypass(saved.bypassApprovals);
      toast(`saved · bypass ${saved.bypassApprovals ? 'on' : 'off'}`);
    } catch (cause) {
      setBypass(previous);
      setBypassError(errorText(cause));
    }
  }

  async function signOut(): Promise<void> {
    await api.logout().catch(() => undefined);
    router.replace('/sign-in');
  }

  const adminOrdinal = '09';
  const sessionOrdinal = isAdmin ? '10' : '09';
  const runnersMeta = `${runnerSummary(runners)} →`;
  const providerMeta = providerCount === null ? '→' : `${providerCount} configured →`;
  const pursuitsMeta = pursuits === null ? '→' : `${pursuitSettingsSummary(pursuits)} →`;
  const adminPursuitsMeta = pursuitsPaused === null ? '→' : `${pursuitsPaused ? 'paused' : 'active'} →`;

  return (
    <SettingsPage title="Settings" backLabel="chats">
      <Section ordinal="01" label="Account">
        <Index>
          <IndexRow
            leading={<Avatar name={me?.displayName ?? '?'} size={40} />}
            title={me?.displayName ?? ' '}
            description={me?.email ?? 'no email on file'}
            monoDescription
            meta={me?.role ?? ''}
          />
        </Index>
      </Section>

      <Section ordinal="02" label="Models">
        <Text variant="body" tone="ink2">
          Hector tries these in order and falls back when one fails.
        </Text>
        <ChainEditor chain={chain} models={models} error={error} onSave={(next, message) => void save(next, message)} />
      </Section>

      <Section ordinal="03" label="Runners">
        <Text variant="body" tone="ink2">
          Your devices run shell and file tools when a chat is bound to them.
        </Text>
        <Index>
          <IndexRow
            title="Runners"
            description="Pair devices, rename, share or revoke them"
            meta={wide ? runnersMeta : undefined}
            detail={wide ? undefined : runnersMeta}
            onPress={() => router.push('/settings/runners')}
          />
        </Index>
      </Section>

      <Section ordinal="04" label="Approvals">
        <Index>
          <IndexRow
            title="Bypass approvals"
            description="Run device tools without asking"
            trailing={
              <Switch
                value={bypass ?? false}
                disabled={bypass === null}
                onValueChange={(next) => void toggleBypass(next)}
                accessibilityLabel="Bypass approvals"
              />
            }
          />
        </Index>
        <Text variant="meta" tone="ink2">
          Even with bypass on, Hector still asks before acting on pages or files it read from the web.
        </Text>
        {bypassError !== null ? (
          <Text variant="meta" tone="danger">
            {bypassError}
          </Text>
        ) : null}
      </Section>

      <Section ordinal="05" label="Inbox">
        <Index>
          <IndexRow
            title="Notifications"
            description="Push, quiet hours, digests and the heartbeat"
            meta="→"
            onPress={() => router.push('/settings/notifications')}
          />
          <IndexRow
            title="Jobs"
            description="Scheduled prompts and page watches"
            meta="→"
            onPress={() => router.push('/settings/jobs')}
          />
        </Index>
      </Section>

      <Section ordinal="06" label="Vault">
        <Index>
          <IndexRow
            title="Secrets"
            description="Passwords, keys and connected accounts"
            meta="→"
            onPress={() => router.push('/settings/secrets')}
          />
        </Index>
      </Section>

      <Section ordinal="07" label="Integrations">
        <Index>
          <IndexRow
            title="Integrations"
            description="Installed, household and catalog services"
            meta="→"
            onPress={() => router.push('/settings/integrations')}
          />
        </Index>
      </Section>

      <Section ordinal="08" label="Pursuits">
        <Text variant="body" tone="ink2">
          Hector looks into things on its own from your interests and posts what it finds to your inbox.
        </Text>
        <Index>
          <IndexRow
            title="Pursuits"
            description="On or off, where they run, model and daily cap"
            meta={wide ? pursuitsMeta : undefined}
            detail={wide ? undefined : pursuitsMeta}
            onPress={() => router.push('/settings/pursuits')}
          />
        </Index>
      </Section>

      {isAdmin ? (
        <Section ordinal={adminOrdinal} label="Administration">
          <Index>
            <IndexRow
              title="Model providers"
              description="Endpoints, keys and the models they serve"
              meta={wide ? providerMeta : undefined}
              detail={wide ? undefined : providerMeta}
              onPress={() => router.push('/settings/providers')}
            />
            <IndexRow
              title="Pursuits"
              description="Pause switch, limits and usage across members"
              meta={wide ? adminPursuitsMeta : undefined}
              detail={wide ? undefined : adminPursuitsMeta}
              onPress={() => router.push('/settings/pursuits-admin')}
            />
          </Index>
        </Section>
      ) : null}

      <Section ordinal={sessionOrdinal} label="Session">
        <Text variant="body" tone="ink2">
          Signs out of this device only. Your other devices stay signed in.
        </Text>
        <Button label="Sign out" variant="danger" onPress={() => void signOut()} />
      </Section>
    </SettingsPage>
  );
}
