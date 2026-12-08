import { isDesktop } from '@hector/client/desktop-bridge';
import { startAuthentication } from '@simplewebauthn/browser';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { KeyRoundIcon } from 'lucide-react';
import { useState } from 'react';
import { api, webDevice } from '~/api';
import { authErrorMessage } from '~/auth-errors';
import { AuthActions, AuthPage } from '~/components/auth/AuthPage';
import { Button } from '~/components/ui/button';
import { Spinner } from '~/components/ui/spinner';
import { safeRedirect } from '~/safe-redirect';
import { useSession } from '~/session';
import { toAuthenticationOptions } from '~/webauthn';

type SignInSearch = { redirect?: string };

export const Route = createFileRoute('/sign-in')({
  validateSearch: (search: Record<string, unknown>): SignInSearch =>
    typeof search.redirect === 'string' ? { redirect: search.redirect } : {},
  component: SignInPage,
});

function SignInPage() {
  return isDesktop() ? <DesktopSignIn /> : <WebSignIn />;
}

function WebSignIn() {
  const navigate = useNavigate();
  const { redirect } = Route.useSearch();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signIn(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const options = await api.loginOptions();
      const response = await startAuthentication({ optionsJSON: toAuthenticationOptions(options.options) });
      const result = await api.loginVerify({
        challengeId: options.challengeId,
        response: { ...response },
        device: webDevice(),
      });
      useSession.getState().signIn(result.user);
      await navigate({ to: safeRedirect(redirect), replace: true });
    } catch (cause) {
      setError(authErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPage
      title="Sign in to Hector"
      description="Hector runs on your own server. Use the passkey saved on this device."
      error={error}
    >
      <AuthActions>
        <Button disabled={busy} size="sm" onClick={() => void signIn()}>
          {busy ? <Spinner className="size-4" /> : <KeyRoundIcon />}
          {busy ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
        </Button>
        <Button size="sm" variant="outline" render={<Link to="/recover" />}>
          Use a recovery code
        </Button>
      </AuthActions>
    </AuthPage>
  );
}

function DesktopSignIn() {
  return (
    <AuthPage
      title="Sign in to Hector"
      description="Passkeys work in your browser. Sign in there and Hector for Mac picks up the session."
    >
      <AuthActions>
        <Button size="sm" render={<Link to="/desktop-signin" />}>
          Sign in with your browser
        </Button>
      </AuthActions>
    </AuthPage>
  );
}
