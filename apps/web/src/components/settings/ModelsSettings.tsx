import {
  type ApiKeyUpdate,
  createProvider,
  deleteProvider,
  fetchModelChain,
  fetchModels,
  fetchProviders,
  type ProbeOutcome,
  type ProviderDraft,
  probeProvider,
  refreshProviderModels,
  saveModelChain,
  updateProvider,
  validateProviderDraft,
} from '@hector/client/settings-api';
import type { Model, ProbeErrorCode, Provider, ProviderKind } from '@hector/protocol';
import { BotIcon, PlusIcon, RefreshCwIcon, SearchIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, notifyError, notifySuccess } from '~/lib/notify';
import { useSession } from '~/session';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '../ui/select';
import { Spinner } from '../ui/spinner';
import { Switch } from '../ui/switch';
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog';
import { AddModelMenu, ModelChainRows } from './ModelChainEditor';
import {
  SettingsDetail,
  SettingsDetails,
  SettingsEmptyRow,
  SettingsLoadingRows,
  SettingsNotice,
  SettingsPageContainer,
  SettingsSection,
} from './SettingsLayout';
import { SettingsSplit, SplitDetailHeader, SplitDetailRow, SplitListRow } from './SettingsSplit';

const KINDS: { value: ProviderKind; label: string }[] = [
  { value: 'openai_compatible', label: 'OpenAI-compatible' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
];

type KeyMode = 'keep' | 'replace' | 'clear';

type ProviderForm = {
  id: string | null;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  hasKey: boolean;
  keyMode: KeyMode;
  apiKey: string;
  models: string[];
  modelsAuto: boolean;
  enabled: boolean;
};

const NEW_PROVIDER = 'new';

function emptyForm(): ProviderForm {
  return {
    id: null,
    name: '',
    kind: 'openai_compatible',
    baseUrl: '',
    hasKey: false,
    keyMode: 'replace',
    apiKey: '',
    models: [],
    modelsAuto: false,
    enabled: true,
  };
}

function formFor(provider: Provider): ProviderForm {
  return {
    id: provider.id,
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.baseUrl ?? '',
    hasKey: provider.hasApiKey,
    keyMode: provider.hasApiKey ? 'keep' : 'replace',
    apiKey: '',
    models: provider.models,
    modelsAuto: provider.modelsAuto,
    enabled: provider.enabled,
  };
}

function keyUpdate(form: ProviderForm): ApiKeyUpdate {
  if (form.keyMode === 'clear') return { action: 'clear' };
  const value = form.apiKey.trim();
  return form.keyMode === 'replace' && value.length > 0 ? { action: 'set', value } : { action: 'keep' };
}

function kindLabel(kind: ProviderKind): string {
  return KINDS.find((option) => option.value === kind)?.label ?? kind;
}

function providerSubtitle(provider: Provider): string {
  const count = provider.models.length;
  return `${kindLabel(provider.kind)} · ${count} ${count === 1 ? 'model' : 'models'}`;
}

const PROBE_ERRORS: Record<ProbeErrorCode, string> = {
  unreachable: 'Host unreachable.',
  timeout: 'The provider timed out.',
  unauthorized: 'API key rejected.',
  bad_response: 'The provider answered with an error.',
};

function probeLine(result: ProbeOutcome['models'] | ProbeOutcome['chat']): string {
  if (result === undefined) return '';
  if (result.ok) return `${result.latencyMs} ms`;
  return PROBE_ERRORS[result.error] + (result.status === undefined ? '' : ` · HTTP ${result.status}`);
}

function probeOutcomeText(outcome: ProbeOutcome): string {
  const chat = outcome.chat;
  if (chat === undefined) return `Models: ${probeLine(outcome.models)}`;
  const chatText = chat.ok ? `test chat ok in ${chat.latencyMs} ms` : `test chat failed — ${probeLine(chat)}`;
  if (outcome.models.ok) return `${outcome.models.models.length} models · ${chatText}`;
  return `Models failed — ${probeLine(outcome.models)} · ${chatText}`;
}

function modelsNotice(outcome: ProbeOutcome): string {
  if (outcome.models.ok) return `Model list ok · ${probeLine(outcome.models)}`;
  return `Model list failed — ${probeLine(outcome.models)}`;
}

function chatNotice(outcome: ProbeOutcome): string | null {
  if (outcome.chat === undefined) return null;
  return outcome.chat.ok
    ? `Test chat ok · ${probeLine(outcome.chat)}`
    : `Test chat failed — ${probeLine(outcome.chat)}`;
}

function validateProbeDraft(form: ProviderForm): string[] {
  if (form.id !== null) return [];
  if (form.kind === 'openai_compatible' && form.baseUrl.trim().length === 0) {
    return ['Base URL is required for OpenAI-compatible providers.'];
  }
  return [];
}

function probeBodyFor(form: ProviderForm, withModel: boolean) {
  const key = form.apiKey.trim();
  const keyPart = key.length > 0 ? { apiKey: key } : {};
  const model = form.models[0];
  const modelPart = withModel && model !== undefined ? { model } : {};
  if (form.id !== null) return { providerId: form.id, ...keyPart, ...modelPart };
  if (form.kind === 'openai_compatible') {
    return { kind: form.kind, baseUrl: form.baseUrl.trim(), ...keyPart, ...modelPart };
  }
  return { kind: form.kind, ...keyPart, ...modelPart };
}

function firstSelectedModel(models: Model[], selected: string[]): Model | null {
  for (const id of selected) {
    const found = models.find((model) => model.modelId === id);
    if (found !== undefined) return found;
  }
  return null;
}

function testProbeBody(form: ProviderForm, models: Model[]) {
  const selected = firstSelectedModel(models, form.models);
  if (form.id === null) return probeBodyFor(form, selected !== null);
  if (selected === null) return probeBodyFor(form, false);
  const key = form.apiKey.trim();
  return { providerId: form.id, ...(key.length > 0 ? { apiKey: key } : {}), model: selected.modelId };
}

function modelChoices(models: Model[], detected: string[]): { id: string; label: string; detected: boolean }[] {
  const byId = new Map<string, Model>();
  for (const model of models) {
    if (!byId.has(model.modelId)) byId.set(model.modelId, model);
  }
  const choices: { id: string; label: string; detected: boolean }[] = [];
  const seen = new Set<string>();
  for (const [id, model] of byId) {
    seen.add(id);
    choices.push({ id, label: `${id} · ${model.providerName}`, detected: false });
  }
  for (const id of detected) {
    if (seen.has(id)) continue;
    seen.add(id);
    choices.push({ id, label: id, detected: true });
  }
  return choices;
}

function TestOutcome({ outcome }: { outcome: ProbeOutcome }) {
  const chat = chatNotice(outcome);
  const failed = !outcome.models.ok || outcome.chat?.ok === false;
  return (
    <SettingsNotice tone={failed ? 'error' : 'info'}>
      <div className="space-y-0.5">
        <div>{modelsNotice(outcome)}</div>
        {chat === null ? null : <div>{chat}</div>}
      </div>
    </SettingsNotice>
  );
}

function ModelsPicker({
  models,
  detected,
  selected,
  manualId,
  readOnly,
  onToggle,
  onManualChange,
  onManualAdd,
  onManualReset,
}: {
  models: Model[];
  detected: string[];
  selected: string[];
  manualId: string;
  readOnly: boolean;
  onToggle: (id: string) => void;
  onManualChange: (value: string) => void;
  onManualAdd: (id: string) => void;
  onManualReset: (value: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
  const choices = modelChoices(models, detected).filter((choice) => choice.id.toLowerCase().includes(query));
  const selectedChoices = selected.filter((id) => !choices.some((choice) => choice.id === id));
  const manual = manualId.trim();
  const addManual = () => {
    if (manual.length === 0) return;
    onManualAdd(manual);
    onManualChange('');
  };
  if (readOnly && manual.length > 0) onManualReset('');
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Input
          aria-label="Search models"
          placeholder="Search detected and enabled models"
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
          className="w-full sm:max-w-56"
        />
        <Input
          aria-label="Model id by hand"
          placeholder={readOnly ? 'Read-only while kept in sync' : '…or add an id by hand'}
          value={manualId}
          disabled={readOnly}
          className="w-full font-mono sm:max-w-56"
          onChange={(event) => onManualChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            addManual();
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={readOnly || manual.length === 0}
          onClick={addManual}
        >
          Add
        </Button>
      </div>
      <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto rounded-lg border border-border/60 bg-muted/30 p-2">
        {choices.length === 0 && selectedChoices.length === 0 ? (
          <p className="px-1 py-2 text-xs text-muted-foreground">Nothing found. Detect models or add an id by hand.</p>
        ) : null}
        {choices.map((choice) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is passed as children.
          <label
            key={choice.id}
            className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-1 py-1.5 hover:bg-accent/40"
          >
            <Checkbox
              checked={selected.includes(choice.id)}
              disabled={readOnly}
              aria-label={choice.id}
              onCheckedChange={() => onToggle(choice.id)}
            />
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{choice.label}</span>
            {choice.detected ? (
              <Badge size="sm" variant="label">
                detected
              </Badge>
            ) : null}
          </label>
        ))}
        {selectedChoices.map((id) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is passed as children.
          <label key={id} className="flex min-w-0 items-center gap-2.5 rounded-md px-1 py-1.5">
            <Checkbox checked disabled aria-label={id} />
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{id}</span>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={`Remove ${id}`}
              disabled={readOnly}
              onClick={() => onToggle(id)}
            >
              <XIcon />
            </Button>
          </label>
        ))}
      </div>
    </div>
  );
}

function ProviderDetail({
  initial,
  onSaved,
  onDeleted,
  confirm,
}: {
  initial: ProviderForm;
  onSaved: (provider: Provider) => void;
  onDeleted: () => void;
  confirm: (request: ConfirmRequest) => void;
}) {
  const catalog = useResource(() => fetchModels(api), []);
  const [form, setForm] = useState(initial);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [outcome, setOutcome] = useState<ProbeOutcome | null>(null);
  const [detected, setDetected] = useState<string[]>([]);
  const [manualId, setManualId] = useState('');
  const patch = (update: Partial<ProviderForm>) => setForm((current) => ({ ...current, ...update }));

  const toggleModel = (id: string) =>
    setForm((current) => ({
      ...current,
      models: current.models.includes(id) ? current.models.filter((model) => model !== id) : [...current.models, id],
    }));

  const test = async () => {
    const selected = firstSelectedModel(catalog.data?.models ?? [], form.models);
    if (selected === null && form.models.length > 0) {
      setOutcome({ models: { ok: false, error: 'unreachable' } });
      return;
    }
    const found = validateProbeDraft(form);
    setProblems(found);
    if (found.length > 0) return;
    setTesting(true);
    setOutcome(null);
    const result = await probeProvider(api, testProbeBody(form, catalog.data?.models ?? [])).catch(() => null);
    setTesting(false);
    if (result === null) {
      setOutcome({ models: { ok: false, error: 'unreachable' } });
      return;
    }
    setOutcome(result);
    if (result.models.ok) setDetected(result.models.models);
  };

  const detect = async () => {
    const found = validateProbeDraft(form);
    setProblems(found);
    if (found.length > 0) return;
    setDetecting(true);
    setOutcome(null);
    const result = await probeProvider(api, probeBodyFor(form, false)).catch(() => null);
    setDetecting(false);
    if (result === null) {
      setOutcome({ models: { ok: false, error: 'unreachable' } });
      return;
    }
    setOutcome(result);
    if (!result.models.ok) return;
    const discovered = result.models.models;
    setDetected(discovered);
    setForm((current) => {
      const additions = discovered.filter((model) => !current.models.includes(model));
      return additions.length === 0 ? current : { ...current, models: [...current.models, ...additions] };
    });
  };

  const submit = async () => {
    const draft: ProviderDraft = {
      name: form.name.trim(),
      kind: form.kind,
      baseUrl: form.baseUrl.trim(),
      models: form.models,
      modelsAuto: form.modelsAuto,
      enabled: form.enabled,
    };
    const found = validateProviderDraft(draft);
    setProblems(found);
    if (found.length > 0) return;
    setBusy(true);
    const saved = await attempt('Could not save the provider', async () => {
      if (form.id === null) {
        const key = form.apiKey.trim();
        return createProvider(api, draft, key.length === 0 ? null : key);
      }
      return updateProvider(api, form.id, draft, keyUpdate(form));
    });
    setBusy(false);
    if (saved !== undefined) {
      notifySuccess('Provider saved', saved.name);
      onSaved(saved);
    }
  };

  const remove = () => {
    if (form.id === null) return;
    const id = form.id;
    confirm({
      title: `Delete ${initial.name}?`,
      description: 'Chats that use its models fall back to the next model in their chain.',
      confirmLabel: 'Delete provider',
      run: () =>
        attempt('Could not delete the provider', async () => {
          await deleteProvider(api, id);
          onDeleted();
        }),
    });
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <SplitDetailHeader
        icon={<BotIcon className="size-5 text-muted-foreground" />}
        title={form.id === null ? 'New provider' : initial.name}
        actions={
          <Switch
            aria-label="Provider enabled"
            checked={form.enabled}
            onCheckedChange={(enabled) => patch({ enabled })}
          />
        }
      />
      <SplitDetailRow
        title="Display name"
        control={
          <Input
            aria-label="Display name"
            value={form.name}
            onChange={(event) => patch({ name: event.currentTarget.value })}
            className="w-full sm:w-64"
          />
        }
      />
      <SplitDetailRow
        title="Kind"
        description="The API this provider speaks."
        control={
          <Select value={form.kind} onValueChange={(kind) => patch({ kind: kind as ProviderKind })}>
            <SelectTrigger size="sm" className="w-full sm:w-52" aria-label="Kind">
              <SelectValue>{kindLabel(form.kind)}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {KINDS.map((option) => (
                <SelectItem hideIndicator key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      {form.kind === 'openai_compatible' ? (
        <SplitDetailRow
          title="Base URL"
          description="Ends before /chat/completions."
          control={
            <Input
              aria-label="Base URL"
              placeholder="https://models.example.com/v1"
              value={form.baseUrl}
              onChange={(event) => patch({ baseUrl: event.currentTarget.value })}
              className="w-full font-mono sm:w-64"
            />
          }
        />
      ) : null}
      <SplitDetailRow
        title="API key"
        description="Stored encrypted. It can be replaced, never read back."
        control={<ApiKeyField form={form} patch={patch} />}
      />
      <SplitDetailRow
        title="Models"
        description={
          form.modelsAuto
            ? 'Kept in sync with the provider, so the selection is read-only. Refresh it any time from the provider list.'
            : 'Check the models to offer. Detect fills the list from the provider; you can still add an id by hand.'
        }
        control={
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={testing || detecting}
              onClick={() => void test()}
            >
              {testing ? <Spinner size="sm" /> : null}
              Test
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={testing || detecting}
              onClick={() => void detect()}
            >
              {detecting ? <Spinner size="sm" /> : <SearchIcon />}
              Detect models
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {outcome === null ? null : <TestOutcome outcome={outcome} />}
          <ModelsPicker
            models={catalog.data?.models ?? []}
            detected={detected}
            selected={form.models}
            manualId={manualId}
            readOnly={form.modelsAuto}
            onManualReset={setManualId}
            onToggle={toggleModel}
            onManualChange={setManualId}
            onManualAdd={(id) =>
              setForm((current) =>
                current.models.includes(id) ? current : { ...current, models: [...current.models, id] },
              )
            }
          />
        </div>
      </SplitDetailRow>
      <SplitDetailRow
        title="Keep in sync"
        description="Hourly, Hector pulls the provider's model list. Newly enabled models join the implicit chain."
        control={
          <Switch
            aria-label="Keep in sync"
            checked={form.modelsAuto}
            onCheckedChange={(modelsAuto) => patch({ modelsAuto })}
          />
        }
      />
      {problems.length > 0 ? (
        <div className="border-t border-border/50 px-4 py-3">
          <SettingsNotice tone="error">{problems.join(' ')}</SettingsNotice>
        </div>
      ) : null}
      <div className="flex items-center gap-2 border-t border-border/50 px-4 py-3">
        {form.id === null ? null : (
          <Button type="button" size="sm" variant="ghost-destructive" onClick={remove}>
            Delete provider
          </Button>
        )}
        <Button type="submit" size="sm" className="ms-auto" disabled={busy}>
          {busy ? <Spinner size="sm" /> : null}
          {form.id === null ? 'Add provider' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}

function ApiKeyField({ form, patch }: { form: ProviderForm; patch: (update: Partial<ProviderForm>) => void }) {
  if (form.keyMode === 'replace' || !form.hasKey) {
    return (
      <div className="flex w-full items-center gap-2">
        <Input
          type="password"
          aria-label="API key"
          autoComplete="off"
          placeholder={form.hasKey ? 'New key' : 'Optional for local servers'}
          value={form.apiKey}
          onChange={(event) => patch({ apiKey: event.currentTarget.value })}
          className="w-full font-mono"
        />
        {form.hasKey ? (
          <Button size="sm" variant="ghost" onClick={() => patch({ keyMode: 'keep', apiKey: '' })}>
            Keep
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <span className="font-mono text-xs text-muted-foreground">
        {form.keyMode === 'clear' ? 'Cleared on save' : '•••••••• set'}
      </span>
      {form.keyMode === 'clear' ? (
        <Button size="sm" variant="outline" onClick={() => patch({ keyMode: 'keep' })}>
          Undo
        </Button>
      ) : (
        <>
          <Button size="sm" variant="outline" onClick={() => patch({ keyMode: 'replace' })}>
            Replace
          </Button>
          <Button size="sm" variant="ghost-destructive" onClick={() => patch({ keyMode: 'clear' })}>
            Clear
          </Button>
        </>
      )}
    </div>
  );
}

function ManagedProviderDetail({
  provider,
  testing,
  refreshing,
  onTest,
  onRefresh,
}: {
  provider: Provider;
  testing: boolean;
  refreshing: boolean;
  onTest: () => void;
  onRefresh: () => void;
}) {
  const actions = (
    <>
      <Badge variant="secondary">Managed by config</Badge>
      <Button size="xs" variant="outline" disabled={testing || refreshing} onClick={onTest}>
        {testing ? <Spinner size="sm" /> : null}
        Test
      </Button>
      {provider.modelsAuto ? (
        <Button size="xs" variant="outline" disabled={testing || refreshing} onClick={onRefresh}>
          {refreshing ? <Spinner size="sm" /> : <RefreshCwIcon />}
          Refresh models
        </Button>
      ) : null}
    </>
  );
  return (
    <div>
      <SplitDetailHeader
        icon={<BotIcon className="size-5 text-muted-foreground" />}
        title={provider.name}
        actions={actions}
      />
      <div className="border-t border-border/50 px-4 py-3">
        <SettingsNotice tone="info">
          This provider is declared in the mounted providers file. Edit or delete it there, not here. Testing and
          refreshing models still work from the provider list.
        </SettingsNotice>
      </div>
      <div className="border-t border-border/50 px-4 py-3">
        <SettingsDetails>
          <SettingsDetail label="Kind">{kindLabel(provider.kind)}</SettingsDetail>
          <SettingsDetail label="Base URL">{provider.baseUrl ?? '—'}</SettingsDetail>
          <SettingsDetail label="API key">{provider.hasApiKey ? 'set' : 'none'}</SettingsDetail>
          <SettingsDetail label="Keep in sync">{provider.modelsAuto ? 'on' : 'off'}</SettingsDetail>
          <SettingsDetail label="Models">
            {provider.models.length === 0 ? 'none' : provider.models.join(', ')}
          </SettingsDetail>
        </SettingsDetails>
      </div>
    </div>
  );
}

function ProvidersSection({ confirm }: { confirm: (request: ConfirmRequest) => void }) {
  const providers = useResource(() => fetchProviders(api), []);
  const [selected, setSelected] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const list = providers.data ?? [];
  const current =
    selected === NEW_PROVIDER ? null : (list.find((provider) => provider.id === selected) ?? list[0] ?? null);
  const activeId = selected === NEW_PROVIDER ? NEW_PROVIDER : (current?.id ?? NEW_PROVIDER);

  const apply = (provider: Provider) =>
    providers.setData((items) => (items ?? []).map((item) => (item.id === provider.id ? provider : item)));

  const toggle = (provider: Provider, enabled: boolean) =>
    void attempt('Could not update the provider', async () => {
      const saved = await updateProvider(
        api,
        provider.id,
        {
          name: provider.name,
          kind: provider.kind,
          baseUrl: provider.baseUrl ?? '',
          models: provider.models,
          modelsAuto: provider.modelsAuto,
          enabled,
        },
        { action: 'keep' },
      );
      apply(saved);
    });

  const testRow = (provider: Provider) => {
    setBusyRow(provider.id);
    void probeProvider(api, { providerId: provider.id, model: provider.models[0] })
      .then(
        (outcome) =>
          notifySuccess(
            `${provider.name} · ${outcome.models.ok ? 'test ok' : 'test failed'}`,
            probeOutcomeText(outcome),
          ),
        (cause: unknown) => notifyError('Could not test the provider', cause),
      )
      .finally(() => setBusyRow(null));
  };

  const refreshRow = (provider: Provider) => {
    setBusyRow(provider.id);
    void attempt('Could not refresh the models', async () => {
      const saved = await refreshProviderModels(api, provider.id);
      apply(saved);
      notifySuccess('Models refreshed', `${saved.name} · ${saved.models.length} models`);
    }).finally(() => setBusyRow(null));
  };

  const select = (id: string) => {
    setSelected(id);
    setDetailOpen(true);
  };

  return (
    <SettingsSection
      title="Providers"
      variant="plain"
      titleAction={
        <Button size="icon-xs" variant="ghost-muted" aria-label="Add provider" onClick={() => select(NEW_PROVIDER)}>
          <PlusIcon />
        </Button>
      }
      description="Where Hector sends requests. Each provider serves one or more models."
    >
      {providers.data === null ? (
        <SettingsLoadingRows rows={3} />
      ) : (
        <SettingsSplit
          detailOpen={detailOpen}
          backLabel="Providers"
          onBack={() => setDetailOpen(false)}
          list={
            <>
              {list.map((provider) => (
                <SplitListRow
                  key={provider.id}
                  selected={provider.id === activeId}
                  icon={<BotIcon className="size-4 text-muted-foreground" />}
                  title={provider.name}
                  subtitle={provider.enabled ? providerSubtitle(provider) : 'Disabled'}
                  trailing={
                    <>
                      {provider.source === 'config' ? (
                        <Badge size="sm" variant="secondary">
                          Managed by config
                        </Badge>
                      ) : null}
                      {provider.hasApiKey || provider.kind === 'openai_compatible' ? null : (
                        <Badge variant="error">No key</Badge>
                      )}
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        aria-label={`Test ${provider.name}`}
                        disabled={busyRow !== null}
                        onClick={() => testRow(provider)}
                      >
                        {busyRow === provider.id ? <Spinner size="sm" /> : null}
                        Test
                      </Button>
                      {provider.modelsAuto ? (
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={`Refresh ${provider.name} models`}
                          disabled={busyRow !== null}
                          onClick={() => refreshRow(provider)}
                        >
                          {busyRow === provider.id ? <Spinner size="sm" /> : <RefreshCwIcon />}
                        </Button>
                      ) : null}
                      {provider.source === 'config' ? null : (
                        <Switch
                          size="sm"
                          aria-label={`${provider.name} enabled`}
                          checked={provider.enabled}
                          onCheckedChange={(enabled) => toggle(provider, enabled)}
                        />
                      )}
                    </>
                  }
                  onSelect={() => select(provider.id)}
                />
              ))}
              {list.length === 0 || activeId === NEW_PROVIDER ? (
                <SplitListRow
                  selected={activeId === NEW_PROVIDER}
                  icon={<PlusIcon className="size-4 text-muted-foreground" />}
                  title="New provider"
                  subtitle="OpenAI, Anthropic or any compatible server"
                  onSelect={() => select(NEW_PROVIDER)}
                />
              ) : null}
            </>
          }
          detail={
            current !== null && current.source === 'config' ? (
              <ManagedProviderDetail
                provider={current}
                testing={busyRow === current.id}
                refreshing={busyRow === current.id}
                onTest={() => testRow(current)}
                onRefresh={() => refreshRow(current)}
              />
            ) : (
              <ProviderDetail
                key={activeId}
                initial={current === null ? emptyForm() : formFor(current)}
                confirm={confirm}
                onSaved={(saved) => {
                  providers.setData((items) => {
                    const rest = (items ?? []).filter((item) => item.id !== saved.id);
                    return [...rest, saved].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
                  });
                  setSelected(saved.id);
                }}
                onDeleted={() => {
                  setSelected(null);
                  setDetailOpen(false);
                  void providers.reload();
                }}
              />
            )
          }
        />
      )}
    </SettingsSection>
  );
}

function DefaultChainSection() {
  const catalog = useResource(() => fetchModels(api), []);
  const chain = useResource(() => fetchModelChain(api), []);
  const save = (next: string[]) => {
    const previous = chain.data;
    chain.setData(next);
    void attempt('Could not save the model chain', async () => {
      chain.setData(await saveModelChain(api, next));
    }).then((result) => {
      if (result === undefined) chain.setData(previous);
    });
  };
  const current = chain.data ?? [];
  const models = catalog.data?.models ?? [];
  const defaultChain = catalog.data?.defaultChain ?? [];
  const labels = defaultChain.map((id) => {
    const found = models.find((model) => model.id === id);
    return found === undefined ? id : `${found.modelId} · ${found.providerName}`;
  });
  const usingDefault = chain.data !== null && chain.data.length === 0;
  return (
    <SettingsSection
      title="Default model chain"
      description="Hector tries these in order and falls back to the next when one fails."
      headerAction={
        <AddModelMenu
          chain={current}
          models={models}
          disabled={chain.data === null}
          onAdd={(id) => save([...current, id])}
        />
      }
    >
      {chain.data === null ? (
        <SettingsLoadingRows rows={2} />
      ) : usingDefault ? (
        <SettingsEmptyRow>
          Using the default: {labels.length === 0 ? 'every enabled model, providers in order.' : labels.join(' → ')}
        </SettingsEmptyRow>
      ) : (
        <ModelChainRows chain={current} models={models} onChange={save} />
      )}
    </SettingsSection>
  );
}

export function ModelsSettings() {
  const isAdmin = useSession((state) => state.user?.role === 'admin');
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  return (
    <SettingsPageContainer>
      <DefaultChainSection />
      {isAdmin ? <ProvidersSection confirm={setRequest} /> : null}
      <ConfirmDialog request={request} onClose={() => setRequest(null)} />
    </SettingsPageContainer>
  );
}
