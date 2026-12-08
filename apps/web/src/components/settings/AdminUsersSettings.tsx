import {
  createInvite,
  type InviteState,
  inviteState,
  listInvites,
  listUsers,
  revokeInvite,
  setUserEnabled,
  signOutEveryone,
  sortInvites,
} from '@hector/client/admin-api';
import { dateTime, timeAgo } from '@hector/client/format';
import { CreateInviteRequest, type Invite, type Role, type User } from '@hector/protocol';
import { useNavigate } from '@tanstack/react-router';
import { MailPlusIcon, UserIcon } from 'lucide-react';
import { useState } from 'react';
import { api, signOut } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, notifySuccess } from '~/lib/notify';
import { useSession } from '~/session';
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
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog';
import { CodeLine, FieldLabel } from './controls';
import {
  SettingsEmptyRow,
  SettingsLoadingRows,
  SettingsNotice,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from './SettingsLayout';

const INVITE_BADGES: Record<InviteState, { label: string; variant: 'info' | 'success' | 'secondary' | 'warning' }> = {
  pending: { label: 'Pending', variant: 'info' },
  used: { label: 'Joined', variant: 'success' },
  revoked: { label: 'Revoked', variant: 'secondary' },
  expired: { label: 'Expired', variant: 'warning' },
};

const TTL_OPTIONS = [1, 6, 12, 24];

function roleLabel(role: Role): string {
  return role === 'admin' ? 'Admin' : 'Member';
}

function InviteDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [ttl, setTtl] = useState(24);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const reset = () => {
    setName('');
    setEmail('');
    setRole('member');
    setTtl(24);
    setError(null);
    setLink(null);
  };
  const submit = async () => {
    const parsed = CreateInviteRequest.safeParse({
      name: name.trim(),
      role,
      ttlHours: ttl,
      ...(email.trim().length === 0 ? {} : { email: email.trim() }),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the name and email.');
      return;
    }
    setBusy(true);
    setError(null);
    const created = await attempt('Could not create the invite', () => createInvite(api, parsed.data));
    setBusy(false);
    if (created !== undefined) {
      setLink(created.url);
      onCreated();
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(next) => {
        if (!next) reset();
      }}
    >
      <DialogPopup className="max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{link === null ? 'Invite someone' : 'Invite ready'}</DialogTitle>
            <DialogDescription>
              {link === null
                ? 'They open the link on their device and create a passkey. Hector never emails it.'
                : 'Send this link to them yourself. It works once and is shown only now.'}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {link === null ? (
              <>
                <FieldLabel label="Name">
                  <Input
                    value={name}
                    autoFocus
                    placeholder="Sam"
                    onChange={(event) => setName(event.currentTarget.value)}
                  />
                </FieldLabel>
                <FieldLabel label="Email" hint="Optional. Only used to label the invite.">
                  <Input
                    value={email}
                    type="email"
                    placeholder="sam@example.com"
                    onChange={(event) => setEmail(event.currentTarget.value)}
                  />
                </FieldLabel>
                <div className="grid grid-cols-2 gap-3">
                  <FieldLabel label="Role">
                    <Select value={role} onValueChange={(value) => setRole(value as Role)}>
                      <SelectTrigger size="sm" aria-label="Role">
                        <SelectValue>{roleLabel(role)}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        <SelectItem hideIndicator value="member">
                          Member
                        </SelectItem>
                        <SelectItem hideIndicator value="admin">
                          Admin
                        </SelectItem>
                      </SelectPopup>
                    </Select>
                  </FieldLabel>
                  <FieldLabel label="Expires after">
                    <Select value={String(ttl)} onValueChange={(value) => setTtl(Number(value))}>
                      <SelectTrigger size="sm" aria-label="Expires after">
                        <SelectValue>{ttl === 1 ? '1 hour' : `${ttl} hours`}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        {TTL_OPTIONS.map((hours) => (
                          <SelectItem hideIndicator key={hours} value={String(hours)}>
                            {hours === 1 ? '1 hour' : `${hours} hours`}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </FieldLabel>
                </div>
                {error === null ? null : <SettingsNotice tone="error">{error}</SettingsNotice>}
              </>
            ) : (
              <CodeLine value={link} />
            )}
          </DialogPanel>
          <DialogFooter>
            {link === null ? (
              <>
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || name.trim().length === 0}>
                  {busy ? <Spinner size="sm" /> : null}
                  Create invite
                </Button>
              </>
            ) : (
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function MemberRow({ user, self, onToggle }: { user: User; self: boolean; onToggle: () => void }) {
  return (
    <SettingsRow
      title={
        <span className="flex min-w-0 items-center gap-2">
          <UserIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{user.displayName}</span>
          {self ? <span className="text-xs font-normal text-muted-foreground">You</span> : null}
          {user.role === 'admin' ? <Badge variant="info">Admin</Badge> : null}
          {user.status === 'disabled' ? <Badge variant="error">Disabled</Badge> : null}
        </span>
      }
      description={`${user.email ?? 'No email'} · joined ${dateTime(user.createdAt)}`}
      control={
        self ? null : (
          <Button size="xs" variant={user.status === 'disabled' ? 'outline' : 'ghost-destructive'} onClick={onToggle}>
            {user.status === 'disabled' ? 'Enable' : 'Disable'}
          </Button>
        )
      }
    />
  );
}

function InviteRow({ invite, onRevoke }: { invite: Invite; onRevoke: () => void }) {
  const now = new Date();
  const state = inviteState(invite, now);
  const badge = INVITE_BADGES[state];
  const when =
    state === 'pending'
      ? `expires ${dateTime(invite.expiresAt)}`
      : state === 'used' && invite.usedAt !== null
        ? `joined ${timeAgo(invite.usedAt, now)}`
        : `created ${timeAgo(invite.createdAt, now)}`;
  return (
    <SettingsRow
      title={
        <span className="flex min-w-0 items-center gap-2">
          <MailPlusIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{invite.name}</span>
          <Badge variant={badge.variant}>{badge.label}</Badge>
        </span>
      }
      description={`${roleLabel(invite.role)} · ${invite.email ?? 'no email'} · ${when}`}
      control={
        state === 'pending' ? (
          <Button size="xs" variant="outline" onClick={onRevoke}>
            Revoke
          </Button>
        ) : null
      }
    />
  );
}

export function AdminUsersSettings() {
  const navigate = useNavigate();
  const me = useSession((state) => state.user);
  const users = useResource(() => listUsers(api), []);
  const invites = useResource(() => listInvites(api), []);
  const [inviting, setInviting] = useState(false);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);

  const toggle = (user: User) => {
    const enable = user.status === 'disabled';
    const run = () =>
      attempt(`Could not ${enable ? 'enable' : 'disable'} ${user.displayName}`, async () => {
        const saved = await setUserEnabled(api, user.id, enable);
        users.setData((list) => (list ?? []).map((entry) => (entry.id === saved.id ? saved : entry)));
        notifySuccess(enable ? 'Member enabled' : 'Member disabled', saved.displayName);
      });
    if (enable) {
      void run();
      return;
    }
    setRequest({
      title: `Disable ${user.displayName}?`,
      description:
        'Every device they use is signed out and they can’t sign in until you enable them again. Their data stays.',
      confirmLabel: 'Disable member',
      run,
    });
  };

  const revoke = (invite: Invite) =>
    setRequest({
      title: `Revoke the invite for ${invite.name}?`,
      description: 'The link stops working right away.',
      confirmLabel: 'Revoke invite',
      run: () =>
        attempt('Could not revoke the invite', async () => {
          await revokeInvite(api, invite.id);
          await invites.reload();
        }),
    });

  const signOutAll = () =>
    setRequest({
      title: 'Sign out everyone?',
      description:
        'Every device of every member is signed out, including yours. Everyone signs in again with a passkey.',
      confirmLabel: 'Sign out everyone',
      run: () =>
        attempt('Could not sign everyone out', async () => {
          await signOutEveryone(api);
          await signOut().catch(() => undefined);
          await navigate({ to: '/sign-in', replace: true });
        }),
    });

  const sortedInvites = sortInvites(invites.data ?? [], new Date());

  return (
    <SettingsPageContainer>
      <SettingsSection title="Members" description="Everyone who can sign in to this Hector.">
        {users.data === null ? (
          <SettingsLoadingRows rows={2} />
        ) : (
          users.data.map((user) => (
            <MemberRow key={user.id} user={user} self={user.id === me?.id} onToggle={() => toggle(user)} />
          ))
        )}
      </SettingsSection>
      <SettingsSection
        title="Invites"
        headerAction={
          <Button size="xs" variant="ghost" onClick={() => setInviting(true)}>
            <MailPlusIcon />
            Invite someone
          </Button>
        }
      >
        {invites.data === null ? (
          <SettingsLoadingRows rows={1} />
        ) : sortedInvites.length === 0 ? (
          <SettingsEmptyRow>No invites yet.</SettingsEmptyRow>
        ) : (
          sortedInvites.map((invite) => <InviteRow key={invite.id} invite={invite} onRevoke={() => revoke(invite)} />)
        )}
      </SettingsSection>
      <SettingsSection title="Sessions">
        <SettingsRow
          title="Sign out everyone"
          description="Use it if a device was lost or you suspect someone else signed in."
          control={
            <Button size="sm" variant="destructive-outline" onClick={signOutAll}>
              Sign out everyone
            </Button>
          }
        />
      </SettingsSection>
      <InviteDialog open={inviting} onClose={() => setInviting(false)} onCreated={() => void invites.reload()} />
      <ConfirmDialog request={request} onClose={() => setRequest(null)} />
    </SettingsPageContainer>
  );
}
