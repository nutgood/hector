import type { Pursuit } from '@hector/protocol';
import { useFocusEffect, useRouter } from 'expo-router';
import { Inbox, MessageSquare, Settings } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { fetchUserSettings } from '../approvals-api';
import { useAppData } from '../chat-ui/app-data';
import { errorText, ordinal, relativeAge } from '../chat-ui/format';
import { listPursuits } from '../pursuits-api';
import { SettingsPage } from '../settings-ui/settings-page';
import {
  Button,
  Ellipsis,
  EmptyState,
  IconButton,
  Index,
  ScreenHeader,
  Section,
  Text,
  useTheme,
  Wordmark,
} from '../ui';
import { canStop, groupPursuits } from './pursuit-format';
import { PursuitRow } from './pursuit-row';
import { useStopPursuit } from './use-stop-pursuit';

const POLL_MS = 10_000;

function PhoneHeader() {
  const { space } = useTheme();
  const router = useRouter();
  return (
    <ScreenHeader
      left={<Wordmark size={18} />}
      right={
        <View style={[styles.row, { gap: space.xs }]}>
          <IconButton icon={MessageSquare} accessibilityLabel="Chats" onPress={() => router.push('/threads')} />
          <IconButton icon={Inbox} accessibilityLabel="Inbox" onPress={() => router.navigate('/inbox')} />
          <IconButton icon={Settings} accessibilityLabel="Settings" onPress={() => router.push('/settings')} />
        </View>
      }
    />
  );
}

function StopButton({ pursuit, busy, onStop }: { pursuit: Pursuit; busy: boolean; onStop: () => void }) {
  if (!canStop(pursuit)) {
    return null;
  }
  return (
    <Button
      label="Stop"
      size="sm"
      variant={pursuit.status === 'running' ? 'danger' : 'secondary'}
      loading={busy}
      onPress={onStop}
      accessibilityLabel={`Stop ${pursuit.title}`}
    />
  );
}

export function PursuitsScreen() {
  const { space } = useTheme();
  const router = useRouter();
  const { runners, reloadPursuits } = useAppData();
  const [pursuits, setPursuits] = useState<Pursuit[] | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = new Date();

  const load = useCallback(async (): Promise<void> => {
    try {
      setPursuits(await listPursuits(api));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      fetchUserSettings(api).then(
        (settings) => setEnabled(settings.pursuits.enabled),
        () => undefined,
      );
      const timer = setInterval(() => void load(), POLL_MS);
      return () => clearInterval(timer);
    }, [load]),
  );

  const stopper = useStopPursuit((stopped) => {
    setPursuits((current) =>
      current === null ? current : current.map((entry) => (entry.id === stopped.id ? stopped : entry)),
    );
    reloadPursuits().catch(() => undefined);
  });

  const open = (pursuit: Pursuit) => router.push(`/pursuits/${pursuit.id}`);
  const toSettings = () => router.push('/settings/pursuits');
  const groups = groupPursuits(pursuits ?? []);
  const sections = [
    { key: 'running', label: 'Running', items: groups.running },
    { key: 'queued', label: 'Queued', items: groups.queued },
    { key: 'done', label: 'Done', items: groups.done },
  ].filter((section) => section.items.length > 0);
  const visibleError = error ?? stopper.error;

  return (
    <SettingsPage
      title="Pursuits"
      lede="Things Hector looks into on its own, from what it knows you care about. Each one ends with a result in your inbox."
      phoneHeader={<PhoneHeader />}
      action={
        pursuits === null || pursuits.length === 0 ? undefined : (
          <View style={[styles.wrap, { gap: space.lg }]}>
            <Button label="Pursuit settings" variant="secondary" size="sm" arrow onPress={toSettings} />
            {enabled === false ? (
              <Text variant="meta" tone="ink3">
                off · Hector starts no new ones
              </Text>
            ) : null}
          </View>
        )
      }
    >
      {visibleError !== null ? (
        <Text variant="meta" tone="danger" accessibilityRole="alert" style={{ marginTop: -space.lg }}>
          {visibleError}
        </Text>
      ) : null}
      {pursuits === null ? (
        error === null ? (
          <Ellipsis variant="meta" />
        ) : null
      ) : pursuits.length === 0 ? (
        <EmptyState
          label="How it works"
          title={enabled === false ? 'Pursuits are off.' : 'Nothing pursued yet.'}
          body={
            enabled === false
              ? 'Turn them on and Hector starts looking into things on its own, from your interests, then shows you the result.'
              : 'Hector starts these on its own from your interests: a price it saw you tracking, a plan that stalled. It works in a sandbox and shows you the result.'
          }
          action={
            <Button
              label={enabled === false ? 'Turn on in settings' : 'Pursuit settings'}
              variant={enabled === false ? 'primary' : 'secondary'}
              arrow
              onPress={toSettings}
            />
          }
        />
      ) : (
        sections.map((section, index) => (
          <Section key={section.key} ordinal={ordinal(index)} label={section.label}>
            <Index>
              {section.items.map((pursuit, row) => (
                <PursuitRow
                  key={pursuit.id}
                  pursuit={pursuit}
                  ordinal={ordinal(row)}
                  now={now}
                  runners={runners}
                  onOpen={() => open(pursuit)}
                  trailing={
                    section.key === 'done' ? (
                      <Text variant="meta" tone="ink3" style={styles.age}>
                        {relativeAge(pursuit.finishedAt ?? pursuit.createdAt, now)}
                      </Text>
                    ) : (
                      <StopButton
                        pursuit={pursuit}
                        busy={stopper.stoppingId === pursuit.id}
                        onStop={() => stopper.request(pursuit)}
                      />
                    )
                  }
                />
              ))}
            </Index>
          </Section>
        ))
      )}
      {stopper.sheet}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  wrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  age: { lineHeight: 25 },
});
