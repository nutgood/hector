import { errorText } from '@hector/client/format';
import { runnerPickerEntries, SANDBOX_PICKER_ID, SANDBOX_SUBTITLE } from '@hector/client/runner-format';
import { setThreadRunner } from '@hector/client/runners-api';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppText, AppTextInput } from '../../components/ui/AppText';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { useSheetHeader } from '../../components/ui/SheetHeader';
import type { RootParamList } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { cachedThread } from '../../state/thread-cache';
import {
  cwdProblem,
  publishThread,
  type RunnerBinding,
  threadBinding,
  updateDraft,
  useDraftSettings,
  useThreadOverride,
} from '../../state/thread-settings';

type Props = NativeStackScreenProps<RootParamList, 'RunnerPicker'>;

export function RunnerPickerScreen({ navigation, route }: Props) {
  const threadId = route.params?.threadId ?? null;
  const { runners, sandboxEnabled, reloadRunners } = useAppData();
  const draft = useDraftSettings();
  const override = useThreadOverride(threadId);
  const thread = override ?? (threadId === null ? null : (cachedThread(threadId)?.thread ?? null));
  const current = threadId === null ? draft.binding : threadBinding(thread);
  const [selection, setSelection] = useState<string | null>(current.runnerId);
  const [cwd, setCwd] = useState(current.cwd ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entries = runnerPickerEntries({ runners, boundRunnerId: current.runnerId, selection, sandboxEnabled });
  const sandboxChosen = entries.some((entry) => entry.selected && entry.sandbox);
  const chosenRunner = entries.find((entry) => entry.selected && !entry.sandbox);
  const selected = chosenRunner !== undefined ? chosenRunner.runner : null;

  async function save(): Promise<void> {
    let binding: RunnerBinding;
    if (sandboxChosen) {
      binding = { runnerId: SANDBOX_PICKER_ID, cwd: null };
    } else {
      const problem = selection === null ? null : cwdProblem(cwd);
      if (problem !== null) {
        setError(problem);
        return;
      }
      const value = cwd.trim();
      binding = { runnerId: selection, cwd: selection === null || value.length === 0 ? null : value };
    }
    setBusy(true);
    setError(null);
    try {
      if (threadId === null) {
        updateDraft({ binding });
      } else {
        publishThread(await setThreadRunner(api, threadId, binding));
        if (binding.runnerId === SANDBOX_PICKER_ID) {
          void reloadRunners().catch(() => undefined);
        }
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      navigation.goBack();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  useSheetHeader(navigation, {
    dismissLabel: 'Cancel',
    onDismiss: () => navigation.goBack(),
    confirm: { label: 'Save runner', loading: busy, onPress: () => void save() },
  });

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <AppText textRole="footnote" tone="foregroundMuted" style={styles.intro}>
          Tools in this chat run on the device you pick. Without one, Hector only chats.
        </AppText>
        <ListSection
          footer={
            runners.length === 0 && !sandboxEnabled ? 'No runners yet. Pair one from Hector on the web.' : undefined
          }
        >
          <ListRow
            label="No runner"
            description="Chat only, no shell or files"
            icon="bubble.left"
            selected={selection === null}
            onPress={() => setSelection(null)}
          />
          {entries.map((entry) => (
            <ListRow
              key={entry.value}
              label={entry.label}
              description={
                entry.sandbox
                  ? entry.online === null
                    ? SANDBOX_SUBTITLE
                    : `${SANDBOX_SUBTITLE} · ${entry.online ? 'online' : 'offline'}`
                  : `${entry.runner.platform} · ${entry.runner.kind} · ${entry.online ? 'online' : 'offline'}`
              }
              icon={
                entry.sandbox
                  ? 'cloud'
                  : entry.online
                    ? 'desktopcomputer'
                    : 'desktopcomputer.trianglebadge.exclamationmark'
              }
              selected={entry.selected}
              onPress={() => setSelection(entry.value)}
            />
          ))}
        </ListSection>
        {sandboxChosen ? (
          <AppText textRole="footnote" tone="foregroundMuted">
            The sandbox runs its tools in its own workspace, no folder to pick.
          </AppText>
        ) : (
          <View style={styles.field}>
            <AppText textRole="footnote" weight="medium">
              Working directory
            </AppText>
            <AppTextInput
              mono
              placeholder={selected?.allowedDirs[0] ?? '/home/you/project'}
              autoCapitalize="none"
              autoCorrect={false}
              editable={selection !== null}
              value={selection === null ? '' : cwd}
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
        )}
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
