import { appCallbackUrl, isNativeRedirect, nativeTargetName } from '@hector/client/desktop-signin';
import type { NativeSignInRedirect } from '@hector/protocol';
import { startAuthentication } from '@simplewebauthn/browser';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { api, webDevice } from '~/api';
import { authErrorMessage } from '~/auth-errors';
import { AuthActions, AuthPage } from '~/components/auth/AuthPage';
import { Button } from '~/components/ui/button';
import { Spinner } from '~/components/ui/spinner';
import { toAuthenticationOptions } from '~/webauthn';

type HandOffSearch = { challenge?: string; redirect?: string };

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

export const Route = createFileRoute('/native-signin')({
  validateSearch: (search: Record<string, unknown>): HandOffSearch => ({
    ...(typeof search.challenge === 'string' ? { challenge: search.challenge } : {}),
    ...(typeof search.redirect === 'string' ? { redirect: search.redirect } : {}),
  }),
  component: NativeSignInPage,
});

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
    return { kind: 'failed', message: authErrorMessage(cause) };
  }
}

async function begin(challenge: string | undefined, redirect: string | undefined): Promise<Step> {
  if (!isNativeRedirect(redirect)) {
    return { kind: 'failed', message: 'This sign-in request names an app Hector does not know.' };
  }
  if (challenge === undefined || challenge.length === 0) {
    return { kind: 'failed', message: 'This sign-in request is missing its challenge.' };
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
    return { kind: 'failed', message: authErrorMessage(cause) };
  }
  return issueCode(handOff);
}

function NativeSignInPage() {
  const { challenge, redirect } = Route.useSearch();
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
      <AuthPage
        context="App sign-in"
        title="Confirm this sign-in"
        description={`This browser is signed in as ${step.account}. Continue only if you just started signing in from ${target}.`}
      >
        <AuthActions>
          <Button size="sm" onClick={proceed}>
            Continue to {target}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setStep({ kind: 'cancelled', target })}>
            Cancel
          </Button>
        </AuthActions>
      </AuthPage>
    );
  }

  if (step.kind === 'cancelled') {
    return (
      <AuthPage
        context="App sign-in"
        title="Sign-in cancelled"
        description={`Nothing was sent to ${step.target}. You can close this window.`}
      />
    );
  }

  if (step.kind === 'done') {
    return (
      <AuthPage
        context="App sign-in"
        title="You're signed in"
        description={`You can close this window and return to ${step.target}.`}
      />
    );
  }

  if (step.kind === 'failed') {
    return (
      <AuthPage
        context="App sign-in"
        title="Sign-in didn't finish"
        description="Go back to the Hector app and start again."
        error={step.message}
      />
    );
  }

  return (
    <AuthPage
      context="App sign-in"
      title="Signing you in"
      description="Confirm with the passkey on this device. The app takes over once you're through."
    >
      <Spinner className="mt-6 size-5 text-muted-foreground" />
    </AuthPage>
  );
}
