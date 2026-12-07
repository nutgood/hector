import { startAuthentication } from '@simplewebauthn/browser';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Button, Platform, Text, TextInput, View } from 'react-native';
import { describeError } from '../src/api';
import { api, webDevice } from '../src/app-context';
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

function NativeSignIn() {
  const [serverUrl, setServerUrl] = useState('');
  const [message, setMessage] = useState<string | null>(null);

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
      />
      <Button title="Sign in" onPress={() => setMessage('Native sign-in lands in M1-06')} />
      {message !== null ? <Text style={screen.body}>{message}</Text> : null}
    </View>
  );
}
