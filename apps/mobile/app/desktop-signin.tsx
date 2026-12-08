import { isDesktop, openExternal } from '@hector/client/desktop-bridge';
import {
  codeFromHash,
  DESKTOP_VERIFIER_KEY,
  desktopSignInUrl,
  finishDesktopSignIn,
} from '@hector/client/desktop-signin';
import { errorText } from '@hector/client/format';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { api } from '../src/app-context';
import { Actions, AuthLayout, ErrorLine, Hero, Lede, webHost } from '../src/auth-ui/auth-layout';
import { createPkce } from '../src/pkce';
import { Button, Ellipsis } from '../src/ui';

type Step = { kind: 'working' } | { kind: 'waiting' } | { kind: 'failed'; message: string };

const NOT_DESKTOP = 'Open this page from the Hector desktop app · not_desktop';

async function openBrowser(): Promise<Step> {
  if (Platform.OS !== 'web' || !isDesktop()) {
    return { kind: 'failed', message: NOT_DESKTOP };
  }
  try {
    const pkce = await createPkce();
    sessionStorage.setItem(DESKTOP_VERIFIER_KEY, pkce.verifier);
    await openExternal(desktopSignInUrl(location.origin, pkce.challenge));
    return { kind: 'waiting' };
  } catch (cause) {
    return { kind: 'failed', message: errorText(cause) };
  }
}

async function finish(code: string): Promise<Step> {
  const outcome = await finishDesktopSignIn(code, sessionStorage, (body) => api.nativeWebSession(body));
  if (outcome.kind === 'failed') {
    return { kind: 'failed', message: errorText(outcome.cause) };
  }
  location.replace('/');
  return { kind: 'working' };
}

function start(): Promise<Step> {
  if (Platform.OS !== 'web') {
    return Promise.resolve({ kind: 'failed', message: NOT_DESKTOP });
  }
  const hash = location.hash;
  if (hash.length <= 1) {
    return openBrowser();
  }
  history.replaceState(null, '', location.pathname);
  if (sessionStorage.getItem(DESKTOP_VERIFIER_KEY) === null) {
    location.replace('/');
    return Promise.resolve({ kind: 'working' });
  }
  const code = codeFromHash(hash);
  if (code === null) {
    return Promise.resolve({ kind: 'failed', message: 'The browser sent back an invalid sign-in · invalid_callback' });
  }
  return finish(code);
}

export default function DesktopSignInScreen() {
  const router = useRouter();
  const [step, setStep] = useState<Step>({ kind: 'working' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    void start().then(setStep);
  }, []);

  // The shell hands the code over by navigating to this same page with a new hash, which doesn't reload it.
  useEffect(() => {
    if (Platform.OS !== 'web') {
      return;
    }
    const onHashChange = (): void => {
      if (location.hash.length > 1) {
        setStep({ kind: 'working' });
        void start().then(setStep);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  function retry(): void {
    setStep({ kind: 'working' });
    void openBrowser().then(setStep);
  }

  if (step.kind === 'failed') {
    return (
      <AuthLayout host={webHost()} status="desktop sign-in">
        <Hero text={"Sign-in didn't finish."} />
        <Lede text={'Start again, then confirm with your passkey in the browser that opens.'} />
        <Actions>
          <Button label="Start again" arrow onPress={retry} />
          <Button label="Back" variant="secondary" onPress={() => router.replace('/sign-in')} />
        </Actions>
        <ErrorLine message={step.message} />
      </AuthLayout>
    );
  }

  if (step.kind === 'waiting') {
    return (
      <AuthLayout host={webHost()} status="waiting for the browser">
        <Hero text={'Continue in your browser.'} />
        <Lede text={"Confirm with your passkey there. Hector signs you in here once you're through."} />
        <Actions>
          <Button label="Open the browser again" variant="secondary" onPress={retry} />
          <Button label="Back" variant="ghost" onPress={() => router.replace('/sign-in')} />
        </Actions>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout host={webHost()} status="desktop sign-in">
      <Hero text={'Signing you in.'} />
      <Lede text={'One moment.'} />
      <Ellipsis variant="meta" />
    </AuthLayout>
  );
}
