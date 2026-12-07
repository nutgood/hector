import { startAuthentication } from '@simplewebauthn/browser';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Button, Platform, Text, TextInput, View } from 'react-native';
import { describeError } from '../src/api';
import { api, savedServerUrl, saveServerUrl, webDevice } from '../src/app-context';
import { createPkce } from '../src/pkce';
import { screen } from '../src/styles';
import { toAuthenticationOptions } from '../src/webauthn';

export default function SignInScreen() {
  if (Platform.OS === 'web') {
    return <WebSignIn />;
  }
  return <NativeSignIn />;
}

function WebSignIn() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signIn(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const options = await api.loginOptions();
      const response = await startAuthentication({ optionsJSON: toAuthenticationOptions(options.options) });
      await api.loginVerify({ challengeId: options.challengeId, response: { ...response }, device: webDevice() });
      router.replace('/threads');
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={screen.container}>
      <Text style={screen.title}>Hector</Text>
      {error !== null ? <Text style={screen.error}>{error}</Text> : null}
      <Button title={busy ? 'Waiting for passkey…' : 'Sign in with passkey'} onPress={signIn} disabled={busy} />
    </View>
  );
}

const NATIVE_REDIRECT = 'hector://auth';

function authCode(url: string): string | null {
  const raw = Linking.parse(url).queryParams?.code;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function NativeSignIn() {
  const router = useRouter();
  const [serverUrl, setServerUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void savedServerUrl().then(setServerUrl);
  }, []);

  async function signIn(): Promise<void> {
    const root = serverUrl.trim().replace(/\/+$/, '');
    if (root.length === 0) {
      setError('Enter your server URL first.');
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
      );
      if (result.type !== 'success') {
        setError('Sign-in was cancelled.');
        return;
      }
      const code = authCode(result.url);
      if (code === null) {
        setError('The sign-in response carried no code.');
        return;
      }
      await api.nativeToken({ code, verifier: pkce.verifier, device: { name: 'Hector app', client: 'native' } });
      router.replace('/threads');
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={screen.container}>
      <Text style={screen.title}>Hector</Text>
      <TextInput
        style={screen.input}
        placeholder="Server URL"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        value={serverUrl}
        onChangeText={setServerUrl}
        editable={!busy}
      />
      {error !== null ? <Text style={screen.error}>{error}</Text> : null}
      <Button title={busy ? 'Signing in…' : 'Sign in'} onPress={() => void signIn()} disabled={busy} />
    </View>
  );
}
