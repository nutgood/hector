import { startAuthentication } from '@simplewebauthn/browser';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { describeError } from '../src/api';
import { api, webDevice } from '../src/app-context';
import { screen } from '../src/styles';
import { toAuthenticationOptions } from '../src/webauthn';

type HandOffResult = { ok: true } | { ok: false; message: string };

async function isSignedIn(): Promise<boolean> {
  try {
    await api.me();
    return true;
  } catch {
    return false;
  }
}

async function handOff(challenge: string | undefined, redirect: string | undefined): Promise<HandOffResult> {
  if (redirect !== 'hector://auth') {
    return { ok: false, message: 'This sign-in request has an invalid redirect.' };
  }
  if (challenge === undefined || challenge.length === 0) {
    return { ok: false, message: 'This sign-in request is missing its challenge.' };
  }
  try {
    if (!(await isSignedIn())) {
      const options = await api.loginOptions();
      const response = await startAuthentication({ optionsJSON: toAuthenticationOptions(options.options) });
      await api.loginVerify({ challengeId: options.challengeId, response: { ...response }, device: webDevice() });
    }
    const issued = await api.nativeCode({ challenge, redirect });
    location.href = `hector://auth?code=${encodeURIComponent(issued.code)}`;
    return { ok: true };
  } catch (cause) {
    return { ok: false, message: describeError(cause) };
  }
}

export default function NativeSignInScreen() {
  const { challenge, redirect } = useLocalSearchParams<{ challenge?: string; redirect?: string }>();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    void handOff(challenge, redirect).then((result) => {
      if (result.ok) {
        setDone(true);
      } else {
        setError(result.message);
      }
    });
  }, [challenge, redirect]);

  return (
    <View style={screen.container}>
      <Text style={screen.title}>Hector</Text>
      {error !== null ? <Text style={screen.error}>{error}</Text> : null}
      {done ? <Text style={screen.body}>You can close this window and return to the app.</Text> : null}
      {!done && error === null ? <Text style={screen.muted}>Signing you in…</Text> : null}
    </View>
  );
}
