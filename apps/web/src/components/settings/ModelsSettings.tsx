import {
  type ApiKeyUpdate,
  createProvider,
  deleteProvider,
  fetchModelChain,
  fetchModels,
  fetchProviders,
  type ProviderDraft,
  parseModels,
  saveModelChain,
  updateProvider,
  validateProviderDraft,
} from '@hector/client/settings-api';
import type { Provider, ProviderKind } from '@hector/protocol';
import { BotIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, notifySuccess } from '~/lib/notify';
import { useSession } from '~/session';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '../ui/select';
import { Spinner } from '../ui/spinner';
import { Switch } from '../ui/switch';
import { Textarea } from '../ui/textarea';
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog';
import { AddModelMenu, ModelChainRows } from './ModelChainEditor';
import { SettingsLoadingRows, SettingsNotice, SettingsPageContainer, SettingsSection } from './SettingsLayout';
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
  modelsText: string;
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
    modelsText: '',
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
    modelsText: provider.models.join('\n'),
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

function DefaultChainSection() {
  const models = useResource(() => fetchModels(api), []);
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
  return (
    <SettingsSection
      title="Default model chain"
      description="Hector tries these in order and falls back to the next when one fails."
      headerAction={
        <AddModelMenu
          chain={current}
          models={models.data ?? []}
          disabled={chain.data === null}
          onAdd={(id) => save([...current, id])}
        />
      }
    >
      {chain.data === null ? (
        <SettingsLoadingRows rows={2} />
      ) : (
        <ModelChainRows chain={current} models={models.data ?? []} onChange={save} />
      )}
    </SettingsSection>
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
  const [form, setForm] = useState(initial);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const patch = (update: Partial<ProviderForm>) => setForm((current) => ({ ...current, ...update }));

  const submit = async () => {
    const draft: ProviderDraft = {
      name: form.name.trim(),
      kind: form.kind,
      baseUrl: form.baseUrl.trim(),
      models: parseModels(form.modelsText),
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
      <SplitDetailRow title="Models" description="One model id per line, as the provider names them.">
        <Textarea
          aria-label="Models"
          value={form.modelsText}
          onChange={(event) => patch({ modelsText: event.currentTarget.value })}
          className="font-mono text-xs"
          rows={4}
        />
      </SplitDetailRow>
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

function ProvidersSection({ confirm }: { confirm: (request: ConfirmRequest) => void }) {
  const providers = useResource(() => fetchProviders(api), []);
  const [selected, setSelected] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const list = providers.data ?? [];
  const current =
    selected === NEW_PROVIDER ? null : (list.find((provider) => provider.id === selected) ?? list[0] ?? null);
  const activeId = selected === NEW_PROVIDER ? NEW_PROVIDER : (current?.id ?? NEW_PROVIDER);

  const toggle = (provider: Provider, enabled: boolean) =>
    void attempt('Could not update the provider', async () => {
      const saved = await updateProvider(
        api,
        provider.id,
        { name: provider.name, kind: provider.kind, baseUrl: provider.baseUrl ?? '', models: provider.models, enabled },
        { action: 'keep' },
      );
      providers.setData((items) => (items ?? []).map((item) => (item.id === saved.id ? saved : item)));
    });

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
                      {provider.hasApiKey || provider.kind === 'openai_compatible' ? null : (
                        <Badge variant="error">No key</Badge>
                      )}
                      <Switch
                        size="sm"
                        aria-label={`${provider.name} enabled`}
                        checked={provider.enabled}
                        onCheckedChange={(enabled) => toggle(provider, enabled)}
                      />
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
          }
        />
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
