import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import { PURSUITS_PAUSED_NOTICE, perDayText } from '@hector/client/pursuit-format';
import { fetchModelChain } from '@hector/client/settings-api';
import type { PursuitSettingsInput } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ActivityIndicator } from 'react-native';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Stepper, ThemedSwitch } from '../../components/ui/Form';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { useResource } from '../../lib/use-resource';
import type { RootParamList } from '../../navigation';
import { useSession } from '../../session';
import { useAppData } from '../../state/app-data';
import { CHAIN_MAX, modelChainRows } from './ModelChain';

const SANDBOX = 'sandbox';

type Props = NativeStackScreenProps<RootParamList, 'PursuitSettings'>;

export function PursuitSettingsScreen({ navigation }: Props) {
  const { user } = useSession();
  const { runners, models } = useAppData();
  const settings = useResource(() => fetchUserSettings(api));
  const pursuits = settings.data?.pursuits ?? null;
  const ownRunners = runners.filter((runner) => runner.kind === 'personal' && runner.ownerId === user?.id);

  async function save(patch: PursuitSettingsInput, message?: string): Promise<void> {
    const previous = settings.data;
    if (previous === null) return;
    settings.setData({ ...previous, pursuits: { ...previous.pursuits, ...patch } });
    try {
      settings.setData(await saveUserSettings(api, { pursuits: patch }));
      if (message !== undefined) toast.success(message);
    } catch (cause) {
      settings.setData(previous);
      toast.error('Could not save Pursuits', errorText(cause));
    }
  }

  async function toggleOwnChain(on: boolean): Promise<void> {
    if (!on) {
      await save({ pursuitModel: null });
      return;
    }
    try {
      const chain = await fetchModelChain(api);
      if (chain.length === 0) {
        toast.error('No default chain', 'Set up your default model chain under Models first.');
        return;
      }
      await save({ pursuitModel: chain });
    } catch (cause) {
      toast.error('Could not load your default chain', errorText(cause));
    }
  }

  if (pursuits === null) {
    return (
      <ScreenScroll>
        {settings.error === null ? <ActivityIndicator /> : <Notice message={settings.error} />}
      </ScreenScroll>
    );
  }

  const chain = pursuits.pursuitModel;
  return (
    <ScreenScroll>
      <AppText tone="foregroundMuted">
        Hector starts Pursuits on its own from your interests, works on them in the background and posts each result to
        your inbox.
      </AppText>
      {settings.data?.pursuitsPaused === true ? (
        <Notice
          tone="warning"
          message={`Pursuits are ${PURSUITS_PAUSED_NOTICE}. Queued ones run when your admin resumes them.`}
        />
      ) : null}
      <ListSection footer="When off, Hector never starts one on its own. You can still ask it to look into something.">
        <ListRow
          icon="scope"
          label="Start Pursuits"
          accessory={
            <ThemedSwitch
              value={pursuits.enabled}
              onValueChange={(enabled) => void save({ enabled })}
              accessibilityLabel="Start Pursuits"
            />
          }
        />
        <ListRow
          icon="calendar"
          label="Pursuits per day"
          description="In your time zone"
          accessory={
            <Stepper
              label="Pursuits per day"
              value={perDayText(pursuits.perDay)}
              canDecrease={pursuits.perDay > 1}
              canIncrease={pursuits.perDay < 10}
              onStep={(direction) => void save({ perDay: pursuits.perDay + direction })}
            />
          }
        />
      </ListSection>
      <ListSection
        title="Where they run"
        footer="A sandbox is a throwaway machine. A runner of yours can reach your files and network."
      >
        <ListRow
          icon="shippingbox"
          label="A fresh sandbox"
          selected={pursuits.pursuitRunner === SANDBOX}
          onPress={() => void save({ pursuitRunner: SANDBOX })}
        />
        {ownRunners.map((runner) => (
          <ListRow
            key={runner.id}
            icon="desktopcomputer"
            label={runner.name}
            description={runner.online ? 'Online' : 'Offline'}
            selected={pursuits.pursuitRunner === runner.id}
            onPress={() => void save({ pursuitRunner: runner.id })}
          />
        ))}
      </ListSection>
      <ListSection
        title="Model"
        footer={
          chain === null ? 'Pursuits use your default model chain.' : 'A cheaper chain keeps long Pursuits affordable.'
        }
      >
        <ListRow
          icon="cpu"
          label="Use a separate chain"
          accessory={
            <ThemedSwitch
              value={chain !== null}
              onValueChange={(on) => void toggleOwnChain(on)}
              accessibilityLabel="Use a separate chain"
            />
          }
        />
        {chain === null
          ? null
          : modelChainRows(chain, models, (next, message) => void save({ pursuitModel: next }, message))}
        {chain !== null && chain.length < CHAIN_MAX ? (
          <ListRow
            icon="plus.circle"
            label="Add a model"
            tone="default"
            onPress={() => navigation.navigate('AddModel', { target: 'pursuits' })}
          />
        ) : null}
      </ListSection>
    </ScreenScroll>
  );
}
