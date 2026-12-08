import { setThreadModel } from '@hector/client/chat-api';
import { errorText } from '@hector/client/format';
import type { Model } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { api } from '../../app-context';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { useSheetHeader } from '../../components/ui/SheetHeader';
import type { RootParamList } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { cachedThread } from '../../state/thread-cache';
import { publishThread, updateDraft, useDraftSettings, useThreadOverride } from '../../state/thread-settings';

type Props = NativeStackScreenProps<RootParamList, 'ModelPicker'>;

export function groupByProvider(models: Model[]): { provider: string; models: Model[] }[] {
  const groups = new Map<string, Model[]>();
  for (const model of models) {
    groups.set(model.providerName, [...(groups.get(model.providerName) ?? []), model]);
  }
  return [...groups].map(([provider, entries]) => ({ provider, models: entries }));
}

export function ModelPickerScreen({ navigation, route }: Props) {
  const threadId = route.params?.threadId ?? null;
  const { models } = useAppData();
  const draft = useDraftSettings();
  const override = useThreadOverride(threadId);
  const thread = override ?? (threadId === null ? null : (cachedThread(threadId)?.thread ?? null));
  const selected = threadId === null ? draft.model : (thread?.model ?? null);
  const [error, setError] = useState<string | null>(null);
  useSheetHeader(navigation, { dismissLabel: 'Close', onDismiss: () => navigation.goBack() });

  async function pick(model: string | null): Promise<void> {
    void Haptics.selectionAsync();
    if (threadId === null) {
      updateDraft({ model });
      navigation.goBack();
      return;
    }
    try {
      publishThread(await setThreadModel(api, threadId, model));
      navigation.goBack();
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {error !== null ? <Notice message={error} /> : null}
      <ListSection footer="Your fallback order from settings. Hector moves to the next model when one fails.">
        <ListRow
          label="Default chain"
          icon="arrow.triangle.branch"
          selected={selected === null}
          onPress={() => void pick(null)}
        />
      </ListSection>
      {groupByProvider(models).map((group) => (
        <ListSection key={group.provider} title={group.provider}>
          {group.models.map((model) => (
            <ListRow
              key={model.id}
              label={model.modelId}
              icon="cpu"
              selected={selected === model.id}
              onPress={() => void pick(model.id)}
            />
          ))}
        </ListSection>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 22 },
});
