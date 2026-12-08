import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import { errorText, modelLabel } from '@hector/client/format';
import { fetchModelChain, saveModelChain } from '@hector/client/settings-api';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet } from 'react-native';
import { api } from '../../app-context';
import { EmptyState } from '../../components/ui/EmptyState';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { useSheetHeader } from '../../components/ui/SheetHeader';
import { toast } from '../../components/ui/Toast';
import type { RootParamList } from '../../navigation';
import { useAppData } from '../../state/app-data';

type Props = NativeStackScreenProps<RootParamList, 'AddModel'>;

async function currentChain(target: 'default' | 'pursuits'): Promise<string[]> {
  if (target === 'default') return fetchModelChain(api);
  return (await fetchUserSettings(api)).pursuits.pursuitModel ?? [];
}

async function saveChain(target: 'default' | 'pursuits', chain: string[]): Promise<void> {
  if (target === 'default') {
    await saveModelChain(api, chain);
  } else {
    await saveUserSettings(api, { pursuits: { pursuitModel: chain } });
  }
}

export function AddModelScreen({ navigation, route }: Props) {
  const { target } = route.params;
  const { models } = useAppData();
  const [chain, setChain] = useState<string[] | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  useSheetHeader(navigation, { dismissLabel: 'Close', onDismiss: () => navigation.goBack() });

  useEffect(() => {
    currentChain(target).then(setChain, (cause: unknown) => toast.error('Could not load the chain', errorText(cause)));
  }, [target]);

  async function add(id: string): Promise<void> {
    if (chain === null) return;
    setAdding(id);
    try {
      await saveChain(target, [...chain, id]);
      toast.success(`Added ${modelLabel(id, models).model}`);
      navigation.goBack();
    } catch (cause) {
      toast.error('Could not add the model', errorText(cause));
      setAdding(null);
    }
  }

  const available = models.filter((model) => chain !== null && !chain.includes(model.id));
  return (
    <ScrollView contentContainerStyle={styles.content}>
      {chain === null ? <ActivityIndicator /> : null}
      {chain !== null && available.length === 0 ? (
        <EmptyState
          icon="checkmark.circle"
          title="Nothing to add"
          detail="Every available model is already in the chain."
        />
      ) : null}
      {available.length > 0 ? (
        <ListSection>
          {available.map((model) => (
            <ListRow
              key={model.id}
              label={model.modelId}
              mono
              description={model.providerName}
              chevron={false}
              disabled={adding !== null}
              accessory={adding === model.id ? <ActivityIndicator /> : undefined}
              onPress={() => void add(model.id)}
            />
          ))}
        </ListSection>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 16 },
});
