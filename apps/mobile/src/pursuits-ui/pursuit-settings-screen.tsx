import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import { PURSUITS_PAUSED_NOTICE, perDayText } from '@hector/client/pursuit-format';
import { fetchModelChain } from '@hector/client/settings-api';
import type { PursuitSettings, PursuitSettingsInput, Runner } from '@hector/protocol';
import { Check } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { useAppData } from '../chat-ui/app-data';
import { Stepper } from '../notifications/stepper';
import { ChainEditor } from '../settings-ui/model-chain';
import { SettingsPage } from '../settings-ui/settings-page';
import { Ellipsis, Index, IndexRow, Section, Segmented, StatusDot, Switch, Text, useTheme, useToast } from '../ui';

const PER_DAY_MIN = 1;
const PER_DAY_MAX = 10;

type ModelMode = 'default' | 'custom';

function Selected({ on }: { on: boolean }) {
  const { c } = useTheme();
  return <View style={styles.check}>{on ? <Check size={18} color={c.ink} strokeWidth={1.5} /> : null}</View>;
}

function RunnerChoices({
  value,
  runners,
  onSelect,
}: {
  value: string;
  runners: Runner[];
  onSelect: (runner: string) => void;
}) {
  return (
    <Index>
      <IndexRow
        title="Sandbox"
        description="New and isolated each time, removed after"
        trailing={<Selected on={value === 'sandbox'} />}
        onPress={() => onSelect('sandbox')}
        accessibilityLabel="Run in a sandbox"
      />
      {runners.map((runner) => (
        <IndexRow
          key={runner.id}
          title={runner.name}
          monoTitle
          description={runner.platform}
          monoDescription
          trailing={
            <View style={styles.row}>
              <StatusDot label={runner.online ? 'online' : 'offline'} tone={runner.online ? 'success' : 'ink3'} />
              <Selected on={value === runner.id} />
            </View>
          }
          onPress={() => onSelect(runner.id)}
          accessibilityLabel={`Run on ${runner.name}`}
        />
      ))}
    </Index>
  );
}

export function PursuitSettingsScreen() {
  const toast = useToast();
  const { me, models, runners } = useAppData();
  const [settings, setSettings] = useState<PursuitSettings | null>(null);
  const [paused, setPaused] = useState(false);
  const [defaultChain, setDefaultChain] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    fetchUserSettings(api).then(
      (loaded) => {
        setSettings(loaded.pursuits);
        setPaused(loaded.pursuitsPaused);
      },
      (cause: unknown) => setError(errorText(cause)),
    );
    fetchModelChain(api).then(setDefaultChain, () => undefined);
  }, []);

  async function save(patch: PursuitSettingsInput, message: string, onError = setError): Promise<void> {
    if (settings === null) {
      return;
    }
    const previous = settings;
    const request = latest.current + 1;
    latest.current = request;
    setSettings({ ...settings, ...patch });
    onError(null);
    try {
      const saved = await saveUserSettings(api, { pursuits: patch });
      if (latest.current === request) {
        setSettings(saved.pursuits);
        toast(message);
      }
    } catch (cause) {
      if (latest.current === request) {
        setSettings(previous);
        onError(errorText(cause));
      }
    }
  }

  const ownRunners = runners.filter((runner) => runner.kind === 'personal' && runner.ownerId === me?.id);
  const runnerLabel = (id: string) =>
    id === 'sandbox' ? 'sandbox' : (ownRunners.find((runner) => runner.id === id)?.name ?? 'runner');
  const modelMode: ModelMode = settings?.pursuitModel === null ? 'default' : 'custom';

  function changeModelMode(mode: ModelMode): void {
    if (mode === modelMode || settings === null) {
      return;
    }
    if (mode === 'default') {
      void save({ pursuitModel: null }, 'saved · pursuits use your default chain', setChainError);
    } else if (defaultChain.length > 0) {
      void save({ pursuitModel: defaultChain }, 'saved · pursuit chain', setChainError);
    } else {
      setChainError('Set up your default chain in Settings first · no_models');
    }
  }

  return (
    <SettingsPage
      title="Pursuits"
      lede="Hector starts Pursuits on its own from your interests, works on them in the background and posts each result to your inbox."
      backLabel="settings"
    >
      {settings === null ? (
        error === null ? (
          <Ellipsis variant="meta" />
        ) : (
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        )
      ) : (
        <>
          <Section ordinal="01" label="Pursuits">
            {paused ? (
              <Text variant="meta" tone="ink2">
                {PURSUITS_PAUSED_NOTICE}
              </Text>
            ) : null}
            <Index>
              <IndexRow
                title="Start Pursuits"
                description="Let Hector look into things without being asked"
                trailing={
                  <Switch
                    value={settings.enabled}
                    onValueChange={(enabled) => void save({ enabled }, `saved · pursuits ${enabled ? 'on' : 'off'}`)}
                    accessibilityLabel="Start Pursuits"
                  />
                }
              />
            </Index>
            <Text variant="meta" tone="ink2">
              Turning this off starts no new ones. Pursuits already running finish; stop them from the Pursuits screen.
            </Text>
            {error !== null ? (
              <Text variant="meta" tone="danger" accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
          </Section>

          <Section ordinal="02" label="Where they run">
            <RunnerChoices
              value={settings.pursuitRunner}
              runners={ownRunners}
              onSelect={(pursuitRunner) => {
                if (pursuitRunner !== settings.pursuitRunner) {
                  void save({ pursuitRunner }, `saved · runs on ${runnerLabel(pursuitRunner)}`);
                }
              }}
            />
            <Text variant="meta" tone="ink2">
              {ownRunners.length === 0
                ? 'Pair one of your devices in Settings › Runners to run Pursuits there instead.'
                : 'On your own device, Hector asks before risky actions as it does in chat.'}
            </Text>
          </Section>

          <Section ordinal="03" label="Model">
            <Segmented
              options={[
                { value: 'default', label: 'Default chain' },
                { value: 'custom', label: 'Pursuit chain' },
              ]}
              value={modelMode}
              onChange={changeModelMode}
              style={styles.segmented}
            />
            {settings.pursuitModel === null ? (
              <Text variant="body" tone="ink2">
                Pursuits use the same chain as your chats. Set a separate one to keep long runs off paid models.
              </Text>
            ) : (
              <ChainEditor
                chain={settings.pursuitModel}
                models={models}
                error={chainError}
                onSave={(pursuitModel, message) => void save({ pursuitModel }, message, setChainError)}
              />
            )}
            {chainError !== null && settings.pursuitModel === null ? (
              <Text variant="meta" tone="danger">
                {chainError}
              </Text>
            ) : null}
            <Text variant="meta" tone="ink3">
              tip · put a local model first: Pursuits run unattended and can take dozens of steps
            </Text>
          </Section>

          <Section ordinal="04" label="Daily cap">
            <Index>
              <IndexRow
                title="Pursuits per day"
                description="The most Hector starts in one day"
                trailing={
                  <Stepper
                    label="pursuits per day"
                    value={perDayText(settings.perDay)}
                    canDecrease={settings.perDay > PER_DAY_MIN}
                    canIncrease={settings.perDay < PER_DAY_MAX}
                    onStep={(direction) => {
                      const perDay = settings.perDay + direction;
                      void save({ perDay }, `saved · ${perDayText(perDay)}`);
                    }}
                  />
                }
              />
            </Index>
          </Section>
        </>
      )}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  check: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' },
  segmented: { alignSelf: 'flex-start' },
});
