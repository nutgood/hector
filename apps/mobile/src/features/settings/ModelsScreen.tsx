import { errorText } from '@hector/client/format';
import { fetchModelChain, saveModelChain } from '@hector/client/settings-api';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useLayoutEffect } from 'react';
import { ActivityIndicator } from 'react-native';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { HeaderButton } from '../../components/ui/HeaderButton';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { useResource } from '../../lib/use-resource';
import type { RootParamList } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { CHAIN_MAX, modelChainRows } from './ModelChain';

type Props = NativeStackScreenProps<RootParamList, 'Models'>;

export function ModelsScreen({ navigation }: Props) {
  const { models, reloadModels } = useAppData();
  const chain = useResource(() => fetchModelChain(api));
  const list = chain.data ?? [];
  const canAdd = chain.data !== null && list.length < CHAIN_MAX && models.some((model) => !list.includes(model.id));

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: canAdd
        ? () => (
            <HeaderButton
              icon="plus"
              accessibilityLabel="Add a model"
              onPress={() => navigation.navigate('AddModel', { target: 'default' })}
            />
          )
        : undefined,
    });
  }, [navigation, canAdd]);

  async function save(next: string[], message: string): Promise<void> {
    const previous = chain.data;
    chain.setData(next);
    try {
      chain.setData(await saveModelChain(api, next));
      toast.success(message);
    } catch (cause) {
      if (previous !== null) chain.setData(previous);
      toast.error('Could not save the chain', errorText(cause));
    }
  }

  return (
    <ScreenScroll
      onRefresh={() => {
        chain.refresh();
        reloadModels().catch(() => undefined);
      }}
      refreshing={chain.refreshing}
    >
      <AppText tone="foregroundMuted">
        Hector tries these models in order and falls back to the next one when a provider fails. Tap a model to move or
        remove it.
      </AppText>
      {chain.error !== null ? <Notice message={chain.error} /> : null}
      {chain.data === null && chain.error === null ? <ActivityIndicator /> : null}
      {chain.data !== null ? (
        <ListSection
          title="Default chain"
          footer={
            list.length >= CHAIN_MAX
              ? `The chain is full: ${CHAIN_MAX} models at most.`
              : 'New chats use this chain unless you pick a model in the composer.'
          }
        >
          {list.length === 0 ? (
            <ListRow label="No models yet" description="Add one with +. Your admin sets up providers on the web." />
          ) : (
            modelChainRows(list, models, (next, message) => void save(next, message))
          )}
        </ListSection>
      ) : null}
      <ListSection title="Available" footer="Providers and their keys are managed by your admin on the web.">
        <ListRow icon="square.stack.3d.up" label="Models" detail={String(models.length)} />
      </ListSection>
    </ScreenScroll>
  );
}
