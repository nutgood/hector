import {
  activeDevices,
  deletePasskey,
  deviceClientLabel,
  listDevices,
  listPasskeys,
  passkeyOptions,
  recoveryCodesText,
  regenerateRecoveryCodes,
  renamePasskey,
  revokeDevice,
  revokeOtherDevices,
  updateDisplayName,
  verifyPasskey,
} from '@hector/client/account-api';
import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import { timeAgo } from '@hector/client/format';
import type { Device, Passkey } from '@hector/protocol';
import { startRegistration } from '@simplewebauthn/browser';
import { useNavigate } from '@tanstack/react-router';
import {
  DownloadIcon,
  KeyRoundIcon,
  LaptopIcon,
  LogOutIcon,
  PencilIcon,
  PlusIcon,
  SmartphoneIcon,
  TerminalIcon,
} from 'lucide-react';
import { useState } from 'react';
import { api, signOut } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, notifySuccess } from '~/lib/notify';
import { useSession } from '~/session';
import { setThemePreference, type ThemePreference, useThemePreference } from '~/theme';
import { toRegistrationOptions } from '~/webauthn';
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '../ui/select';
import { Spinner } from '../ui/spinner';
import { Switch } from '../ui/switch';
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog';
import { CommitInput, CopyButton } from './controls';
import {
  SettingsEmptyRow,
  SettingsLoadingRows,
  SettingsNotice,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from './SettingsLayout';

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function ProfileSection() {
  const user = useSession((state) => state.user);
  if (user === null) return null;
  return (
    <SettingsSection title="Profile">
      <SettingsRow
        title="Display name"
        description="How Hector and your household see you."
        control={
          <CommitInput
            label="Display name"
            value={user.displayName}
            onCommit={(name) =>
              void attempt('Could not rename you', async () => {
                useSession.getState().signIn(await updateDisplayName(api, name));
                notifySuccess('Name saved');
              })
            }
          />
        }
      />
      <SettingsRow
        title="Email"
        description="Used only to label your invite. Hector never emails you."
        control={<span className="text-sm text-muted-foreground">{user.email ?? 'None on file'}</span>}
      />
      <SettingsRow
        title="Role"
        description={user.role === 'admin' ? 'You manage this instance.' : 'A member of this household.'}
        control={
          <Badge variant={user.role === 'admin' ? 'info' : 'secondary'}>
            {user.role === 'admin' ? 'Admin' : 'Member'}
          </Badge>
        }
      />
    </SettingsSection>
  );
}

function AppearanceSection() {
  const theme = useThemePreference();
  return (
    <SettingsSection title="Appearance">
      <SettingsRow
        title="Theme"
        description="Saved on this device."
        control={
          <Select value={theme} onValueChange={(value) => setThemePreference(value as ThemePreference)}>
            <SelectTrigger size="sm" className="w-full sm:w-40" aria-label="Theme">
              <SelectValue>{THEMES.find((option) => option.value === theme)?.label}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {THEMES.map((option) => (
                <SelectItem hideIndicator key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
    </SettingsSection>
  );
}

function ApprovalsSection() {
  const settings = useResource(() => fetchUserSettings(api), []);
  const bypass = settings.data?.bypassApprovals ?? false;
  return (
    <SettingsSection title="Approvals">
      <SettingsRow
        title="Bypass approvals"
        description="Run device tools without asking. Hector still asks before acting on pages or files it read from the web."
        control={
          <Switch
            aria-label="Bypass approvals"
            checked={bypass}
            disabled={settings.data === null}
            onCheckedChange={(next) =>
              void attempt('Could not save approvals', async () => {
                settings.setData(await saveUserSettings(api, { bypassApprovals: next }));
              })
            }
          />
        }
      />
    </SettingsSection>
  );
}

function DeviceIcon({ device }: { device: Device }) {
  const Icon = device.client === 'native' ? SmartphoneIcon : device.client === 'cli' ? TerminalIcon : LaptopIcon;
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

function DevicesSection({ confirm }: { confirm: (request: ConfirmRequest) => void }) {
  const navigate = useNavigate();
  const devices = useResource(() => listDevices(api), []);
  const now = new Date();
  const active = activeDevices(devices.data ?? []);

  const revoke = (device: Device) =>
    confirm({
      title: `Sign out ${device.name}?`,
      description: 'It has to sign in again with a passkey before it can use Hector.',
      confirmLabel: 'Sign out device',
      run: () =>
        attempt('Could not sign out the device', async () => {
          await revokeDevice(api, device.id);
          await devices.reload();
          notifySuccess('Device signed out', device.name);
        }),
    });

  const signOutEverywhere = () =>
    confirm({
      title: 'Sign out everywhere?',
      description: 'Every device signed in to your account is signed out, including this one.',
      confirmLabel: 'Sign out everywhere',
      run: () =>
        attempt('Could not sign out everywhere', async () => {
          await revokeOtherDevices(api, devices.data ?? []);
          await signOut();
          await navigate({ to: '/sign-in', replace: true });
        }),
    });

  return (
    <SettingsSection
      title="Devices"
      description="Browsers and apps signed in to your account."
      headerAction={
        <Button size="xs" variant="ghost" onClick={signOutEverywhere} disabled={devices.data === null}>
          <LogOutIcon />
          Sign out everywhere
        </Button>
      }
    >
      {devices.data === null ? (
        devices.error === null ? (
          <SettingsLoadingRows rows={2} />
        ) : (
          <SettingsEmptyRow>{devices.error}</SettingsEmptyRow>
        )
      ) : active.length === 0 ? (
        <SettingsEmptyRow>No signed-in devices.</SettingsEmptyRow>
      ) : (
        active.map((device) => (
          <SettingsRow
            key={device.id}
            title={
              <span className="flex min-w-0 items-center gap-2">
                <DeviceIcon device={device} />
                <span className="truncate">{device.name}</span>
                {device.current ? <Badge variant="success">This device</Badge> : null}
              </span>
            }
            description={`${deviceClientLabel(device.client)} · active ${timeAgo(device.lastSeenAt, now)} · ${device.lastSeenIp}`}
            control={
              device.current ? null : (
                <Button size="xs" variant="outline" onClick={() => revoke(device)}>
                  Sign out
                </Button>
              )
            }
          />
        ))
      )}
    </SettingsSection>
  );
}

function RenamePasskeyDialog({
  passkey,
  onClose,
  onSaved,
}: {
  passkey: Passkey | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [synced, setSynced] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (passkey !== null && synced !== passkey.id) {
    setSynced(passkey.id);
    setName(passkey.name);
  }
  const save = async () => {
    if (passkey === null || name.trim().length === 0) return;
    setBusy(true);
    const saved = await attempt('Could not rename the passkey', () => renamePasskey(api, passkey.id, name.trim()));
    setBusy(false);
    if (saved !== undefined) {
      onSaved();
      onClose();
    }
  };
  return (
    <Dialog open={passkey !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename passkey</DialogTitle>
            <DialogDescription>A name that tells you which device or password manager holds it.</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Input
              aria-label="Passkey name"
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              autoFocus
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || name.trim().length === 0}>
              {busy ? <Spinner size="sm" /> : null}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function PasskeysSection({ confirm }: { confirm: (request: ConfirmRequest) => void }) {
  const passkeys = useResource(() => listPasskeys(api), []);
  const [renaming, setRenaming] = useState<Passkey | null>(null);
  const [adding, setAdding] = useState(false);
  const now = new Date();
  const list = passkeys.data ?? [];

  const add = async () => {
    setAdding(true);
    await attempt('Could not add the passkey', async () => {
      const { challengeId, options } = await passkeyOptions(api);
      const registration = await startRegistration({ optionsJSON: toRegistrationOptions(options) });
      const passkey = await verifyPasskey(api, { challengeId, response: { ...registration } });
      await passkeys.reload();
      notifySuccess('Passkey added', passkey.name);
    });
    setAdding(false);
  };

  const remove = (passkey: Passkey) =>
    confirm({
      title: `Delete ${passkey.name}?`,
      description: 'You can no longer sign in with it. Keep at least one passkey or your recovery codes.',
      confirmLabel: 'Delete passkey',
      run: () =>
        attempt('Could not delete the passkey', async () => {
          await deletePasskey(api, passkey.id);
          await passkeys.reload();
        }),
    });

  return (
    <SettingsSection
      title="Passkeys"
      description="How you sign in. Hector has no passwords."
      headerAction={
        <Button size="xs" variant="ghost" onClick={() => void add()} disabled={adding}>
          {adding ? <Spinner size="xs" /> : <PlusIcon />}
          Add passkey
        </Button>
      }
    >
      {passkeys.data === null ? (
        <SettingsLoadingRows rows={1} />
      ) : list.length === 0 ? (
        <SettingsEmptyRow>No passkeys yet.</SettingsEmptyRow>
      ) : (
        list.map((passkey) => (
          <SettingsRow
            key={passkey.id}
            title={
              <span className="flex min-w-0 items-center gap-2">
                <KeyRoundIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{passkey.name}</span>
                {passkey.backedUp ? <Badge variant="secondary">Synced</Badge> : null}
              </span>
            }
            description={`Added ${timeAgo(passkey.createdAt, now)} · ${
              passkey.lastUsedAt === null ? 'never used' : `last used ${timeAgo(passkey.lastUsedAt, now)}`
            }`}
            control={
              <>
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={`Rename ${passkey.name}`}
                  onClick={() => setRenaming(passkey)}
                >
                  <PencilIcon />
                </Button>
                <Button size="xs" variant="outline" disabled={list.length <= 1} onClick={() => remove(passkey)}>
                  Delete
                </Button>
              </>
            }
          />
        ))
      )}
      <RenamePasskeyDialog
        passkey={renaming}
        onClose={() => setRenaming(null)}
        onSaved={() => void passkeys.reload()}
      />
    </SettingsSection>
  );
}

function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function RecoveryCodesDialog({ codes, onClose }: { codes: string[] | null; onClose: () => void }) {
  return (
    <Dialog open={codes !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Your new recovery codes</DialogTitle>
          <DialogDescription>
            Store them somewhere safe. Each one works once, and this is the only time Hector shows them.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ol className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-xl border border-border/60 bg-muted/30 p-4 font-mono text-xs">
            {(codes ?? []).map((code) => (
              <li key={code} className="truncate select-all">
                {code}
              </li>
            ))}
          </ol>
        </DialogPanel>
        <DialogFooter>
          <div className="flex items-center gap-1 sm:me-auto">
            <CopyButton value={recoveryCodesText(codes ?? [])} label="Copy codes" />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => downloadText('hector-recovery-codes.txt', recoveryCodesText(codes ?? []))}
            >
              <DownloadIcon />
              Download
            </Button>
          </div>
          <Button onClick={onClose}>I saved them</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function RecoverySection({ confirm }: { confirm: (request: ConfirmRequest) => void }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  const regenerate = () =>
    confirm({
      title: 'Replace your recovery codes?',
      description: 'Your current codes stop working right away.',
      confirmLabel: 'Generate new codes',
      run: () =>
        attempt('Could not generate recovery codes', async () => {
          setCodes(await regenerateRecoveryCodes(api));
        }),
    });
  return (
    <SettingsSection title="Recovery">
      <SettingsRow
        title="Recovery codes"
        description="Sign in with a recovery code if you lose every passkey. Generating new codes replaces the old ones."
        control={
          <Button size="sm" variant="outline" onClick={regenerate}>
            Generate new codes
          </Button>
        }
      />
      <RecoveryCodesDialog codes={codes} onClose={() => setCodes(null)} />
    </SettingsSection>
  );
}

export function GeneralSettings() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const user = useSession((state) => state.user);
  return (
    <SettingsPageContainer>
      {user?.status === 'disabled' ? <SettingsNotice tone="warning">Your account is disabled.</SettingsNotice> : null}
      <ProfileSection />
      <AppearanceSection />
      <ApprovalsSection />
      <DevicesSection confirm={setRequest} />
      <PasskeysSection confirm={setRequest} />
      <RecoverySection confirm={setRequest} />
      <ConfirmDialog request={request} onClose={() => setRequest(null)} />
    </SettingsPageContainer>
  );
}
