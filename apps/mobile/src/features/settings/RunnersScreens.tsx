import { errorText } from '@hector/client/format';
import { lastSeenText, platformText, sortRunners } from '@hector/client/runner-format';
import { revokeRunner, updateRunner } from '@hector/client/runners-api';
import type { Runner } from '@hector/protocol';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useLayoutEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, currentServerUrl } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Pill } from '../../components/ui/Card';
import { confirmDestructive, promptText } from '../../components/ui/confirm';
import { EmptyState } from '../../components/ui/EmptyState';
import { FactRow, ThemedSwitch } from '../../components/ui/Form';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { useTheme } from '../../lib/theme';
import type { RootParamList } from '../../navigation';
import { useSession } from '../../session';
import { useAppData } from '../../state/app-data';
import { hostOf } from './host';

function pairingNote(): string {
  return `To pair a machine, run hector pair ${hostOf(currentServerUrl())} on it and approve its code in Hector on the web.`;
}

function StatusDot({ online }: { online: boolean }) {
  const { c } = useTheme();
  return <View style={[styles.dot, { backgroundColor: online ? c.successForeground : c.foregroundTertiary }]} />;
}

function useRunnersRefresh(): { refreshing: boolean; refresh: () => void } {
  const { reloadRunners } = useAppData();
  const [refreshing, setRefreshing] = useState(false);
  useFocusEffect(
    useCallback(() => {
      reloadRunners().catch((cause: unknown) => toast.error('Could not load runners', errorText(cause)));
    }, [reloadRunners]),
  );
  const refresh = useCallback(() => {
    setRefreshing(true);
    reloadRunners()
      .catch(() => undefined)
      .finally(() => setRefreshing(false));
  }, [reloadRunners]);
  return { refreshing, refresh };
}

type ListProps = NativeStackScreenProps<RootParamList, 'Runners'>;

export function RunnersScreen({ navigation }: ListProps) {
  const { runners } = useAppData();
  const { user } = useSession();
  const { refreshing, refresh } = useRunnersRefresh();
  const now = new Date();
  return (
    <ScreenScroll onRefresh={refresh} refreshing={refreshing}>
      <AppText tone="foregroundMuted">
        Machines that run shell and file tools for your chats. Hector asks before anything risky.
      </AppText>
      {runners.length === 0 ? (
        <EmptyState icon="desktopcomputer" title="Nothing paired yet" detail={pairingNote()} />
      ) : (
        <ListSection title="Runners" footer={pairingNote()}>
          {sortRunners(runners).map((runner) => (
            <ListRow
              key={runner.id}
              leading={<StatusDot online={runner.online} />}
              label={runner.name}
              description={`${platformText(runner)} · ${lastSeenText(runner, now)}`}
              accessory={
                runner.ownerId !== user?.id || runner.sharedWithHousehold ? <Pill label="Shared" /> : undefined
              }
              accessibilityLabel={`${runner.name}, ${runner.online ? 'online' : 'offline'}`}
              onPress={() => navigation.navigate('Runner', { runnerId: runner.id })}
            />
          ))}
        </ListSection>
      )}
    </ScreenScroll>
  );
}

type DetailProps = NativeStackScreenProps<RootParamList, 'Runner'>;

export function RunnerScreen({ navigation, route }: DetailProps) {
  const { runners, reloadRunners } = useAppData();
  const { user } = useSession();
  const { refreshing, refresh } = useRunnersRefresh();
  const runner: Runner | undefined = runners.find((entry) => entry.id === route.params.runnerId);
  const [saving, setSaving] = useState(false);
  const title = runner?.name ?? 'Runner';

  useLayoutEffect(() => {
    navigation.setOptions({ title });
  }, [navigation, title]);

  if (runner === undefined) {
    return (
      <ScreenScroll>
        <EmptyState icon="desktopcomputer" title="Runner not found" detail="It may have been revoked." />
      </ScreenScroll>
    );
  }
  const current = runner;
  const mine = current.ownerId === user?.id;

  async function save(patch: { name?: string; sharedWithHousehold?: boolean }, message: string): Promise<void> {
    setSaving(true);
    try {
      await updateRunner(api, current.id, patch);
      await reloadRunners();
      toast.success(message);
    } catch (cause) {
      toast.error('Could not save the runner', errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  function rename(): void {
    promptText('Rename runner', undefined, current.name, (name) => {
      if (name.length > 0 && name !== current.name) void save({ name }, `Renamed to ${name}`);
    });
  }

  function revoke(): void {
    confirmDestructive({
      title: `Revoke ${current.name}?`,
      message: 'The device loses access at once. Pair it again to bring it back.',
      confirmLabel: 'Revoke runner',
      onConfirm: () => {
        revokeRunner(api, current.id).then(
          () => {
            toast.success('Runner revoked', current.name);
            void reloadRunners().catch(() => undefined);
            navigation.goBack();
          },
          (cause: unknown) => toast.error('Could not revoke the runner', errorText(cause)),
        );
      },
    });
  }

  return (
    <ScreenScroll onRefresh={refresh} refreshing={refreshing}>
      <ListSection>
        <FactRow label="Status">
          <View style={styles.status}>
            <StatusDot online={current.online} />
            <AppText textRole="footnote">{lastSeenText(current, new Date())}</AppText>
          </View>
        </FactRow>
        <FactRow label="Kind">{current.kind === 'personal' ? 'Personal' : 'Sandbox'}</FactRow>
        <FactRow label="Platform" mono>
          {platformText(current)}
        </FactRow>
        <FactRow label="Tools" mono>
          {current.capabilities.length > 0 ? current.capabilities.join(' · ') : 'none'}
        </FactRow>
        <FactRow label="Allowed dirs" mono>
          {current.allowedDirs.length > 0 ? current.allowedDirs.join('\n') : 'Reported when the runner connects'}
        </FactRow>
      </ListSection>
      {mine ? (
        <>
          <ListSection footer="Members can pick a shared runner in their chats. Only you can change it.">
            <ListRow icon="pencil" label="Name" detail={current.name} onPress={rename} disabled={saving} />
            <ListRow
              icon="person.2"
              label="Share with household"
              accessory={
                <ThemedSwitch
                  value={current.sharedWithHousehold}
                  disabled={saving}
                  onValueChange={(next) =>
                    void save({ sharedWithHousehold: next }, next ? 'Shared with the household' : 'No longer shared')
                  }
                  accessibilityLabel="Share with household"
                />
              }
            />
          </ListSection>
          <ListSection>
            <ListRow icon="xmark.octagon" label="Revoke runner" tone="danger" chevron={false} onPress={revoke} />
          </ListSection>
        </>
      ) : (
        <AppText textRole="footnote" tone="foregroundMuted">
          Shared with you by its owner. Only they can rename or revoke it.
        </AppText>
      )}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  dot: { width: 9, height: 9, borderRadius: 5 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
