import { dateTime, modelLabel } from '@hector/client/format';
import { statusWord, stepsText, tokensText, usageDetail, usageTotals } from '@hector/client/pursuit-format';
import { fetchAdminSettings, listAdminPursuits, saveAdminSettings } from '@hector/client/pursuits-api';
import { fetchModels, saveDefaultModelChain } from '@hector/client/settings-api';
import type {
  AdminPursuit,
  AdminSettings,
  Model,
  UpdateAdminSettingsRequest,
  WebSearchProvider,
} from '@hector/protocol';
import { useState } from 'react';
import { api } from '~/api';
import { type Resource, useResource } from '~/hooks/useResource';
import { attempt, notifySuccess } from '~/lib/notify';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '../ui/select';
import { Spinner } from '../ui/spinner';
import { Switch } from '../ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { ConfirmDialog, type ConfirmRequest } from './ConfirmDialog';
import { SettingsNumber } from './controls';
import { AddModelMenu, ModelChainRows } from './ModelChainEditor';
import {
  SettingsEmptyRow,
  SettingsGroup,
  SettingsLoadingRows,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  StatusDot,
} from './SettingsLayout';

const NO_MODEL = 'none';
const SEARCH_OFF = 'off';
type SearchChoice = WebSearchProvider | typeof SEARCH_OFF;

const SEARCH_LABELS: Record<SearchChoice, string> = { off: 'Off', exa: 'Exa', brave: 'Brave', searxng: 'SearXNG' };

function statusTone(pursuit: AdminPursuit): 'success' | 'muted' | 'warning' | 'error' | 'info' {
  if (pursuit.status === 'running') return 'info';
  if (pursuit.status === 'done') return 'success';
  if (pursuit.status === 'failed') return 'error';
  if (pursuit.status === 'stopped') return 'warning';
  return 'muted';
}

