import { errorText } from '@hector/client/format';
import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { api, currentServerUrl } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { useTheme } from '../../lib/theme';
import { useRootNavigation } from '../../navigation';
import { disablePush, enablePush, type PushState, pushState } from '../../notifications/push-client';
import { useSession } from '../../session';
import { useDockInset } from '../home/TabDock';

const PUSH_NOTES: Partial<Record<PushState, string>> = {
  denied: 'Notifications are off for Hector. Turn them on in Settings › Notifications › Hector.',
  unconfigured: 'This build has no EAS project id, so it can’t receive push notifications.',
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function PushRow() {
  const { c } = useTheme();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    pushState(api).then(setState, (cause: unknown) => setError(errorText(cause)));
  }, []);

  async function change(enable: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      setState(enable ? await enablePush(api) : await disablePush(api));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const actionable = state === 'on' || state === 'off';
  const note = state === null ? undefined : PUSH_NOTES[state];
  return (
    <>
      <ListSection
        title="Notifications"
        footer={
          note ?? 'Pushes carry no content. They say “Needs you” or “New in your inbox”; details load in the app.'
        }
      >
        <ListRow
          icon="bell.badge"
          label="Push notifications"
          accessory={
            <Switch
              value={state === 'on'}
              disabled={!actionable || busy}
              onValueChange={(value) => void change(value)}
              trackColor={{ true: c.primary, false: undefined }}
              accessibilityLabel="Push notifications"
            />
          }
        />
      </ListSection>
      {error !== null ? <Notice message={error} /> : null}
    </>
  );
}

export function SettingsPane() {
  const navigation = useRootNavigation();
  const bottom = useDockInset();
  const { user, signOut } = useSession();
  const version = Constants.expoConfig?.version ?? '—';

  function confirmSignOut(): void {
    Alert.alert('Sign out?', `You’ll need your passkey to sign in to ${hostOf(currentServerUrl())} again.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);
  }

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
    >
      <ListSection title="Account">
        <ListRow icon="person.crop.circle" label={user?.displayName ?? 'Signed in'} detail={user?.role} />
        <ListRow icon="server.rack" label="Server" detail={hostOf(currentServerUrl())} />
      </ListSection>
      <PushRow />
      <ListSection
        title="More"
        footer="Providers, runners, secrets and integrations are coming to the app. Manage them on the web for now."
      >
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
      <View style={styles.footer}>
        <AppText textRole="caption" tone="foregroundTertiary" style={styles.center}>
          Hector includes code from T3 Code (MIT).
        </AppText>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingTop: 12, gap: 22 },
  footer: { paddingTop: 4 },
  center: { textAlign: 'center' },
});
