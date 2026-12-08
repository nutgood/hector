import {
  canRotateValue,
  lastUsedText,
  listSecrets,
  revokeSecret,
  rotateBody,
  secretKindLabel,
  splitSecrets,
  updateSecret,
  valueFields,
} from '@hector/client/secrets-api';
import type { Secret } from '@hector/protocol';
import { KeyRoundIcon } from 'lucide-react';
import { useState } from 'react';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, notifySuccess } from '~/lib/notify';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Spinner } from '../ui/spinner';
import { Textarea } from '../ui/textarea';
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog';
import { FieldLabel } from './controls';
import {
  MonoText,
  SettingsEmptyRow,
  SettingsLoadingRows,
  SettingsNotice,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from './SettingsLayout';

function secretDescription(secret: Secret, now: Date): string {
  const usedBy =
    secret.integrations.length === 0 ? 'not used by an integration' : `used by ${secret.integrations.join(', ')}`;
  return `${usedBy} · ${lastUsedText(secret.lastUsedAt, now)}`;
}

function RotateDialog({
  secret,
  onClose,
  onSaved,
}: {
  secret: Secret | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState('');
  const [hosts, setHosts] = useState('');
  const [synced, setSynced] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (secret !== null && synced !== secret.name) {
    setSynced(secret.name);
    setValue('');
    setHosts(secret.allowedHosts.join('\n'));
    setError(null);
  }
  const field = secret === null ? undefined : valueFields(secret.kind)[0];
  const submit = async () => {
    if (secret === null) return;
    const result = rotateBody(secret, value, hosts);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setBusy(true);
    const saved = await attempt('Could not update the secret', () => updateSecret(api, secret.name, result.body));
    setBusy(false);
    if (saved !== undefined) {
      notifySuccess(result.body.value === undefined ? 'Hosts saved' : 'Secret rotated', secret.handle);
      onSaved();
      onClose();
    }
  };
  return (
    <Dialog
      open={secret !== null}
      onOpenChange={(open) => !open && onClose()}
      onOpenChangeComplete={(open) => {
        if (!open) setSynced(null);
      }}
    >
      <DialogPopup className="max-w-lg">
        {secret === null ? null : (
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>Rotate {secret.name}</DialogTitle>
              <DialogDescription>
                Values are write-only. Hector never shows them again, and uses them only on the hosts below.
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              {canRotateValue(secret.kind) && field !== undefined ? (
                <FieldLabel label={`New ${field.label.toLowerCase()}`} hint="Leave empty to keep the current value.">
                  <Input
                    type="password"
                    autoComplete="off"
                    value={value}
                    className="font-mono"
                    onChange={(event) => setValue(event.currentTarget.value)}
                  />
                </FieldLabel>
              ) : (
                <SettingsNotice>
                  {secret.kind === 'oauth'
                    ? 'Reconnect the account from the chat that asked for it to refresh this secret.'
                    : 'Ask Hector for a new set of fields to replace these values.'}
                </SettingsNotice>
              )}
              <FieldLabel label="Allowed hosts" hint="One public hostname per line. Wildcards like *.example.com work.">
                <Textarea
                  value={hosts}
                  rows={3}
                  className="font-mono text-xs"
                  onChange={(event) => setHosts(event.currentTarget.value)}
                />
              </FieldLabel>
              {error === null ? null : <SettingsNotice tone="error">{error}</SettingsNotice>}
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? <Spinner size="sm" /> : null}
                Save
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogPopup>
    </Dialog>
  );
}

export function SecretsSettings() {
  const secrets = useResource(() => listSecrets(api), []);
  const [rotating, setRotating] = useState<Secret | null>(null);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const now = new Date();
  const { active, revoked } = splitSecrets(secrets.data ?? []);

  const revoke = (secret: Secret) =>
    setRequest({
      title: `Revoke ${secret.name}?`,
      description: (
        <>
          Integrations that use <MonoText>{secret.handle}</MonoText> stop working until Hector asks you for a new value.
          This can’t be undone.
        </>
      ),
      confirmLabel: 'Revoke secret',
      run: () =>
        attempt('Could not revoke the secret', async () => {
          await revokeSecret(api, secret.name);
          await secrets.reload();
          notifySuccess('Secret revoked', secret.handle);
        }),
    });

  return (
    <SettingsPageContainer>
      <SettingsSection
        title="Vault"
        description="Credentials Hector keeps for your integrations. You can replace or revoke them, never read them back."
      >
        {secrets.data === null ? (
          secrets.error === null ? (
            <SettingsLoadingRows rows={3} />
          ) : (
            <SettingsEmptyRow>{secrets.error}</SettingsEmptyRow>
          )
        ) : active.length === 0 ? (
          <SettingsEmptyRow>
            The vault is empty. Hector asks for a credential when an integration needs one.
          </SettingsEmptyRow>
        ) : (
          active.map((secret) => (
            <SettingsRow
              key={secret.name}
              title={
                <span className="flex min-w-0 items-center gap-2">
                  <KeyRoundIcon className="size-4 shrink-0 text-muted-foreground" />
                  <MonoText className="truncate">{secret.name}</MonoText>
                  <Badge variant="secondary">{secretKindLabel(secret.kind)}</Badge>
                  {secret.needsReconnect ? <Badge variant="error">Reconnect</Badge> : null}
                </span>
              }
              description={secretDescription(secret, now)}
              status={<MonoText className="text-xs text-muted-foreground">{secret.allowedHosts.join(' · ')}</MonoText>}
              control={
                <>
                  <Button size="xs" variant="outline" onClick={() => setRotating(secret)}>
                    Rotate
                  </Button>
                  <Button size="xs" variant="ghost-destructive" onClick={() => revoke(secret)}>
                    Revoke
                  </Button>
                </>
              }
            />
          ))
        )}
      </SettingsSection>
      {revoked.length > 0 ? (
        <SettingsSection title="Revoked">
          {revoked.map((secret) => (
            <SettingsRow
              key={secret.name}
              className="opacity-70"
              title={<MonoText className="line-through decoration-muted-foreground/60">{secret.name}</MonoText>}
              description={`${secretKindLabel(secret.kind)} · revoked`}
            />
          ))}
        </SettingsSection>
      ) : null}
      <RotateDialog secret={rotating} onClose={() => setRotating(null)} onSaved={() => void secrets.reload()} />
      <ConfirmDialog request={request} onClose={() => setRequest(null)} />
    </SettingsPageContainer>
  );
}
