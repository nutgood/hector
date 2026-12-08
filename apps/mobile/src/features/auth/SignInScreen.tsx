import { errorText } from '@hector/client/format';
import { authCodeFrom } from '@hector/client/native-callback';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, savedServerUrl, saveServerUrl } from '../../app-context';
import { AppText, AppTextInput } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { HectorMark } from '../../components/ui/HectorMark';
import { Notice } from '../../components/ui/Notice';
import { shape, useTheme } from '../../lib/theme';
import { createPkce } from '../../pkce';
import { useSession } from '../../session';
import { normalizeServerUrl } from './server-url';

const NATIVE_REDIRECT = 'hector://auth';

export function SignInScreen() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { refresh } = useSession();
  const [serverUrl, setServerUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void savedServerUrl().then(setServerUrl);
  }, []);

  async function signIn(): Promise<void> {
    const root = normalizeServerUrl(serverUrl);
    if (root.length === 0) {
      setError('Enter your server URL first · server_required');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveServerUrl(root);
      const pkce = await createPkce();
      const result = await WebBrowser.openAuthSessionAsync(
        `${root}/native-signin?challenge=${pkce.challenge}&redirect=${encodeURIComponent(NATIVE_REDIRECT)}`,
        NATIVE_REDIRECT,
        { preferEphemeralSession: true },
      );
      if (result.type !== 'success') {
        setError('Sign-in was cancelled · cancelled');
        return;
      }
      const code = authCodeFrom(result.url);
      if (code === null) {
        setError('The sign-in response was not a valid callback · invalid_callback');
        return;
      }
      await api.nativeToken({ code, verifier: pkce.verifier, device: { name: 'Hector app', client: 'native' } });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await refresh();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.flex, { backgroundColor: c.screen }]}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 56, paddingBottom: insets.bottom + 24 }]}
      >
        <View style={styles.brand}>
          <HectorMark size={14} />
          <AppText textRole="title" weight="medium" style={styles.word}>
            hector
          </AppText>
        </View>
        <View style={styles.heading}>
          <AppText textRole="largeTitle" weight="bold">
            Sign in to your server
          </AppText>
          <AppText tone="foregroundMuted">
            Hector runs on your own server. Enter its address, then confirm with your passkey in the browser.
          </AppText>
        </View>
        <View style={styles.field}>
          <AppText textRole="footnote" weight="medium">
            Server
          </AppText>
          <AppTextInput
            mono
            placeholder="https://hector.example.org"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="url"
            keyboardType="url"
            textContentType="URL"
            returnKeyType="go"
            value={serverUrl}
            onChangeText={(text) => {
              setServerUrl(text);
              setError(null);
            }}
            onSubmitEditing={() => void signIn()}
            editable={!busy}
            accessibilityLabel="Server address"
          />
        </View>
        {error !== null ? <Notice message={error} /> : null}
        <Button
          label="Continue with passkey"
          tone="primary"
          icon="person.badge.key"
          fullWidth
          loading={busy}
          onPress={() => void signIn()}
        />
        <View style={[styles.info, { borderColor: c.border, backgroundColor: c.card }]}>
          <AppText textRole="footnote" tone="foregroundMuted">
            Your passkey stays in the browser. This app gets its own session, kept in the iOS keychain.
          </AppText>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { paddingHorizontal: 20, gap: 20 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  word: { letterSpacing: -0.4 },
  heading: { gap: 8 },
  field: { gap: 8 },
  info: { borderWidth: 1, borderRadius: shape.card, padding: 16 },
});
