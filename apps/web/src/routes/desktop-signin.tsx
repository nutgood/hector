import { isDesktop, openExternal } from '@hector/client/desktop-bridge';
import {
  codeFromHash,
  DESKTOP_VERIFIER_KEY,
  desktopSignInUrl,
  finishDesktopSignIn,
} from '@hector/client/desktop-signin';
import { createPkce } from '@hector/client/pkce';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { api } from '~/api';
import { authErrorMessage } from '~/auth-errors';
import { AuthActions, AuthPage } from '~/components/auth/AuthPage';
import { Button } from '~/components/ui/button';
import { Spinner } from '~/components/ui/spinner';

type Step = { kind: 'working' } | { kind: 'waiting' } | { kind: 'failed'; message: string };

const NOT_DESKTOP = 'Open this page from Hector for Mac.';

export const Route = createFileRoute('/desktop-signin')({
  component: DesktopSignInPage,
});

async function openBrowser(): Promise<Step> {
  if (!isDesktop()) {
    return { kind: 'failed', message: NOT_DESKTOP };
  }
  try {
    const pkce = await createPkce();
    sessionStorage.setItem(DESKTOP_VERIFIER_KEY, pkce.verifier);
    await openExternal(desktopSignInUrl(location.origin, pkce.challenge));
    return { kind: 'waiting' };
  } catch (cause) {
    return { kind: 'failed', message: authErrorMessage(cause) };
  }
}

async function finish(code: string): Promise<Step> {
  const outcome = await finishDesktopSignIn(code, sessionStorage, (body) => api.nativeWebSession(body));
  if (outcome.kind === 'failed') {
    return { kind: 'failed', message: authErrorMessage(outcome.cause) };
  }
  location.replace('/');
  return { kind: 'working' };
}

function start(): Promise<Step> {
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
    return Promise.resolve({ kind: 'failed', message: 'The browser sent back an invalid sign-in.' });
  }
  return finish(code);
}

function DesktopSignInPage() {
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
      <AuthPage
        context="Desktop sign-in"
        title="Sign-in didn't finish"
        description="Start again, then confirm with your passkey in the browser that opens."
        error={step.message}
      >
        <AuthActions>
          <Button size="sm" onClick={retry}>
            Start again
          </Button>
          <Button size="sm" variant="outline" render={<Link to="/sign-in" replace />}>
            Back
          </Button>
        </AuthActions>
      </AuthPage>
    );
  }

  if (step.kind === 'waiting') {
    return (
      <AuthPage
        context="Waiting for the browser"
        title="Continue in your browser"
        description="Confirm with your passkey there. Hector signs you in here once you're through."
      >
        <AuthActions>
          <Button size="sm" variant="outline" onClick={retry}>
            Open the browser again
          </Button>
          <Button size="sm" variant="ghost" render={<Link to="/sign-in" replace />}>
            Back
          </Button>
        </AuthActions>
      </AuthPage>
    );
  }

  return (
    <AuthPage context="Desktop sign-in" title="Signing you in" description="One moment.">
      <Spinner className="mt-6 size-5 text-muted-foreground" />
    </AuthPage>
  );
}
