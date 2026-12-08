import { sameOriginBaseUrl } from '@hector/client/api';
import { listApprovals } from '@hector/client/approvals-api';
import { takeoverTitle } from '@hector/client/browser-tools';
import { isDesktop, openExternal } from '@hector/client/desktop-bridge';
import { clockTime, errorText } from '@hector/client/format';
import {
  addedNames,
  type PermissionView,
  payloadPermissions,
  permissionView,
  releasePermissions,
  resolvedInstallLabel,
  tierLabel,
  tierTag,
} from '@hector/client/integration-format';
import { installIntegration, installRequestOf, listIntegrations } from '@hector/client/integrations-api';
import { type ApprovalView, approvalInputText, hostOf } from '@hector/client/live-tools';
import {
  answerBody,
  answerSecretRequest,
  launchOAuth,
  listSecrets,
  type SecretValues,
  secretHandle,
  secretKindLabel,
  secretRequestOf,
  valueFields,
} from '@hector/client/secrets-api';
import type {
  ApprovalStatus,
  IntegrationInstallPayload,
  IntegrationInstallState,
  SecretField,
  SecretRequest,
} from '@hector/protocol';
import {
  CircleCheckIcon,
  CircleSlashIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  MonitorPlayIcon,
  PackageIcon,
  ShieldCheckIcon,
  ShieldIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api } from '~/api';
import { Badge } from '~/components/ui/badge';
import { Button } from '~/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '~/components/ui/input-group';
import { Spinner } from '~/components/ui/spinner';
import { cn } from '~/lib/utils';
import type { Decision } from './transcript-context';
import { WorkLogRow } from './WorkRows';

const CONNECT_POLL_MS = 3000;
const CONNECT_POLL_TRIES = 200;

const CARD_CLASS = 'flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card p-4 text-card-foreground';

function runnerLabel(approval: ApprovalView): string {
  return approval.runner === null ? 'Hector server' : `${approval.runner.name} · ${approval.runner.kind}`;
}

