import { startRegistration } from '@simplewebauthn/browser';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { api, webDevice } from '~/api';
import { authErrorMessage } from '~/auth-errors';
import { AuthActions, AuthPage } from '~/components/auth/AuthPage';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { useSession } from '~/session';
import { toRegistrationOptions } from '~/webauthn';

export const Route = createFileRoute('/recover')({
  component: RecoverPage,
});

function RecoverPage() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function recover(): Promise<void> {
    const normalized = code.trim();
    if (normalized.length === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const options = await api.recoveryOptions(normalized);
      const registration = await startRegistration({ optionsJSON: toRegistrationOptions(options.options) });
      const result = await api.recoveryVerify({
        challengeId: options.challengeId,
        code: normalized,
        response: { ...registration },
        device: webDevice(),
      });
      useSession.getState().signIn(result.user);
      setRemaining(result.remainingRecoveryCodes);
    } catch (cause) {
      setError(authErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (remaining !== null) {
    return (
      <AuthPage
        title="New passkey created"
        description={`You have ${remaining} recovery ${remaining === 1 ? 'code' : 'codes'} left. Each one works once.`}
      >
        <AuthActions>
          <Button size="sm" onClick={() => void navigate({ to: '/', replace: true })}>
            Continue
          </Button>
        </AuthActions>
      </AuthPage>
    );
  }

  return (
    <AuthPage
      title="Recover access"
      description="Enter one of your recovery codes, then create a new passkey on this device."
      error={error}
    >
      <form
        className="mt-6 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void recover();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="recovery-code">Recovery code</Label>
          <Input
            id="recovery-code"
            nativeInput
            autoCapitalize="characters"
            autoComplete="one-time-code"
            autoCorrect="off"
            spellCheck={false}
            className="font-mono"
            placeholder="XXXX-XXXX-XXXX-XXXX"
            disabled={busy}
            value={code}
            onChange={(event) => setCode(event.currentTarget.value)}
          />
        </div>
        <AuthActions>
          <Button type="submit" size="sm" disabled={busy || code.trim().length === 0}>
            {busy ? 'Creating passkey…' : 'Create a new passkey'}
          </Button>
          <Button size="sm" variant="ghost" render={<Link to="/sign-in" replace />}>
            Back to sign-in
          </Button>
        </AuthActions>
      </form>
    </AuthPage>
  );
}
