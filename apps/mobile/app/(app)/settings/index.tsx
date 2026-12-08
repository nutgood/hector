import type { Model } from '@hector/protocol';
import { useRouter } from 'expo-router';
import { ArrowDown, ArrowUp, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../../../src/app-context';
import { fetchUserSettings, saveUserSettings } from '../../../src/approvals-api';
import { useAppData } from '../../../src/chat-ui/app-data';
import { errorText, modelLabel, ordinal } from '../../../src/chat-ui/format';
import { fetchModelChain, fetchProviders, saveModelChain } from '../../../src/settings-api';
import { runnerSummary } from '../../../src/settings-ui/runner-format';
import { SettingsPage } from '../../../src/settings-ui/settings-page';
import {
  Avatar,
  Button,
  IconButton,
  Index,
  IndexRow,
  Section,
  Sheet,
  Switch,
  Text,
  useIsWide,
  useTheme,
  useToast,
} from '../../../src/ui';

const CHAIN_MAX = 5;

function moved(items: string[], index: number, delta: number): string[] {
  const target = index + delta;
  const item = items[index];
  const other = items[target];
  if (item === undefined || other === undefined) {
    return items;
  }
  const next = [...items];
  next[index] = other;
  next[target] = item;
  return next;
}

function ChainControls({
  index,
  count,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  return (
    <View style={styles.controls}>
      <IconButton icon={ArrowUp} accessibilityLabel="Move up" disabled={index === 0} onPress={() => onMove(-1)} />
      <IconButton
        icon={ArrowDown}
        accessibilityLabel="Move down"
        disabled={index === count - 1}
        onPress={() => onMove(1)}
      />
      <IconButton icon={X} accessibilityLabel="Remove" disabled={count === 1} onPress={onRemove} />
    </View>
  );
}

function AddModelSheet({
  visible,
  onDismiss,
  models,
  onAdd,
}: {
  visible: boolean;
  onDismiss: () => void;
  models: Model[];
  onAdd: (id: string) => void;
}) {
  const { space } = useTheme();
  return (
    <Sheet visible={visible} onDismiss={onDismiss} title="Add model" flush>
      <View style={{ paddingVertical: space.lg }}>
        {models.length === 0 ? (
          <Text variant="body" tone="ink2" style={{ paddingHorizontal: space.xl }}>
            Every available model is already in the chain.
          </Text>
        ) : (
          <Index inset={space.xl}>
            {models.map((model) => (
              <IndexRow
                key={model.id}
                title={model.modelId}
                monoTitle
                description={model.providerName.toLowerCase()}
                monoDescription
                trailing={
                  <Text variant="mono" tone="ink3">
                    +
                  </Text>
                }
                onPress={() => onAdd(model.id)}
              />
            ))}
          </Index>
        )}
      </View>
    </Sheet>
  );
}

export default function SettingsScreen() {
  const router = useRouter();
  const toast = useToast();
  const wide = useIsWide();
  const { me, models, runners } = useAppData();
  const [chain, setChain] = useState<string[]>([]);
  const [providerCount, setProviderCount] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bypass, setBypass] = useState<boolean | null>(null);
  const [bypassError, setBypassError] = useState<string | null>(null);
  const isAdmin = me?.role === 'admin';

  useEffect(() => {
    fetchModelChain(api).then(setChain, (cause: unknown) => setError(errorText(cause)));
  }, []);

  useEffect(() => {
    fetchUserSettings(api).then(
      (settings) => setBypass(settings.bypassApprovals),
      (cause: unknown) => setBypassError(errorText(cause)),
    );
  }, []);

  useEffect(() => {
    if (isAdmin) {
      fetchProviders(api).then(
        (items) => setProviderCount(items.length),
        () => undefined,
      );
    }
  }, [isAdmin]);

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

  const available = models.filter((model) => !chain.includes(model.id));
  const adminOrdinal = '08';
  const sessionOrdinal = isAdmin ? '09' : '08';
  const runnersMeta = `${runnerSummary(runners)} →`;
  const providerMeta = providerCount === null ? '→' : `${providerCount} configured →`;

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
        <View>
          <Index>
            {chain.map((entry, index) => {
              const label = modelLabel(entry, models);
              return (
                <IndexRow
                  key={entry}
                  id={ordinal(index)}
                  title={label.model}
                  monoTitle
                  description={label.provider ?? 'unknown provider'}
                  monoDescription
                  trailing={
                    <ChainControls
                      index={index}
                      count={chain.length}
                      onMove={(delta) => void save(moved(chain, index, delta), 'saved · fallback order')}
                      onRemove={() =>
                        void save(
                          chain.filter((item) => item !== entry),
                          `removed · ${label.model}`,
                        )
                      }
                    />
                  }
                />
              );
            })}
          </Index>
          {error !== null ? (
            <Text variant="meta" tone="danger" style={styles.error}>
              {error}
            </Text>
          ) : null}
        </View>
        <Button
          label={chain.length >= CHAIN_MAX ? `Chain is full · ${CHAIN_MAX} max` : 'Add model'}
          variant="secondary"
          arrow={chain.length < CHAIN_MAX}
          disabled={chain.length >= CHAIN_MAX || available.length === 0}
          onPress={() => setAdding(true)}
        />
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
          </Index>
        </Section>
      ) : null}

      <Section ordinal={sessionOrdinal} label="Session">
        <Text variant="body" tone="ink2">
          Signs out of this device only. Your other devices stay signed in.
        </Text>
        <Button label="Sign out" variant="danger" onPress={() => void signOut()} />
      </Section>

      <AddModelSheet
        visible={adding}
        onDismiss={() => setAdding(false)}
        models={available}
        onAdd={(id) => {
          setAdding(false);
          void save([...chain, id], `added · ${modelLabel(id, models).model}`);
        }}
      />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', alignItems: 'center', marginRight: -8 },
  error: { marginTop: 12 },
});
