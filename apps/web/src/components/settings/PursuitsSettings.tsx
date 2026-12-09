import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import { PURSUITS_PAUSED_NOTICE } from '@hector/client/pursuit-format';
import { listRunners } from '@hector/client/runners-api';
import { fetchModelChain, fetchModels } from '@hector/client/settings-api';
import type { PursuitSettingsInput } from '@hector/protocol';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, notifyError } from '~/lib/notify';
import { useSession } from '~/session';
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '../ui/select';
import { Switch } from '../ui/switch';
import { SettingsNumber } from './controls';
import { AddModelMenu, ModelChainRows } from './ModelChainEditor';
import {
  SettingsLoadingRows,
  SettingsNotice,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from './SettingsLayout';

const SANDBOX = 'sandbox';

export function PursuitsSettings() {
  const user = useSession((state) => state.user);
  const settings = useResource(() => fetchUserSettings(api), []);
  const runners = useResource(() => listRunners(api), []);
  const models = useResource(() => fetchModels(api).then((data) => data.models), []);
  const defaultChain = useResource(() => fetchModelChain(api), []);
  const pursuits = settings.data?.pursuits ?? null;
  const ownRunners = (runners.data?.items ?? []).filter(
    (runner) => runner.kind === 'personal' && runner.ownerId === user?.id,
  );

  const save = (patch: PursuitSettingsInput) => {
    if (settings.data === null) return;
    const previous = settings.data;
    settings.setData({ ...previous, pursuits: { ...previous.pursuits, ...patch } });
    void attempt('Could not save Pursuits', async () => {
      settings.setData(await saveUserSettings(api, { pursuits: patch }));
    }).then((result) => {
      if (result === undefined) settings.setData(previous);
    });
  };

  const runnerLabel = (id: string) =>
    id === SANDBOX
      ? 'A fresh sandbox'
      : (ownRunners.find((runner) => runner.id === id)?.name ?? 'A runner you no longer have');

  const toggleOwnChain = (on: boolean) => {
    if (!on) {
      save({ pursuitModel: null });
      return;
    }
    const chain = defaultChain.data ?? [];
    if (chain.length === 0) {
      notifyError('No default chain', 'Set up your default model chain under Models first.');
      return;
    }
    save({ pursuitModel: chain });
  };

  return (
    <SettingsPageContainer>
      {settings.data?.pursuitsPaused ? (
        <SettingsNotice tone="warning">
          Pursuits are {PURSUITS_PAUSED_NOTICE}. Queued ones run when your admin resumes them.
        </SettingsNotice>
      ) : null}
      {pursuits === null ? (
        <SettingsLoadingRows rows={4} />
      ) : (
        <>
          <SettingsSection
            title="Pursuits"
            description="Hector starts Pursuits on its own from your interests, works on them in the background and posts each result to your inbox."
          >
            <SettingsRow
              title="Start Pursuits"
              description="When off, Hector never starts one on its own. You can still ask it to look into something."
              control={
                <Switch
                  aria-label="Start Pursuits"
                  checked={pursuits.enabled}
                  onCheckedChange={(enabled) => save({ enabled })}
                />
              }
            />
            <SettingsRow
              title="Where they run"
              description="A sandbox is a throwaway machine. A runner of yours can reach your files and network."
              control={
                <Select
                  value={pursuits.pursuitRunner}
                  onValueChange={(value) => {
                    if (value !== null) save({ pursuitRunner: value });
                  }}
                >
                  <SelectTrigger size="sm" className="w-full sm:w-48" aria-label="Where Pursuits run">
                    <SelectValue>{runnerLabel(pursuits.pursuitRunner)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem hideIndicator value={SANDBOX}>
                      A fresh sandbox
                    </SelectItem>
                    {ownRunners.map((runner) => (
                      <SelectItem hideIndicator key={runner.id} value={runner.id}>
                        {runner.name}
                        {runner.online ? '' : ' (offline)'}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
            <SettingsRow
              title="Pursuits per day"
              description="At most this many start each day, in your time zone."
              control={
                <SettingsNumber
                  label="Pursuits per day"
                  value={pursuits.perDay}
                  min={1}
                  max={10}
                  onCommit={(perDay) => save({ perDay })}
                />
              }
            />
          </SettingsSection>
          <SettingsSection
            title="Model"
            description="A cheaper chain keeps long Pursuits affordable."
            headerAction={
              pursuits.pursuitModel === null ? null : (
                <AddModelMenu
                  chain={pursuits.pursuitModel}
                  models={models.data ?? []}
                  onAdd={(id) => save({ pursuitModel: [...(pursuits.pursuitModel ?? []), id] })}
                />
              )
            }
          >
            <SettingsRow
              title="Use a separate chain"
              description={
                pursuits.pursuitModel === null
                  ? 'Pursuits use your default model chain.'
                  : 'Pursuits use the chain below.'
              }
              control={
                <Switch
                  aria-label="Use a separate chain"
                  checked={pursuits.pursuitModel !== null}
                  onCheckedChange={toggleOwnChain}
                />
              }
            />
            {pursuits.pursuitModel === null ? null : (
              <ModelChainRows
                chain={pursuits.pursuitModel}
                models={models.data ?? []}
                onChange={(pursuitModel) => save({ pursuitModel })}
              />
            )}
          </SettingsSection>
        </>
      )}
    </SettingsPageContainer>
  );
}