function WebSearchRows({
  settings,
  save,
}: {
  settings: AdminSettings;
  save: (patch: UpdateAdminSettingsRequest, done: string) => Promise<boolean>;
}) {
  const current = settings.webSearch;
  const [provider, setProvider] = useState<SearchChoice>(current?.provider ?? SEARCH_OFF);
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(current?.baseUrl ?? '');
  const [busy, setBusy] = useState(false);
  const keyed = provider === 'exa' || provider === 'brave';
  const keyStored = current !== null && current.provider === provider && current.hasApiKey;
  const dirty =
    provider !== (current?.provider ?? SEARCH_OFF) ||
    apiKey.trim().length > 0 ||
    (provider === 'searxng' && baseUrl.trim() !== (current?.baseUrl ?? ''));
  const apply = async () => {
    setBusy(true);
    const webSearch =
      provider === SEARCH_OFF
        ? null
        : provider === 'searxng'
          ? { provider, baseUrl: baseUrl.trim() }
          : { provider, ...(apiKey.trim().length === 0 ? {} : { apiKey: apiKey.trim() }) };
    if (await save({ webSearch }, 'Web search saved')) setApiKey('');
    setBusy(false);
  };
  return (
    <>
      <SettingsRow
        title="Web search"
        description="The provider behind Hector’s web_search tool."
        control={
          <Select value={provider} onValueChange={(value) => setProvider(value as SearchChoice)}>
            <SelectTrigger size="sm" className="w-full sm:w-40" aria-label="Web search provider">
              <SelectValue>{SEARCH_LABELS[provider]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {(Object.keys(SEARCH_LABELS) as SearchChoice[]).map((choice) => (
                <SelectItem hideIndicator key={choice} value={choice}>
                  {SEARCH_LABELS[choice]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      {keyed ? (
        <SettingsRow
          title="API key"
          description="Write-only. Leave empty to keep the stored key."
          control={
            <Input
              type="password"
              autoComplete="off"
              aria-label="Web search API key"
              placeholder={keyStored ? '•••••••• set' : 'Paste the key'}
              value={apiKey}
              className="w-full font-mono sm:w-56"
              onChange={(event) => setApiKey(event.currentTarget.value)}
            />
          }
        />
      ) : null}
      {provider === 'searxng' ? (
        <SettingsRow
          title="Base URL"
          description="Your SearXNG instance, with JSON output enabled."
          control={
            <Input
              aria-label="SearXNG base URL"
              placeholder="https://search.example.com"
              value={baseUrl}
              className="w-full font-mono sm:w-56"
              onChange={(event) => setBaseUrl(event.currentTarget.value)}
            />
          }
        />
      ) : null}
      {dirty ? (
        <div data-slot="settings-row" className="flex justify-end gap-2 px-3 py-2.5 sm:px-4">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setProvider(current?.provider ?? SEARCH_OFF);
              setApiKey('');
              setBaseUrl(current?.baseUrl ?? '');
            }}
          >
            Discard
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void apply()}>
            {busy ? <Spinner size="sm" /> : null}
            Save web search
          </Button>
        </div>
      ) : null}
    </>
  );
}

function UsageLog({ pursuits }: { pursuits: Resource<AdminPursuit[]> }) {
  const list = pursuits.data ?? [];
  return (
    <SettingsSection
      title="Pursuit usage"
      variant="plain"
      description={pursuits.data === null ? 'Every member’s Pursuits and what each one used.' : usageTotals(list)}
    >
      {pursuits.data === null ? (
        <SettingsLoadingRows rows={3} />
      ) : list.length === 0 ? (
        <SettingsGroup>
          <SettingsEmptyRow>No Pursuits yet.</SettingsEmptyRow>
        </SettingsGroup>
      ) : (
        <SettingsGroup className="overflow-hidden">
          <Table className="text-[0.8125rem]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="ps-4">Pursuit</TableHead>
                <TableHead className="max-sm:hidden">Member</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-end max-md:hidden">Steps</TableHead>
                <TableHead className="pe-4 text-end">Tokens</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((pursuit) => (
                <TableRow key={pursuit.id} className="border-border/50">
                  <TableCell className="max-w-72 ps-4">
                    <div className="truncate font-medium text-foreground">{pursuit.title}</div>
                    <div className="truncate text-2xs text-muted-foreground">
                      {dateTime(pursuit.createdAt)}
                      {pursuit.model === null ? '' : ` · ${pursuit.model.split('/').pop()}`}
                    </div>
                  </TableCell>
                  <TableCell className="max-sm:hidden">{pursuit.displayName}</TableCell>
                  <TableCell>
                    <StatusDot tone={statusTone(pursuit)} label={statusWord(pursuit)} />
                  </TableCell>
                  <TableCell className="text-end tabular-nums max-md:hidden">{stepsText(pursuit.steps)}</TableCell>
                  <TableCell className="pe-4 text-end tabular-nums" title={usageDetail(pursuit.usage)}>
                    {tokensText(pursuit.usage)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}

function DefaultChainSection({ chain, models }: { chain: string[]; models: Model[] }) {
  const [busy, setBusy] = useState(false);
  const save = async (next: string[]) => {
    setBusy(true);
    const saved = await attempt('Could not save the default chain', () => saveDefaultModelChain(api, next));
    setBusy(false);
    if (saved !== undefined) notifySuccess('Default chain saved');
  };
  return (
    <SettingsSection
      title="Default chain"
      description="Chats with no chain of their own start here; an empty default falls back to every enabled model."
      headerAction={
        <AddModelMenu chain={chain} models={models} disabled={busy} onAdd={(id) => void save([...chain, id])} />
      }
    >
      {chain.length === 0 ? (
        <SettingsEmptyRow>No default chain. Every enabled model is tried, providers in order.</SettingsEmptyRow>
      ) : (
        <ModelChainRows chain={chain} models={models} disabled={busy} onChange={(next) => void save(next)} />
      )}
    </SettingsSection>
  );
}

export function AdminInstanceSettings() {
  const settings = useResource(() => fetchAdminSettings(api), []);
  const catalog = useResource(() => fetchModels(api), []);
  const models = catalog.data?.models ?? [];
  const pursuits = useResource(() => listAdminPursuits(api), []);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const data = settings.data;

  const save = async (patch: UpdateAdminSettingsRequest, done: string): Promise<boolean> => {
    const saved = await attempt('Could not save instance settings', () => saveAdminSettings(api, patch));
    if (saved === undefined) return false;
    settings.setData(saved);
    notifySuccess(done);
    return true;
  };

  const chooseEmbedding = (value: string) => {
    const embeddingModel = value === NO_MODEL ? null : value;
    if (data === null || embeddingModel === data.embeddingModel) return;
    setRequest({
      title: 'Change the embedding model?',
      description:
        'Every stored embedding is cleared and memory is re-indexed in the background. Recall is weaker until it finishes.',
      confirmLabel: 'Change model',
      destructive: false,
      run: () => save({ embeddingModel }, 'Embedding model saved'),
    });
  };

  const embeddingLabel = (id: string | null) => {
    if (id === null) return 'None';
    const label = modelLabel(id, models);
    return label.provider === null ? label.model : `${label.model} · ${label.provider}`;
  };

  return (
    <SettingsPageContainer>
      {data === null ? (
        <SettingsLoadingRows rows={4} />
      ) : (
        <>
          <SettingsSection title="Memory and search">
            <SettingsRow
              title="Embedding model"
              description="Turns memory into vectors for recall. Must be an OpenAI-compatible or OpenAI model."
              control={
                <Select
                  value={data.embeddingModel ?? NO_MODEL}
                  onValueChange={(value) => chooseEmbedding(String(value))}
                >
                  <SelectTrigger size="sm" className="w-full sm:w-72" aria-label="Embedding model">
                    <SelectValue>{embeddingLabel(data.embeddingModel)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem hideIndicator value={NO_MODEL}>
                      None
                    </SelectItem>
                    {models.map((model) => (
                      <SelectItem hideIndicator key={model.id} value={model.id}>
                        {model.modelId} · {model.providerName}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            <WebSearchRows settings={data} save={save} />
          </SettingsSection>
          <DefaultChainSection chain={data.defaultModelChain} models={models} />
          <SettingsSection title="Pursuits">
            <SettingsRow
              title="Pause all Pursuits"
              description="Running Pursuits stop and nothing new starts. Queued ones run after you resume."
              status={data.pursuitsPaused ? <Badge variant="warning">Paused</Badge> : null}
              control={
                <Switch
                  aria-label="Pause all Pursuits"
                  checked={data.pursuitsPaused}
                  onCheckedChange={(pursuitsPaused) =>
                    void save({ pursuitsPaused }, pursuitsPaused ? 'Pursuits paused' : 'Pursuits resumed').then(() =>
                      pursuits.reload(),
                    )
                  }
                />
              }
            />
            <SettingsRow
              title="Max steps"
              description="Tool steps one Pursuit may take before it writes up what it has."
              control={
                <SettingsNumber
                  label="Max steps"
                  value={data.maxSteps}
                  min={5}
                  max={200}
                  onCommit={(maxSteps) => void save({ maxSteps }, 'Limit saved')}
                />
              }
            />
            <SettingsRow
              title="Max minutes"
              description="Wall-clock time one Pursuit may run."
              control={
                <SettingsNumber
                  label="Max minutes"
                  value={data.maxMinutes}
                  min={5}
                  max={240}
                  onCommit={(maxMinutes) => void save({ maxMinutes }, 'Limit saved')}
                />
              }
            />
          </SettingsSection>
          <UsageLog pursuits={pursuits} />
        </>
      )}
      <ConfirmDialog request={request} onClose={() => setRequest(null)} />
    </SettingsPageContainer>
  );
}
