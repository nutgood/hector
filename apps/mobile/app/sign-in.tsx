import { isDesktop } from '@hector/client/desktop-bridge';
import { errorText } from '@hector/client/format';
import { authCodeFrom } from '@hector/client/native-callback';
import { startAuthentication } from '@simplewebauthn/browser';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { api, savedServerUrl, saveServerUrl, webDevice } from '../src/app-context';
import { Actions, AuthLayout, ErrorLine, Hero, hostOf, Lede, webHost } from '../src/auth-ui/auth-layout';
import { createPkce } from '../src/pkce';
import { Button, TextField } from '../src/ui';
import { toAuthenticationOptions } from '../src/webauthn';

export default function SignInScreen() {
  if (Platform.OS === 'web') {
    return isDesktop() ? <DesktopSignIn /> : <WebSignIn />;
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
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout host={webHost()}>
      <Hero text={"Your household's assistant."} />
      <Lede text={'Hector runs on your own server. Sign in with the passkey on this device.'} />
      <Actions>
        <Button label="Sign in with a passkey" arrow loading={busy} onPress={() => void signIn()} />
        <Button label="Use a recovery code" variant="secondary" onPress={() => router.push('/recover')} />
      </Actions>
      <ErrorLine message={error} />
    </AuthLayout>
  );
}

function DesktopSignIn() {
  const router = useRouter();
  return (
    <AuthLayout host={webHost()}>
      <Hero text={"Your household's assistant."} />
      <Lede text={'Hector runs on your own server. Sign in with your browser, where your passkey works.'} />
      <Actions>
        <Button label="Sign in with your browser" arrow onPress={() => router.push('/desktop-signin')} />
      </Actions>
    </AuthLayout>
  );
}

const NATIVE_REDIRECT = 'hector://auth';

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
      router.replace('/threads');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout host={hostOf(serverUrl)}>
      <Hero text={"Your household's assistant."} />
      <Lede text={'Hector runs on your own server. Enter its address, then sign in with your passkey.'} />
      <TextField
        label="Server"
        placeholder="https://hector.example.org"
        mono
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        value={serverUrl}
        onChangeText={setServerUrl}
        editable={!busy}
      />
      <Actions>
        <Button label="Sign in with a passkey" arrow loading={busy} onPress={() => void signIn()} />
      </Actions>
      <ErrorLine message={error} />
    </AuthLayout>
  );
}
