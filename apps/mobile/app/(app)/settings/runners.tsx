import type { Runner } from '@hector/protocol';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAppData } from '../../../src/chat-ui/app-data';
import { errorText } from '../../../src/chat-ui/format';
import { runnerCode } from '../../../src/runners-api';
import { lastSeenText, platformText, sortRunners } from '../../../src/settings-ui/runner-format';
import { PairSheet, RunnerBadges, RunnerDetailSheet } from '../../../src/settings-ui/runner-sheets';
import { SettingsPage } from '../../../src/settings-ui/settings-page';
import { Button, EmptyState, Index, IndexRow, StatusDot, Text, useIsWide, useTheme, useToast } from '../../../src/ui';

function RunnerRow({ runner, mine, onPress }: { runner: Runner; mine: boolean; onPress: () => void }) {
  const { space } = useTheme();
  const wide = useIsWide();
  const status = <StatusDot label={runner.online ? 'online' : 'offline'} tone={runner.online ? 'success' : 'ink3'} />;
  const open = (
    <Text variant="meta" tone="ink2">
      Open →
    </Text>
  );
  return (
    <IndexRow
      id={runnerCode(runner)}
      title={runner.name}
      prominent
      description={platformText(runner)}
      monoDescription
      detail={lastSeenText(runner, new Date())}
      onPress={onPress}
      accessibilityLabel={`${runner.name}, ${runner.online ? 'online' : 'offline'}`}
      trailing={
        <View style={[styles.row, { gap: wide ? space.xl : space.md }]}>
          <View style={[styles.trailing, { gap: space.sm }]}>
            {status}
            <RunnerBadges runner={runner} mine={mine} />
            {wide ? null : open}
          </View>
          {wide ? open : null}
        </View>
      }
    />
  );
}

export default function RunnersScreen() {
  const { space } = useTheme();
  const toast = useToast();
  const { me, runners, reloadRunners } = useAppData();
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<Runner | null>(null);
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    reloadRunners()
      .then(() => setError(null))
      .catch((cause: unknown) => setError(errorText(cause)))
      .finally(() => setLoaded(true));
  }, [reloadRunners]);

  const pairButton = <Button label="Pair a device" arrow onPress={() => setPairing(true)} />;

  return (
    <SettingsPage
      title="Runners"
      lede="Devices that run shell and file tools for your chats. Hector asks before anything risky."
      backLabel="settings"
      action={pairButton}
    >
      <View style={{ gap: space.md }}>
        {loaded && runners.length === 0 ? (
          <EmptyState
            label="No runners"
            title="Nothing paired yet."
            body="Pair a Mac or Linux machine so Hector can run commands and edit files there."
          />
        ) : (
          <Index>
            {sortRunners(runners).map((runner) => (
              <RunnerRow
                key={runner.id}
                runner={runner}
                mine={runner.ownerId === me?.id}
                onPress={() => setSelected(runner)}
              />
            ))}
          </Index>
        )}
        {error !== null ? (
          <Text variant="meta" tone="danger">
            {error}
          </Text>
        ) : null}
      </View>

      <RunnerDetailSheet
        runner={selected}
        mine={selected !== null && selected.ownerId === me?.id}
        onDismiss={() => setSelected(null)}
        onChanged={(message) => {
          setSelected(null);
          toast(message);
          void reloadRunners().catch(() => undefined);
        }}
      />
      <PairSheet
        visible={pairing}
        onDismiss={() => setPairing(false)}
        onPaired={() => void reloadRunners().catch(() => undefined)}
      />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  trailing: { alignItems: 'flex-end' },
  row: { flexDirection: 'row', alignItems: 'flex-start' },
});
