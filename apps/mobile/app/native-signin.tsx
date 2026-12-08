import { appCallbackUrl, isNativeRedirect, nativeTargetName } from '@hector/client/desktop-signin';
import { errorText } from '@hector/client/format';
import type { NativeSignInRedirect } from '@hector/protocol';
import { startAuthentication } from '@simplewebauthn/browser';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { api, webDevice } from '../src/app-context';
import { Actions, AuthLayout, ErrorLine, Hero, Lede, webHost } from '../src/auth-ui/auth-layout';
import { Button, Ellipsis } from '../src/ui';
import { toAuthenticationOptions } from '../src/webauthn';

interface HandOff {
  challenge: string;
  redirect: NativeSignInRedirect;
}

type Step =
  | { kind: 'working' }
  | { kind: 'confirm'; handOff: HandOff; account: string }
  | { kind: 'done'; target: string }
  | { kind: 'cancelled'; target: string }
  | { kind: 'failed'; message: string };

async function signedInAccount(): Promise<string | null> {
  try {
    return (await api.me()).user.displayName;
  } catch {
    return null;
  }
}

async function issueCode(handOff: HandOff): Promise<Step> {
  try {
    const issued = await api.nativeCode(handOff);
    location.href = appCallbackUrl(handOff.redirect, issued.code);
    return { kind: 'done', target: nativeTargetName(handOff.redirect) };
  } catch (cause) {
    return { kind: 'failed', message: errorText(cause) };
  }
}

async function begin(challenge: string | undefined, redirect: string | undefined): Promise<Step> {
  if (!isNativeRedirect(redirect)) {
    return { kind: 'failed', message: 'This sign-in request has an invalid redirect · invalid_redirect' };
  }
  if (challenge === undefined || challenge.length === 0) {
    return { kind: 'failed', message: 'This sign-in request is missing its challenge · missing_challenge' };
  }
  const handOff = { challenge, redirect };
  const account = await signedInAccount();
  if (account !== null) {
    return { kind: 'confirm', handOff, account };
  }
  try {
    const options = await api.loginOptions();
    const response = await startAuthentication({ optionsJSON: toAuthenticationOptions(options.options) });
    await api.loginVerify({ challengeId: options.challengeId, response: { ...response }, device: webDevice() });
  } catch (cause) {
    return { kind: 'failed', message: errorText(cause) };
  }
  return issueCode(handOff);
}

export default function NativeSignInScreen() {
  const { challenge, redirect } = useLocalSearchParams<{ challenge?: string; redirect?: string }>();
  const [step, setStep] = useState<Step>({ kind: 'working' });

  useEffect(() => {
    void begin(challenge, redirect).then(setStep);
  }, [challenge, redirect]);

  if (step.kind === 'confirm') {
    const target = nativeTargetName(step.handOff.redirect);
    const proceed = (): void => {
      setStep({ kind: 'working' });
      void issueCode(step.handOff).then(setStep);
    };
    return (
      <AuthLayout host={webHost()} status="app sign-in">
        <Hero text={'Confirm this sign-in.'} />
        <Lede
          text={`This browser is signed in as ${step.account}. Continue only if you just started signing in from ${target}.`}
        />
        <Actions>
          <Button label={`Continue to ${target}`} arrow onPress={proceed} />
          <Button label="Cancel" variant="secondary" onPress={() => setStep({ kind: 'cancelled', target })} />
        </Actions>
      </AuthLayout>
    );
  }

  if (step.kind === 'cancelled') {
    return (
      <AuthLayout host={webHost()} status="app sign-in cancelled">
        <Hero text={'Sign-in cancelled.'} />
        <Lede text={`Nothing was sent to ${step.target}. You can close this window.`} />
      </AuthLayout>
    );
  }

  if (step.kind === 'done') {
    return (
      <AuthLayout host={webHost()} status="handed off to the app">
        <Hero text={"You're signed in."} />
        <Lede text={`You can close this window and return to ${step.target}.`} />
      </AuthLayout>
    );
  }

  if (step.kind === 'failed') {
    return (
      <AuthLayout host={webHost()} status="app sign-in">
        <Hero text={"Sign-in didn't finish."} />
        <Lede text={'Go back to the Hector app and start again.'} />
        <ErrorLine message={step.message} />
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
