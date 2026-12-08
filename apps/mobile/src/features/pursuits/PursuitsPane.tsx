import { fetchUserSettings } from '@hector/client/approvals-api';
import { groupPursuits } from '@hector/client/pursuit-format';
import { listPursuits } from '@hector/client/pursuits-api';
import type { Pursuit } from '@hector/protocol';
import { Fragment, useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { HeaderButton } from '../../components/ui/HeaderButton';
import { Notice } from '../../components/ui/Notice';
import { useTheme } from '../../lib/theme';
import { useResource } from '../../lib/use-resource';
import { useRootNavigation } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { useDockInset } from '../home/TabDock';
import { PursuitRow } from './pursuit-ui';

const POLL_MS = 10_000;

function Group({ label, pursuits, onChanged }: { label: string; pursuits: Pursuit[]; onChanged: () => void }) {
  const { c } = useTheme();
  const navigation = useRootNavigation();
  const { runners } = useAppData();
  const now = new Date();
  if (pursuits.length === 0) {
    return null;
  }
  return (
    <View style={styles.group}>
      <View style={styles.groupHeader}>
        <AppText textRole="footnote" weight="medium" tone="foregroundMuted" accessibilityRole="header">
          {label}
        </AppText>
        <AppText textRole="footnote" tone="foregroundTertiary">
          {pursuits.length}
        </AppText>
      </View>
      {pursuits.map((pursuit, index) => (
        <Fragment key={pursuit.id}>
          {index > 0 ? <View style={[styles.divider, { backgroundColor: c.separator }]} /> : null}
          <PursuitRow
            pursuit={pursuit}
            now={now}
            runners={runners}
            onPress={() => navigation.navigate('Pursuit', { pursuitId: pursuit.id })}
            onStopped={onChanged}
          />
        </Fragment>
      ))}
    </View>
  );
}

export function PursuitsPane() {
  const { c } = useTheme();
  const navigation = useRootNavigation();
  const bottom = useDockInset();
  const { reloadPursuits } = useAppData();
  const pursuits = useResource(() => listPursuits(api));
  const settings = useResource(() => fetchUserSettings(api));
  const [, setTick] = useState(0);

  const live = pursuits.data?.some((pursuit) => pursuit.status === 'running' || pursuit.status === 'queued') ?? false;
  const { reload } = pursuits;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      void reload();
      setTick((tick) => tick + 1);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [live, reload]);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <HeaderButton
          icon="slider.horizontal.3"
          accessibilityLabel="Pursuit settings"
          onPress={() => navigation.navigate('PursuitSettings')}
        />
      ),
    });
    return () => navigation.setOptions({ headerRight: undefined });
  }, [navigation]);

  const changed = () => {
    void reload();
    reloadPursuits().catch(() => undefined);
  };
  const groups = groupPursuits(pursuits.data ?? []);
  const flags = settings.data;
  const off = flags !== null && !flags.pursuits.enabled;
  const list = pursuits.data;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: bottom }}
      refreshControl={<RefreshControl refreshing={pursuits.refreshing} onRefresh={pursuits.refresh} />}
    >
      {flags?.pursuitsPaused === true ? (
        <View style={styles.notice}>
          <Notice
            tone="warning"
            message="Paused by your admin. Nothing new starts while the pause is on; queued pursuits run once it is lifted."
          />
        </View>
      ) : null}
      {off && list !== null && list.length > 0 ? (
        <View style={styles.notice}>
          <Notice
            tone="warning"
            message="Pursuits are off. Hector starts no new ones; turn them back on in Pursuit settings."
          />
        </View>
      ) : null}
      {pursuits.error !== null ? (
        <View style={styles.notice}>
          <Notice message={pursuits.error} />
        </View>
      ) : null}
      {list === null && pursuits.error === null ? (
        <ActivityIndicator style={styles.loading} color={c.foregroundMuted} />
      ) : null}
      {list !== null && list.length === 0 ? (
        <EmptyState
          icon={off ? 'power' : 'scope'}
          title={off ? 'Pursuits are off' : 'No pursuits yet'}
          detail={
            off
              ? 'Turn them on and Hector starts looking into things on its own, from your interests, then shows you the result.'
              : 'Hector starts these on its own from your interests: a price you track, a plan that stalled. It works in a sandbox and posts the result to your inbox.'
          }
          action={
            <Button
              label={off ? 'Turn on in settings' : 'Pursuit settings'}
              tone={off ? 'primary' : 'secondary'}
              onPress={() => navigation.navigate('PursuitSettings')}
            />
          }
        />
      ) : null}
      <Group label="Running" pursuits={groups.running} onChanged={changed} />
      <Group label="Queued" pursuits={groups.queued} onChanged={changed} />
      <Group label="Done" pursuits={groups.done} onChanged={changed} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  notice: { paddingHorizontal: 20, paddingTop: 12 },
  loading: { marginTop: 48 },
  group: { paddingTop: 12 },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 4,
  },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 48 },
});
