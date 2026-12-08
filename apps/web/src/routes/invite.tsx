import { ordinal } from '@hector/client/format';
import type { InviteOptionsResponse } from '@hector/protocol';
import { InviteToken } from '@hector/protocol';
import { startRegistration } from '@simplewebauthn/browser';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { CheckIcon, CopyIcon, DownloadIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, webDevice } from '~/api';
import { authErrorMessage } from '~/auth-errors';
import { AuthActions, AuthPage } from '~/components/auth/AuthPage';
import { Badge } from '~/components/ui/badge';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Label } from '~/components/ui/label';
import { Spinner } from '~/components/ui/spinner';
import { useCopyToClipboard } from '~/hooks/useCopyToClipboard';
import { useSession } from '~/session';
import { toRegistrationOptions } from '~/webauthn';

export const Route = createFileRoute('/invite')({
  component: InvitePage,
});

function codesText(codes: string[]): string {
  return `${codes.map((code, index) => `${ordinal(index)}  ${code}`).join('\n')}\n`;
}

function downloadCodes(codes: string[]): void {
  const url = URL.createObjectURL(new Blob([codesText(codes)], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hector-recovery-codes.txt';
  link.click();
  URL.revokeObjectURL(url);
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

function RecoveryCodes({ codes, onContinue }: { codes: string[]; onContinue: () => void }) {
  const [stored, setStored] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <AuthPage
      context="Passkey created"
      title="Store your recovery codes"
      description="Each code works once. If you lose this device, a code lets you add a new passkey."
    >
      <ol className="mt-6 grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-lg border border-border bg-background/55 px-4 py-3 font-mono text-sm">
        {codes.map((code, index) => (
          <li key={code} className="flex items-baseline gap-3">
            <span className="text-xs text-muted-foreground tabular-nums">{ordinal(index)}</span>
            <span className="select-all text-foreground">{code}</span>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="xs" variant="outline" onClick={() => copyToClipboard(codesText(codes))}>
          {isCopied ? <CheckIcon /> : <CopyIcon />}
          {isCopied ? 'Copied' : 'Copy all'}
        </Button>
        <Button size="xs" variant="outline" onClick={() => downloadCodes(codes)}>
          <DownloadIcon />
          Download .txt
        </Button>
      </div>
      <Label className="mt-6 flex items-center gap-2 font-normal">
        <Checkbox checked={stored} onCheckedChange={(checked) => setStored(checked === true)} />
        I've stored these codes somewhere safe
      </Label>
      <AuthActions>
        <Button size="sm" disabled={!stored} onClick={onContinue}>
          Continue
        </Button>
      </AuthActions>
    </AuthPage>
  );
}

function InvitePage() {
  const navigate = useNavigate();
  const [token, setToken] = useState<string | null>(null);
  const [invite, setInvite] = useState<InviteOptionsResponse | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const parsed = InviteToken.safeParse(location.hash.replace(/^#/, ''));
    if (!parsed.success) {
      setError('This invite link is incomplete. Open the full link you were sent.');
      return;
    }
    setToken(parsed.data);
    api.inviteOptions(parsed.data).then(setInvite, (cause: unknown) => setError(authErrorMessage(cause)));
  }, []);

  async function redeem(): Promise<void> {
    if (token === null || invite === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const registration = await startRegistration({ optionsJSON: toRegistrationOptions(invite.options) });
      const result = await api.inviteVerify({
        challengeId: invite.challengeId,
        token,
        response: { ...registration },
        device: webDevice(),
      });
      useSession.getState().signIn(result.user);
      setRecoveryCodes(result.recoveryCodes);
    } catch (cause) {
      setError(authErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (recoveryCodes !== null) {
    return <RecoveryCodes codes={recoveryCodes} onContinue={() => void navigate({ to: '/', replace: true })} />;
  }

  if (invite === null) {
    return error === null ? (
      <AuthPage title="Opening your invite" description="Checking the link with your Hector server.">
        <Spinner className="mt-6 size-5 text-muted-foreground" />
      </AuthPage>
    ) : (
      <AuthPage
        title="This invite can't be used"
        description="Ask whoever runs your Hector server for a new invite link."
        error={error}
      />
    );
  }

  return (
    <AuthPage
      title={`You're invited, ${firstName(invite.invite.name)}`}
      description="Create a passkey on this device to finish your account. No password, nothing to remember."
      error={error}
    >
      <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
        Role
        <Badge variant="outline">{invite.invite.role}</Badge>
      </div>
      <AuthActions>
        <Button size="sm" disabled={busy} onClick={() => void redeem()}>
          {busy ? 'Creating passkey…' : 'Create a passkey'}
        </Button>
      </AuthActions>
    </AuthPage>
  );
}
