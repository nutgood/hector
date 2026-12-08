import { errorText } from '@hector/client/format';
import { sortRunners } from '@hector/client/runner-format';
import { setThreadRunner } from '@hector/client/runners-api';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Haptics from 'expo-haptics';
import { useLayoutEffect, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppText, AppTextInput } from '../../components/ui/AppText';
import { HeaderButton } from '../../components/ui/HeaderButton';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { useTheme } from '../../lib/theme';
import type { RootParamList } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { cachedThread } from '../../state/thread-cache';
import {
  cwdProblem,
  publishThread,
  threadBinding,
  updateDraft,
  useDraftSettings,
  useThreadOverride,
} from '../../state/thread-settings';

type Props = NativeStackScreenProps<RootParamList, 'RunnerPicker'>;

export function RunnerPickerScreen({ navigation, route }: Props) {
  const { c } = useTheme();
  const threadId = route.params?.threadId ?? null;
  const { runners } = useAppData();
  const draft = useDraftSettings();
  const override = useThreadOverride(threadId);
  const thread = override ?? (threadId === null ? null : (cachedThread(threadId)?.thread ?? null));
  const current = threadId === null ? draft.binding : threadBinding(thread);
  const [runnerId, setRunnerId] = useState<string | null>(current.runnerId);
  const [cwd, setCwd] = useState(current.cwd ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = runners.find((runner) => runner.id === runnerId) ?? null;

  async function save(): Promise<void> {
    const problem = runnerId === null ? null : cwdProblem(cwd);
    if (problem !== null) {
      setError(problem);
      return;
    }
    const value = cwd.trim();
    const binding = { runnerId, cwd: runnerId === null || value.length === 0 ? null : value };
    setBusy(true);
    setError(null);
    try {
      if (threadId === null) {
        updateDraft({ binding });
      } else {
        publishThread(await setThreadRunner(api, threadId, binding));
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      navigation.goBack();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () =>
        busy ? null : (
          <HeaderButton
            icon="checkmark"
            accessibilityLabel="Save runner"
            tint={c.primaryText}
            onPress={() => void save()}
          />
        ),
    });
  });

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <AppText textRole="footnote" tone="foregroundMuted" style={styles.intro}>
          Tools in this chat run on the device you pick. Without one, Hector only chats.
        </AppText>
        <ListSection footer={runners.length === 0 ? 'No runners yet. Pair one from Hector on the web.' : undefined}>
          <ListRow
            label="No runner"
            description="Chat only, no shell or files"
            icon="bubble.left"
            selected={runnerId === null}
            onPress={() => setRunnerId(null)}
          />
          {sortRunners(runners).map((runner) => (
            <ListRow
              key={runner.id}
              label={runner.name}
              description={`${runner.platform} · ${runner.kind} · ${runner.online ? 'online' : 'offline'}`}
              icon={runner.online ? 'desktopcomputer' : 'desktopcomputer.trianglebadge.exclamationmark'}
              selected={runnerId === runner.id}
              onPress={() => setRunnerId(runner.id)}
            />
          ))}
        </ListSection>
        <View style={styles.field}>
          <AppText textRole="footnote" weight="medium">
            Working directory
          </AppText>
          <AppTextInput
            mono
            placeholder={selected?.allowedDirs[0] ?? '/home/you/project'}
            autoCapitalize="none"
            autoCorrect={false}
            editable={runnerId !== null}
            value={runnerId === null ? '' : cwd}
            onChangeText={(text) => {
              setCwd(text);
              setError(null);
            }}
            onSubmitEditing={() => void save()}
            accessibilityLabel="Working directory"
          />
          <AppText textRole="footnote" tone="foregroundMuted">
            {selected === null
              ? 'Pick a runner to set where commands run.'
              : `Relative paths resolve here. Allowed: ${selected.allowedDirs.join(', ') || 'none reported'}`}
          </AppText>
        </View>
        {error !== null ? <Notice message={error} /> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, gap: 20 },
  intro: { paddingHorizontal: 8 },
  field: { gap: 8 },
});