export function ApprovalRow({
  approval,
  busy,
  onDecide,
}: {
  approval: ApprovalView;
  busy: boolean;
  onDecide: (decision: Decision) => void;
}) {
  return (
    <WorkLogRow
      role="group"
      aria-label={`Approval needed for ${approval.tool}`}
      wrapLabel
      icon={<ShieldIcon aria-hidden className="block size-4 shrink-0 stroke-2 text-icon-muted" />}
      label={
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-secondary-label">
            {`${approval.tool} on ${runnerLabel(approval)}`}
            <span className="text-muted-foreground/70">{` · tier ${approval.tier} ${tierLabel(approval.tier)}`}</span>
          </span>
          <span className="select-text! whitespace-pre-wrap font-mono text-foreground text-xs leading-relaxed wrap-anywhere">
            {approvalInputText(approval.tool, approval.input)}
          </span>
        </span>
      }
    >
      <div className="ms-7.5 flex min-w-0 flex-col gap-1.5 pt-1 pb-1 text-xs">
        {approval.tainted ? (
          <span className="inline-flex items-start gap-1 text-muted-foreground">
            <TriangleAlertIcon aria-hidden className="mt-0.5 size-3 shrink-0 text-warning" />
            This turn read web or file content, so Hector asks even with bypass on.
          </span>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="inline-flex items-center gap-1 text-warning">
            <ShieldIcon aria-hidden className="size-3 shrink-0" />
            Waiting for approval
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm-multiline" variant="outline" disabled={busy} onClick={() => onDecide('deny')}>
              Decline
            </Button>
            <Button size="sm-multiline" disabled={busy} onClick={() => onDecide('approve')}>
              {busy ? <Spinner size="xs" /> : null}
              Approve
            </Button>
          </div>
        </div>
      </div>
    </WorkLogRow>
  );
}

function StatusLine({
  tone,
  icon,
  children,
}: {
  tone: 'success' | 'muted' | 'danger';
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'ms-7.5 flex min-w-0 items-center gap-1.5 py-0.5 text-xs',
        tone === 'success' && 'text-success-foreground',
        tone === 'muted' && 'text-muted-foreground',
        tone === 'danger' && 'text-destructive-foreground',
      )}
    >
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

export function ApprovalLine({ approval }: { approval: ApprovalView }) {
  const time = approval.decidedAt === null ? null : clockTime(approval.decidedAt);
  const takeover = approval.kind === 'takeover';
  if (approval.status === 'approved') {
    const label = takeover ? 'Taken over, done' : 'Approved';
    return (
      <StatusLine tone="success" icon={<CircleCheckIcon aria-hidden className="size-3 shrink-0" />}>
        {time === null ? label : `${label} · ${time}`}
      </StatusLine>
    );
  }
  if (approval.status === 'denied') {
    return (
      <StatusLine
        tone={takeover ? 'muted' : 'danger'}
        icon={<CircleSlashIcon aria-hidden className="size-3 shrink-0" />}
      >
        {takeover ? 'Takeover cancelled' : 'Declined'}
      </StatusLine>
    );
  }
  return (
    <StatusLine tone="muted" icon={<CircleSlashIcon aria-hidden className="size-3 shrink-0" />}>
      Expired
    </StatusLine>
  );
}

function CardHeading({
  icon,
  eyebrow,
  title,
  children,
}: {
  icon: ReactNode;
  eyebrow: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 gap-3">
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:size-4">
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="font-medium text-muted-foreground text-xs">{eyebrow}</p>
        <p className="font-medium text-foreground text-sm wrap-anywhere">{title}</p>
        {children}
      </div>
    </div>
  );
}

export function TakeoverCard({
  reason,
  host,
  runnerName,
  busy,
  onTakeOver,
  onCancel,
}: {
  reason: string | null;
  host: string | null;
  runnerName: string | null;
  busy: boolean;
  onTakeOver: () => void;
  onCancel: () => void;
}) {
  const title = takeoverTitle(reason, host);
  return (
    <div role="alert" aria-label={`Hector needs you: ${title}`} className={CARD_CLASS}>
      <CardHeading icon={<MonitorPlayIcon />} eyebrow="Hector needs you" title={title}>
        <p className="text-muted-foreground text-xs">
          {runnerName === null ? 'Browser paused' : `Browser on ${runnerName} paused`}
        </p>
      </CardHeading>
      <p className="text-muted-foreground text-sm">
        Take over the browser, finish this step yourself, then press Done so Hector can continue.
      </p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" variant="ghost-muted" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" disabled={busy} onClick={onTakeOver}>
          <MonitorPlayIcon />
          Take over
        </Button>
      </div>
    </div>
  );
}

function ResolvedRow({
  tone,
  label,
  detail,
  time,
}: {
  tone: 'success' | 'muted';
  label: string;
  detail?: string | null;
  time: string | null;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border/60 bg-card px-4 py-2.5 text-sm">
      {tone === 'success' ? (
        <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
      ) : (
        <CircleSlashIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className={cn('shrink-0', tone === 'muted' && 'text-muted-foreground')}>{label}</span>
      {detail ? <span className="min-w-0 truncate font-mono text-muted-foreground text-xs">{detail}</span> : null}
      <span className="flex-1" />
      {time !== null ? <span className="shrink-0 text-muted-foreground text-xs tabular-nums">{time}</span> : null}
    </div>
  );
}

type SettleProps = {
  status: ApprovalStatus;
  decidedAt: string | null;
  cancelling: boolean;
  onCancel: () => void;
  onSettled: (status: ApprovalStatus) => void;
};

function SecretInput({
  id,
  field,
  label,
  value,
  disabled,
  autoFocus,
  onChange,
}: {
  id: string;
  field: SecretField;
  label: string | undefined;
  value: string;
  disabled: boolean;
  autoFocus: boolean;
  onChange: (value: string) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const masked = field.secret && !revealed;
  const toggle = () => {
    const input = inputRef.current;
    const start = input?.selectionStart ?? null;
    const end = input?.selectionEnd ?? null;
    flushSync(() => setRevealed((current) => !current));
    input?.getBoundingClientRect();
    input?.setSelectionRange(start, end);
  };
  const control = (
    <InputGroup>
      <InputGroupInput
        ref={inputRef}
        id={id}
        type={masked ? 'password' : 'text'}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        data-bwignore
        className="font-mono"
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-label={label === undefined ? field.label : undefined}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {field.secret ? (
        <InputGroupAddon align="inline-end">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={revealed ? `Hide ${field.label}` : `Show ${field.label}`}
            aria-pressed={revealed}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={toggle}
          >
            {revealed ? <EyeOffIcon aria-hidden /> : <EyeIcon aria-hidden />}
          </Button>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
  if (label === undefined) return control;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="font-medium text-muted-foreground text-xs">
        {label}
      </label>
      {control}
    </div>
  );
}

function useListedOnMount<T>(load: () => Promise<T>, initial: T): T {
  const [value, setValue] = useState(initial);
  const loadRef = useRef(load);
  useEffect(() => {
    let live = true;
    loadRef.current().then(
      (result) => {
        if (live) setValue(result);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return value;
}

export function SecureCard(props: SettleProps & { approvalId: string; request: SecretRequest }) {
  if (props.status !== 'pending') {
    const saved = props.status === 'approved';
    const label = saved
      ? props.request.kind === 'oauth'
        ? 'Connected and saved to the vault'
        : 'Saved to the vault'
      : props.status === 'denied'
        ? 'Credential request declined'
        : 'Credential request expired';
    return (
      <ResolvedRow
        tone={saved ? 'success' : 'muted'}
        label={label}
        detail={saved ? secretHandle(props.request.name) : null}
        time={props.decidedAt === null ? null : clockTime(props.decidedAt)}
      />
    );
  }
  return <PendingSecureCard {...props} />;
}

function PendingSecureCard({
  approvalId,
  request,
  cancelling,
  onCancel,
  onSettled,
}: SettleProps & { approvalId: string; request: SecretRequest }) {
  const baseId = useId();
  const [values, setValues] = useState<SecretValues>({});
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const replaces = useListedOnMount(
    () => listSecrets(api).then((items) => items.some((item) => item.name === request.name && item.revokedAt === null)),
    false,
  );
  const fields = valueFields(request.kind, request.fields);
  const multiple = fields.length > 1;
  const handle = secretHandle(request.name);
  const oauth = request.kind === 'oauth';
  const providerHost = request.oauth === undefined ? null : hostOf(request.oauth.authorizeUrl);
  const body = answerBody(request, values);
  const busy = saving || cancelling;

  useEffect(
    () => () => {
      if (pollTimer.current !== null) clearTimeout(pollTimer.current);
    },
    [],
  );

  function watchConnect(attempt: number): void {
    pollTimer.current = setTimeout(() => {
      const retry = () => {
        if (attempt < CONNECT_POLL_TRIES) watchConnect(attempt + 1);
      };
      listApprovals(api).then((items) => {
        const found = items.find((item) => item.id === approvalId);
        if (found !== undefined && found.status !== 'pending') {
          onSettled(found.status);
        } else {
          retry();
        }
      }, retry);
    }, CONNECT_POLL_MS);
  }

  async function connect(): Promise<void> {
    setError(null);
    try {
      await launchOAuth(api, approvalId, sameOriginBaseUrl(), {
        browserTab: true,
        desktop: isDesktop(),
        openTab: async (url) => window.open(url, '_blank', 'noopener'),
        openExternal,
        openAuthSession: async (url) => window.open(url, '_blank', 'noopener'),
      });
      setConnecting(true);
      if (pollTimer.current !== null) clearTimeout(pollTimer.current);
      watchConnect(0);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (body === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      await answerSecretRequest(api, approvalId, body);
      setValues({});
      onSettled('approved');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  const saveButton = (
    <Button type="submit" disabled={busy || body === null}>
      {saving ? <Spinner size="xs" /> : null}
      Save securely
    </Button>
  );

  return (
    <form
      className={CARD_CLASS}
      autoComplete="off"
      aria-label={`Hector needs a credential: ${request.purpose}`}
      onSubmit={(event) => void save(event)}
    >
      <CardHeading icon={<KeyRoundIcon />} eyebrow="Hector needs a credential" title={request.purpose}>
        <p className="font-mono text-muted-foreground text-xs wrap-anywhere">
          {replaces ? `Replaces ${handle}` : `Saves as ${handle}`}
        </p>
      </CardHeading>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Type</dt>
        <dd>{secretKindLabel(request.kind)}</dd>
        <dt className="text-muted-foreground">Sent only to</dt>
        <dd className="font-mono wrap-anywhere">{request.allowedHosts.join(', ')}</dd>
        {request.integration !== undefined ? (
          <>
            <dt className="text-muted-foreground">Used by</dt>
            <dd className="font-mono">{request.integration}</dd>
          </>
        ) : null}
      </dl>
      {request.helpUrl !== undefined ? (
        <div>
          <Button
            variant="outline"
            size="sm"
            render={<a href={request.helpUrl} target="_blank" rel="noopener noreferrer" />}
          >
            {`Open ${hostOf(request.helpUrl)}`}
            <ExternalLinkIcon aria-hidden />
          </Button>
        </div>
      ) : null}
      {oauth ? (
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-muted-foreground text-sm">
            {`Connect opens ${providerHost ?? 'the provider'} in your browser. Sign in there and allow access; this card updates when you're done.`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant={connecting ? 'outline' : 'default'}
              disabled={cancelling}
              onClick={() => void connect()}
            >
              {connecting ? 'Open again' : `Connect ${providerHost ?? ''}`.trim()}
              <ExternalLinkIcon aria-hidden />
            </Button>
            {connecting ? (
              <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
                <Spinner size="xs" />
                {`Waiting for ${providerHost ?? 'the provider'}`}
              </span>
            ) : null}
          </div>
        </div>
      ) : multiple ? (
        <div className="flex min-w-0 flex-col gap-2.5">
          {fields.map((field, index) => (
            <SecretInput
              key={field.name}
              id={`${baseId}-${index}`}
              field={field}
              label={field.label}
              value={values[field.name] ?? ''}
              disabled={saving}
              autoFocus={false}
              onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
            />
          ))}
        </div>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">
            {fields.map((field, index) => (
              <SecretInput
                key={field.name}
                id={`${baseId}-${index}`}
                field={field}
                label={undefined}
                value={values[field.name] ?? ''}
                disabled={saving}
                autoFocus={false}
                onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
              />
            ))}
          </div>
          {saveButton}
        </div>
      )}
      {error !== null ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 grow basis-52 items-center gap-1.5 text-muted-foreground text-xs">
          <ShieldCheckIcon aria-hidden className="size-3.5 shrink-0" />
          {`Goes straight to the vault, never into the chat. Hector only sees ${handle}.`}
        </p>
        <div className="ms-auto flex shrink-0 items-center gap-2">
          <Button type="button" size="xs" variant="ghost-muted" disabled={busy} onClick={onCancel}>
            Decline
          </Button>
          {multiple && !oauth ? saveButton : null}
        </div>
      </div>
    </form>
  );
}

function PermissionGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="font-medium text-muted-foreground text-xs">{label}</p>
      <ul className="flex min-w-0 flex-col divide-y divide-border/60 overflow-hidden rounded-lg border border-border/60">
        {children}
      </ul>
    </div>
  );
}

function PermissionItem({ marked, children }: { marked: boolean; children: ReactNode }) {
  return (
    <li className={cn('flex min-w-0 flex-col gap-0.5 px-3 py-2 text-xs', marked && 'bg-primary/6')}>{children}</li>
  );
}

function NewBadge({ label }: { label: string }) {
  return (
    <Badge variant="warning" size="sm" className="uppercase">
      {label}
    </Badge>
  );
}

export function PermissionList({ view }: { view: PermissionView }) {
  const removed = [...view.removed.tools, ...view.removed.hosts, ...view.removed.secrets];
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {view.tools.length > 0 ? (
        <PermissionGroup label="Tools">
          {view.tools.map((tool) => (
            <PermissionItem key={tool.name} marked={tool.change !== null}>
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate font-medium font-mono">{tool.name}</span>
                {tool.change !== null ? <NewBadge label={tool.change === 'new' ? 'new' : 'raised'} /> : null}
                <span className="flex-1" />
                <span
                  className={cn(
                    'shrink-0',
                    tool.change === 'raised' ? 'text-warning-foreground' : 'text-muted-foreground',
                  )}
                >
                  {tool.change === 'raised' && tool.fromTier !== null
                    ? `tier ${tool.fromTier} → ${tool.tier} · ${tierLabel(tool.tier)}`
                    : tierTag(tool.tier)}
                </span>
              </span>
              {tool.description !== null && tool.description.length > 0 ? (
                <span className="text-muted-foreground">{tool.description}</span>
              ) : null}
            </PermissionItem>
          ))}
        </PermissionGroup>
      ) : null}
      {view.hosts.length > 0 ? (
        <PermissionGroup label="Sends requests only to">
          {view.hosts.map((host) => (
            <PermissionItem key={host.host} marked={host.isNew}>
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate font-mono">{host.host}</span>
                {host.isNew ? <NewBadge label="new" /> : null}
              </span>
            </PermissionItem>
          ))}
        </PermissionGroup>
      ) : null}
      {view.secrets.length > 0 ? (
        <PermissionGroup label="Uses your secrets">
          {view.secrets.map((secret) => (
            <PermissionItem key={secret.name} marked={secret.isNew}>
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate font-mono">{secretHandle(secret.name)}</span>
                {secret.isNew ? <NewBadge label="new" /> : null}
                <span className="flex-1" />
                <span className="shrink-0 text-muted-foreground">{secretKindLabel(secret.kind)}</span>
              </span>
              {secret.purpose !== null && secret.purpose.length > 0 ? (
                <span className="text-muted-foreground">{secret.purpose}</span>
              ) : null}
            </PermissionItem>
          ))}
        </PermissionGroup>
      ) : null}
      {removed.length > 0 ? (
        <p className="text-muted-foreground text-xs">{`No longer uses ${removed.join(', ')}`}</p>
      ) : null}
    </div>
  );
}

export function showsApprovalCard(approval: ApprovalView): boolean {
  return approval.status === 'pending' || secretRequestOf(approval) !== null || installRequestOf(approval) !== null;
}

export function ApprovalCard({
  approval,
  deciding,
  browserHost,
  runnerName,
  onDecide,
  onSettled,
  onTakeOver,
}: {
  approval: ApprovalView;
  deciding: boolean;
  browserHost: string | null;
  runnerName: string | null;
  onDecide: (decision: Decision) => void;
  onSettled: (status: ApprovalStatus) => void;
  onTakeOver: () => void;
}) {
  const secretRequest = secretRequestOf(approval);
  if (secretRequest !== null) {
    return (
      <SecureCard
        approvalId={approval.id}
        request={secretRequest}
        status={approval.status}
        decidedAt={approval.decidedAt}
        cancelling={deciding}
        onCancel={() => onDecide('deny')}
        onSettled={onSettled}
      />
    );
  }
  const installRequest = installRequestOf(approval);
  if (installRequest !== null) {
    return (
      <InstallCard
        request={installRequest}
        status={approval.status}
        decidedAt={approval.decidedAt}
        cancelling={deciding}
        onCancel={() => onDecide('deny')}
        onSettled={onSettled}
      />
    );
  }
  if (approval.status !== 'pending') {
    return null;
  }
  return approval.kind === 'takeover' ? (
    <TakeoverCard
      reason={approval.reason}
      host={browserHost}
      runnerName={approval.runner?.name ?? runnerName}
      busy={deciding}
      onTakeOver={onTakeOver}
      onCancel={() => onDecide('deny')}
    />
  ) : (
    <ApprovalRow approval={approval} busy={deciding} onDecide={onDecide} />
  );
}

export function InstallCard(props: SettleProps & { request: IntegrationInstallPayload }) {
  if (props.status !== 'pending') {
    return (
      <ResolvedRow
        tone={props.status === 'approved' ? 'success' : 'muted'}
        label={resolvedInstallLabel(props.status, props.request.name, props.request.version)}
        time={props.decidedAt === null ? null : clockTime(props.decidedAt)}
      />
    );
  }
  return <PendingInstallCard {...props} />;
}

function PendingInstallCard({
  request,
  cancelling,
  onCancel,
  onSettled,
}: SettleProps & { request: IntegrationInstallPayload }) {
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const installed = useListedOnMount<IntegrationInstallState | null>(
    () =>
      listIntegrations(api).then(
        (items) => items.find((item) => item.name === request.name && item.source !== 'catalog')?.installed ?? null,
      ),
    null,
  );
  const view = permissionView(payloadPermissions(request), installed === null ? null : releasePermissions(installed));
  const added = addedNames(view);
  const update = installed !== null;
  const busy = installing || cancelling;
  const context = update
    ? `Update from ${installed.version} · ${added ?? (request.addsPermissions ? 'adds permissions' : 'no new permissions')}`
    : 'New install · runs in its own sandbox';

  async function install(): Promise<void> {
    setInstalling(true);
    setError(null);
    try {
      await installIntegration(api, request.name, request.versionId);
      onSettled('approved');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setInstalling(false);
    }
  }

  return (
    <div role="alert" aria-label={`Install ${request.name} ${request.version}?`} className={CARD_CLASS}>
      <CardHeading
        icon={<PackageIcon />}
        eyebrow={update ? 'Update integration' : 'Install integration'}
        title={`Install ${request.name} ${request.version}?`}
      >
        <p
          className={cn(
            'text-xs',
            update && request.addsPermissions ? 'text-warning-foreground' : 'text-muted-foreground',
          )}
        >
          {context}
        </p>
      </CardHeading>
      {request.description.length > 0 ? <p className="text-muted-foreground text-sm">{request.description}</p> : null}
      <PermissionList view={view} />
      {error !== null ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" variant="ghost-muted" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void install()}>
          {installing ? <Spinner size="xs" /> : null}
          {update ? 'Update' : 'Install'}
        </Button>
      </div>
    </div>
  );
}
