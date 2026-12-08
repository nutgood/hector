import { startAuthentication } from '@simplewebauthn/browser';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { api, webDevice } from '../src/app-context';
import { AuthLayout, ErrorLine, Hero, Lede, webHost } from '../src/auth-ui/auth-layout';
import { errorText } from '../src/chat-ui/format';
import { appCallbackUrl, isNativeRedirect } from '../src/desktop-signin';
import { Ellipsis } from '../src/ui';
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
  if (!isNativeRedirect(redirect)) {
    return { ok: false, message: 'This sign-in request has an invalid redirect · invalid_redirect' };
  }
  if (challenge === undefined || challenge.length === 0) {
    return { ok: false, message: 'This sign-in request is missing its challenge · missing_challenge' };
  }
  try {
    if (!(await isSignedIn())) {
      const options = await api.loginOptions();
      const response = await startAuthentication({ optionsJSON: toAuthenticationOptions(options.options) });
      await api.loginVerify({ challengeId: options.challengeId, response: { ...response }, device: webDevice() });
    }
    const issued = await api.nativeCode({ challenge, redirect });
    location.href = appCallbackUrl(redirect, issued.code);
    return { ok: true };
  } catch (cause) {
    return { ok: false, message: errorText(cause) };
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

  if (done) {
    return (
      <AuthLayout host={webHost()} status="handed off to the app">
        <Hero text={"You're signed in."} />
        <Lede text={'You can close this window and return to the Hector app.'} />
      </AuthLayout>
    );
  }

  if (error !== null) {
    return (
      <AuthLayout host={webHost()} status="app sign-in">
        <Hero text={"Sign-in didn't finish."} />
        <Lede text={'Go back to the Hector app and start again.'} />
        <ErrorLine message={error} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout host={webHost()} status="app sign-in">
      <Hero text={'Signing you in.'} />
      <Lede text={"Confirm with the passkey on this device. The app takes over once you're through."} />
      <Ellipsis variant="meta" />
    </AuthLayout>
  );
}
