import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import { pursuitSettingsSummary } from '@hector/client/pursuit-format';
import { runnerSummary } from '@hector/client/runner-format';
import Constants from 'expo-constants';
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { api, currentServerUrl } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { ThemedSwitch } from '../../components/ui/Form';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { toast } from '../../components/ui/Toast';
import { useTheme } from '../../lib/theme';
import { useResource } from '../../lib/use-resource';
import { useRootNavigation } from '../../navigation';
import { useSession } from '../../session';
import { useAppData } from '../../state/app-data';
import { useDockInset } from '../home/TabDock';
import { hostOf } from './host';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    parts.length > 1 ? `${parts[0]?.[0] ?? ''}${parts.at(-1)?.[0] ?? ''}` : (parts[0]?.slice(0, 2) ?? '?');
  return letters.toUpperCase();
}

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const { c } = useTheme();
  return (
    <View
      style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: c.primaryWash }]}
    >
      <AppText textRole={size > 44 ? 'headline' : 'footnote'} weight="bold" tone="primaryText">
        {initials(name)}
      </AppText>
    </View>
  );
}

export function SettingsPane() {
  const navigation = useRootNavigation();
  const bottom = useDockInset();
  const { user, signOut } = useSession();
  const { runners, reloadRunners } = useAppData();
  const settings = useResource(() => fetchUserSettings(api));
  const version = Constants.expoConfig?.version ?? '—';
  const bypass = settings.data?.bypassApprovals ?? false;

  function confirmSignOut(): void {
    Alert.alert('Sign out?', `You’ll need your passkey to sign in to ${hostOf(currentServerUrl())} again.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);
  }

  async function toggleBypass(next: boolean): Promise<void> {
    const previous = settings.data;
    if (previous === null) return;
    settings.setData({ ...previous, bypassApprovals: next });
    try {
      settings.setData(await saveUserSettings(api, { bypassApprovals: next }));
    } catch (cause) {
      settings.setData(previous);
      toast.error('Could not save approvals', errorText(cause));
    }
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
      refreshControl={
        <RefreshControl
          refreshing={settings.refreshing}
          onRefresh={() => {
            settings.refresh();
            reloadRunners().catch(() => undefined);
          }}
        />
      }
    >
      <ListSection>
        <ListRow
          leading={<Avatar name={user?.displayName ?? '?'} />}
          label={user?.displayName ?? 'Signed in'}
          description={`${user?.email ?? hostOf(currentServerUrl())} · ${user?.role === 'admin' ? 'Admin' : 'Member'}`}
          onPress={() => navigation.navigate('Account')}
        />
      </ListSection>
      <ListSection title="Hector">
        <ListRow icon="bell.badge" label="Notifications" onPress={() => navigation.navigate('Notifications')} />
        <ListRow icon="cpu" label="Models" onPress={() => navigation.navigate('Models')} />
        <ListRow
          icon="scope"
          label="Pursuits"
          detail={settings.data === null ? undefined : pursuitSettingsSummary(settings.data.pursuits)}
          onPress={() => navigation.navigate('PursuitSettings')}
        />
        <ListRow icon="calendar.badge.clock" label="Jobs" onPress={() => navigation.navigate('Jobs')} />
      </ListSection>
      <ListSection title="Connections">
        <ListRow
          icon="desktopcomputer"
          label="Runners"
          detail={runners.length === 0 ? undefined : runnerSummary(runners)}
          onPress={() => navigation.navigate('Runners')}
        />
        <ListRow icon="key" label="Secrets" onPress={() => navigation.navigate('Secrets')} />
        <ListRow
          icon="puzzlepiece.extension"
          label="Integrations"
          onPress={() => navigation.navigate('Integrations')}
        />
      </ListSection>
      <ListSection
        title="Approvals"
        footer="Even with bypass on, Hector still asks before acting on pages or files it read from the web."
      >
        <ListRow
          icon="checkmark.shield"
          label="Bypass approvals"
          description="Run device tools without asking"
          accessory={
            <ThemedSwitch
              value={bypass}
              disabled={settings.data === null}
              onValueChange={(next) => void toggleBypass(next)}
              accessibilityLabel="Bypass approvals"
            />
          }
        />
      </ListSection>
      <ListSection title="About">
        <ListRow icon="doc.text" label="Open source licenses" onPress={() => navigation.navigate('Licenses')} />
        <ListRow icon="info.circle" label="Version" detail={version} />
      </ListSection>
      <ListSection>
        <ListRow
          icon="rectangle.portrait.and.arrow.right"
          label="Sign out"
          tone="danger"
          chevron={false}
          onPress={confirmSignOut}
        />
      </ListSection>
      <AppText textRole="caption" tone="foregroundTertiary" style={styles.center}>
        Hector includes code from T3 Code (MIT).
      </AppText>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingTop: 12, gap: 22 },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
});
