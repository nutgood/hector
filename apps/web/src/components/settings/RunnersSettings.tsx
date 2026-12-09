import { parseHeaderLines, removeServer, toggleTrusted, upsertServer } from '@hector/client/mcp-format';
import { fetchAdminSettings, saveAdminSettings } from '@hector/client/pursuits-api';
import { lastSeenText, platformText, serverOrigin, sortRunners } from '@hector/client/runner-format';
import {
  approvePairing,
  formatUserCode,
  isCompleteUserCode,
  listRunners,
  newRunners,
  revokeRunner,
  updateRunner,
} from '@hector/client/runners-api';
import { McpServerInput, type McpServerSettings, type Runner } from '@hector/protocol';
import { CloudIcon, MonitorIcon, PlugIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, errorMessage, notifySuccess } from '~/lib/notify';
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
import { Spinner } from '../ui/spinner';
import { Switch } from '../ui/switch';
import { Textarea } from '../ui/textarea';
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog';
import { CodeLine, FieldLabel } from './controls';
import {
  MonoText,
  SettingsDetail,
  SettingsDetails,
  SettingsEmptyRow,
  SettingsLoadingRows,
  SettingsNotice,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  StatusDot,
} from './SettingsLayout';

function RunnerIcon({ runner }: { runner: Runner }) {
  const Icon = runner.kind === 'sandbox' ? CloudIcon : MonitorIcon;
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

function RunnerRow({ runner, mine, onOpen }: { runner: Runner; mine: boolean; onOpen: () => void }) {
  const now = new Date();
  return (
    <SettingsRow
      title={
        <span className="flex min-w-0 items-center gap-2">
          <RunnerIcon runner={runner} />
          <span className="truncate">{runner.name}</span>
          {runner.kind === 'sandbox' ? <Badge variant="secondary">Sandbox</Badge> : null}
          {runner.sharedWithHousehold || !mine ? <Badge variant="info">Shared</Badge> : null}
        </span>
      }
      description={`${platformText(runner)} · ${runner.capabilities.join(', ') || 'no tools'}`}
      status={<StatusDot tone={runner.online ? 'success' : 'muted'} label={lastSeenText(runner, now)} />}
      control={
        <Button size="xs" variant="outline" onClick={onOpen}>
          {mine ? 'Manage' : 'Details'}
        </Button>
      }
    />
  );
}

function RunnerDialog({
  runner,
  mine,
  onClose,
  onChanged,
  confirm,
}: {
  runner: Runner | null;
  mine: boolean;
  onClose: () => void;
  onChanged: () => void;
  confirm: (request: ConfirmRequest) => void;
}) {
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [synced, setSynced] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (runner !== null && synced !== runner.id) {
    setSynced(runner.id);
    setName(runner.name);
    setShared(runner.sharedWithHousehold);
  }
  const now = new Date();
  const save = async () => {
    if (runner === null) return;
    setBusy(true);
    const saved = await attempt('Could not save the runner', () =>
      updateRunner(api, runner.id, { name: name.trim(), sharedWithHousehold: shared }),
    );
    setBusy(false);
    if (saved !== undefined) {
      notifySuccess('Runner saved', saved.name);
      onChanged();
      onClose();
    }
  };
  const revoke = () => {
    if (runner === null) return;
    confirm({
      title: `Revoke ${runner.name}?`,
      description: 'The device loses its token and stops running tools. Pair it again to bring it back.',
      confirmLabel: 'Revoke runner',
      run: () =>
        attempt('Could not revoke the runner', async () => {
          await revokeRunner(api, runner.id);
          onChanged();
          onClose();
        }),
    });
  };
  return (
    <Dialog open={runner !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-lg">
        {runner === null ? null : (
          <>
            <DialogHeader>
              <DialogTitle>{runner.name}</DialogTitle>
              <DialogDescription>
                <StatusDot tone={runner.online ? 'success' : 'muted'} label={lastSeenText(runner, now)} />
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-5">
              <SettingsDetails>
                <SettingsDetail label="Kind">
                  {runner.kind === 'sandbox' ? 'Sandbox' : 'Personal device'}
                </SettingsDetail>
                <SettingsDetail label="Platform">{platformText(runner)}</SettingsDetail>
                <SettingsDetail label="Tools">{runner.capabilities.join(', ') || 'None'}</SettingsDetail>
                <SettingsDetail label="Allowed dirs">
                  {runner.allowedDirs.length === 0 ? (
                    <span className="text-muted-foreground">Set on the device with hector runner config</span>
                  ) : (
                    <span className="flex flex-col gap-0.5">
                      {runner.allowedDirs.map((dir) => (
                        <MonoText key={dir}>{dir}</MonoText>
                      ))}
                    </span>
                  )}
                </SettingsDetail>
              </SettingsDetails>
              {mine ? (
                <div className="space-y-4">
                  <FieldLabel label="Name">
                    <Input value={name} onChange={(event) => setName(event.currentTarget.value)} />
                  </FieldLabel>
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-0.5">
                      <div className="text-sm font-medium">Share with household</div>
                      <div className="text-xs text-muted-foreground">Other members can bind their chats to it.</div>
                    </div>
                    <Switch aria-label="Share with household" checked={shared} onCheckedChange={setShared} />
                  </div>
                </div>
              ) : (
                <SettingsNotice>Shared with you by its owner. Only they can rename or revoke it.</SettingsNotice>
              )}
            </DialogPanel>
            {mine ? (
              <DialogFooter>
                <Button variant="ghost-destructive" className="sm:me-auto" onClick={revoke}>
                  Revoke runner
                </Button>
                <Button variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button disabled={busy || name.trim().length === 0} onClick={() => void save()}>
                  {busy ? <Spinner size="sm" /> : null}
                  Save
                </Button>
              </DialogFooter>
            ) : null}
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

function PairDialog({ open, onClose, onPaired }: { open: boolean; onClose: () => void; onPaired: () => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paired, setPaired] = useState<Runner | 'unknown' | null>(null);
  const reset = () => {
    setCode('');
    setName('');
    setError(null);
    setPaired(null);
  };
  const approve = async () => {
    if (!isCompleteUserCode(code)) {
      setError('Enter the 8-character code the device shows.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const before = await listRunners(api);
      await approvePairing(api, formatUserCode(code), name);
      const added = newRunners(before.items, (await listRunners(api)).items);
      setPaired(added[0] ?? 'unknown');
      onPaired();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) reset();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void approve();
          }}
        >
          <DialogHeader>
            <DialogTitle>Pair a device</DialogTitle>
            <DialogDescription>A paired device runs shell, file and browser tools for your chats.</DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-5">
            {paired === null ? (
              <>
                <div className="space-y-2">
                  <div className="text-sm font-medium">1. On the device</div>
                  <p className="text-xs text-muted-foreground">
                    Install the hector CLI, then start pairing. It prints a code.
                  </p>
                  <CodeLine value={`hector pair ${serverOrigin()}`} />
                </div>
                <div className="space-y-3">
                  <div className="text-sm font-medium">2. Here</div>
                  <FieldLabel label="Code">
                    <Input
                      value={code}
                      autoFocus
                      autoComplete="off"
                      placeholder="ABCD-EFGH"
                      className="font-mono tracking-widest uppercase"
                      onChange={(event) => setCode(formatUserCode(event.currentTarget.value))}
                    />
                  </FieldLabel>
                  <FieldLabel label="Name" hint="Leave empty to keep the name the device sent.">
                    <Input
                      value={name}
                      placeholder="mac-mini"
                      onChange={(event) => setName(event.currentTarget.value)}
                    />
                  </FieldLabel>
                </div>
                {error === null ? null : <SettingsNotice tone="error">{error}</SettingsNotice>}
              </>
            ) : (
              <div className="space-y-3">
                <SettingsNotice>
                  {paired === 'unknown'
                    ? 'The device is approved. It shows up in the list once it connects.'
                    : `${paired.name} is paired. It picks up its token within a few seconds.`}
                </SettingsNotice>
                <p className="text-xs text-muted-foreground">Keep it running in the background with:</p>
                <CodeLine value="hector runner install" />
              </div>
            )}
          </DialogPanel>
          <DialogFooter>
            {paired === null ? (
              <>
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || !isCompleteUserCode(code)}>
                  {busy ? <Spinner size="sm" /> : null}
                  Approve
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

type McpDraft = { name: string; url: string; headers: string; allowPrivate: boolean; editing: boolean };

function McpServerDialog({
  draft,
  onClose,
  onSave,
}: {
  draft: McpDraft | null;
  onClose: () => void;
  onSave: (server: McpServerInput) => Promise<boolean>;
}) {
  const [form, setForm] = useState<McpDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (draft !== null && form === null) setForm(draft);
  if (draft === null && form !== null) setForm(null);
  const submit = async () => {
    if (form === null) return;
    const { headers, invalid } = parseHeaderLines(form.headers);
    if (invalid.length > 0) {
      setError(`Write each header as Name: value. Check: ${invalid.join(', ')}`);
      return;
    }
    const parsed = McpServerInput.safeParse({
      name: form.name.trim(),
      url: form.url.trim(),
      allowPrivate: form.allowPrivate,
      ...(form.headers.trim().length === 0 && form.editing ? {} : { headers }),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the name and URL.');
      return;
    }
    setBusy(true);
    setError(null);
    const saved = await onSave(parsed.data);
    setBusy(false);
    if (saved) onClose();
  };
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogPopup className="max-w-lg">
        {form === null ? null : (
          <form
            className="flex min-h-0 flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>{form.editing ? `Edit ${form.name}` : 'Add MCP server'}</DialogTitle>
              <DialogDescription>Its tools become available to every member's chats.</DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              <FieldLabel label="Name">
                <Input
                  value={form.name}
                  disabled={form.editing}
                  placeholder="notes"
                  className="font-mono"
                  onChange={(event) => setForm({ ...form, name: event.currentTarget.value })}
                />
              </FieldLabel>
              <FieldLabel label="URL">
                <Input
                  value={form.url}
                  placeholder="https://mcp.example.com/mcp"
                  className="font-mono"
                  onChange={(event) => setForm({ ...form, url: event.currentTarget.value })}
                />
              </FieldLabel>
              <FieldLabel
                label="Headers"
                hint={
                  form.editing
                    ? 'Leave empty to keep the stored headers. They are write-only.'
                    : 'One Name: value per line. Stored encrypted.'
                }
              >
                <Textarea
                  value={form.headers}
                  rows={3}
                  placeholder="Authorization: Bearer …"
                  className="font-mono text-xs"
                  onChange={(event) => setForm({ ...form, headers: event.currentTarget.value })}
                />
              </FieldLabel>
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <div className="text-sm font-medium">Allow private address</div>
                  <div className="text-xs text-muted-foreground">Needed for servers on your home network.</div>
                </div>
                <Switch
                  aria-label="Allow private address"
                  checked={form.allowPrivate}
                  onCheckedChange={(allowPrivate) => setForm({ ...form, allowPrivate })}
                />
              </div>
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

function McpServersSection({ confirm }: { confirm: (request: ConfirmRequest) => void }) {
  const settings = useResource(() => fetchAdminSettings(api), []);
  const [draft, setDraft] = useState<McpDraft | null>(null);
  const servers = settings.data?.mcpServers ?? [];
  const trusted = settings.data?.trustedMcpServers ?? [];

  const save = async (server: McpServerInput) => {
    const saved = await attempt('Could not save the MCP server', () =>
      saveAdminSettings(api, { mcpServers: upsertServer(servers, server) }),
    );
    if (saved === undefined) return false;
    settings.setData(saved);
    notifySuccess('MCP server saved', server.name);
    return true;
  };

  const remove = (server: McpServerSettings) =>
    confirm({
      title: `Remove ${server.name}?`,
      description: 'Chats lose its tools right away.',
      confirmLabel: 'Remove server',
      run: () =>
        attempt('Could not remove the MCP server', async () => {
          settings.setData(
            await saveAdminSettings(api, {
              mcpServers: removeServer(servers, server.name),
              trustedMcpServers: toggleTrusted(trusted, server.name, false),
            }),
          );
        }),
    });

  const trust = (server: McpServerSettings, on: boolean) =>
    void attempt('Could not update the MCP server', async () => {
      settings.setData(await saveAdminSettings(api, { trustedMcpServers: toggleTrusted(trusted, server.name, on) }));
    });

  return (
    <SettingsSection
      title="MCP servers"
      description="Remote tool servers for the whole household. Output from untrusted servers is treated like web content."
      headerAction={
        <Button
          size="xs"
          variant="ghost"
          disabled={settings.data === null}
          onClick={() => setDraft({ name: '', url: '', headers: '', allowPrivate: false, editing: false })}
        >
          <PlusIcon />
          Add server
        </Button>
      }
    >
      {settings.data === null ? (
        <SettingsLoadingRows rows={1} />
      ) : servers.length === 0 ? (
        <SettingsEmptyRow>No MCP servers.</SettingsEmptyRow>
      ) : (
        servers.map((server) => (
          <SettingsRow
            key={server.name}
            title={
              <span className="flex min-w-0 items-center gap-2">
                <PlugIcon className="size-4 shrink-0 text-muted-foreground" />
                <MonoText className="truncate">{server.name}</MonoText>
                {server.hasHeaders ? <Badge variant="secondary">Headers</Badge> : null}
                {server.allowPrivate ? <Badge variant="warning">Private</Badge> : null}
              </span>
            }
            description={<MonoText className="text-xs">{server.url}</MonoText>}
            control={
              <>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  Trusted
                  <Switch
                    size="sm"
                    aria-label={`Trust ${server.name}`}
                    checked={trusted.includes(server.name)}
                    onCheckedChange={(on) => trust(server, on)}
                  />
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setDraft({
                      name: server.name,
                      url: server.url,
                      headers: '',
                      allowPrivate: server.allowPrivate,
                      editing: true,
                    })
                  }
                >
                  Edit
                </Button>
                <Button size="xs" variant="ghost-destructive" onClick={() => remove(server)}>
                  Remove
                </Button>
              </>
            }
          />
        ))
      )}
      <McpServerDialog draft={draft} onClose={() => setDraft(null)} onSave={save} />
    </SettingsSection>
  );
}

export function RunnersSettings() {
  const user = useSession((state) => state.user);
  const runners = useResource(() => listRunners(api), []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const all = sortRunners(runners.data?.items ?? []);
  const mine = all.filter((runner) => runner.ownerId === user?.id);
  const shared = all.filter((runner) => runner.ownerId !== user?.id);
  const open = all.find((runner) => runner.id === openId) ?? null;

  return (
    <SettingsPageContainer>
      <SettingsSection
        title="Your runners"
        description="Devices that run shell and file tools for your chats. Hector asks before anything risky."
        headerAction={
          <Button size="xs" variant="ghost" onClick={() => setPairing(true)}>
            <PlusIcon />
            Pair a device
          </Button>
        }
      >
        {runners.data === null ? (
          runners.error === null ? (
            <SettingsLoadingRows rows={2} />
          ) : (
            <SettingsEmptyRow>{runners.error}</SettingsEmptyRow>
          )
        ) : mine.length === 0 ? (
          <SettingsEmptyRow>Nothing paired yet. Pair a Mac or Linux machine to run tools on it.</SettingsEmptyRow>
        ) : (
          mine.map((runner) => <RunnerRow key={runner.id} runner={runner} mine onOpen={() => setOpenId(runner.id)} />)
        )}
      </SettingsSection>
      {shared.length > 0 ? (
        <SettingsSection title="Shared with you">
          {shared.map((runner) => (
            <RunnerRow key={runner.id} runner={runner} mine={false} onOpen={() => setOpenId(runner.id)} />
          ))}
        </SettingsSection>
      ) : null}
      {user?.role === 'admin' ? <McpServersSection confirm={setRequest} /> : null}
      <RunnerDialog
        runner={open}
        mine={open?.ownerId === user?.id}
        onClose={() => setOpenId(null)}
        onChanged={() => void runners.reload()}
        confirm={setRequest}
      />
      <PairDialog open={pairing} onClose={() => setPairing(false)} onPaired={() => void runners.reload()} />
      <ConfirmDialog request={request} onClose={() => setRequest(null)} />
    </SettingsPageContainer>
  );
}
