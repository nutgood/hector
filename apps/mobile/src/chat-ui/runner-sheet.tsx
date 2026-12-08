import { errorText } from '@hector/client/format';
import { sortRunners } from '@hector/client/runner-format';
import type { Runner } from '@hector/protocol';
import { Check } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Index, IndexRow, Sheet, StatusDot, Text, TextField, useIsWide, useTheme } from '../ui';

export interface RunnerBinding {
  runnerId: string | null;
  cwd: string | null;
}

export interface RunnerSheetProps {
  visible: boolean;
  onDismiss: () => void;
  runners: Runner[];
  binding: RunnerBinding;
  onSave: (binding: RunnerBinding) => Promise<void>;
}

function Trailing({ runner, selected }: { runner: Runner; selected: boolean }) {
  const { c, space } = useTheme();
  return (
    <View style={[styles.row, { gap: space.md }]}>
      <StatusDot label={runner.online ? 'online' : 'offline'} tone={runner.online ? 'success' : 'ink3'} />
      <View style={styles.check}>
        {selected ? <Check size={16} color={c.accent} strokeWidth={2} accessibilityLabel="Selected" /> : null}
      </View>
    </View>
  );
}

export function cwdProblem(cwd: string): string | null {
  const value = cwd.trim();
  if (value.length === 0 || value.startsWith('/')) {
    return null;
  }
  return 'Use an absolute path, starting with /.';
}

export function RunnerSheet({ visible, onDismiss, runners, binding, onSave }: RunnerSheetProps) {
  const { c, space } = useTheme();
  const wide = useIsWide();
  const [runnerId, setRunnerId] = useState<string | null>(binding.runnerId);
  const [cwd, setCwd] = useState(binding.cwd ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setRunnerId(binding.runnerId);
      setCwd(binding.cwd ?? '');
      setError(null);
    }
  }, [visible, binding.runnerId, binding.cwd]);

  const selected = runners.find((runner) => runner.id === runnerId) ?? null;
  const inset = space.xl;

  async function save(): Promise<void> {
    const problem = runnerId === null ? null : cwdProblem(cwd);
    if (problem !== null) {
      setError(problem);
      return;
    }
    const value = cwd.trim();
    setBusy(true);
    setError(null);
    try {
      await onSave({ runnerId, cwd: runnerId === null || value.length === 0 ? null : value });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      onDismiss={onDismiss}
      title="Runner"
      flush
      footer={
        <>
          {wide ? <View style={styles.flex} /> : null}
          <Button
            label="Save"
            loading={busy}
            fill={!wide}
            style={wide ? styles.save : styles.flex}
            onPress={() => void save()}
          />
        </>
      }
    >
      <View style={{ paddingTop: space.lg }}>
        <Text variant="body" tone="ink2" style={{ paddingHorizontal: inset, paddingBottom: space.lg }}>
          Tools in this chat run on the device you pick. Without one, Hector only chats.
        </Text>
        <Index inset={inset}>
          <IndexRow
            title="no runner"
            monoTitle
            description="Chat only, no shell or files"
            selected={runnerId === null}
            trailing={
              <View style={styles.check}>
                {runnerId === null ? (
                  <Check size={16} color={c.accent} strokeWidth={2} accessibilityLabel="Selected" />
                ) : null}
              </View>
            }
            onPress={() => setRunnerId(null)}
          />
          {sortRunners(runners).map((runner) => (
            <IndexRow
              key={runner.id}
              title={runner.name}
              monoTitle
              description={`${runner.platform} · ${runner.kind}`}
              monoDescription
              selected={runnerId === runner.id}
              trailing={<Trailing runner={runner} selected={runnerId === runner.id} />}
              onPress={() => setRunnerId(runner.id)}
              accessibilityLabel={`${runner.name}, ${runner.online ? 'online' : 'offline'}`}
            />
          ))}
        </Index>
        {runners.length === 0 ? (
          <Text variant="meta" tone="ink3" style={{ paddingHorizontal: inset, paddingTop: space.md }}>
            No runners yet. Pair one in Settings › Runners.
          </Text>
        ) : null}
      </View>
      <View style={{ padding: inset, gap: space.sm }}>
        <TextField
          label="Working directory"
          placeholder={selected?.allowedDirs[0] ?? '/home/you/project'}
          hint={
            selected === null
              ? 'Pick a runner to set where commands run.'
              : `Relative paths resolve here. Allowed: ${selected.allowedDirs.join(', ') || 'none reported'}`
          }
          mono
          autoCapitalize="none"
          autoCorrect={false}
          editable={runnerId !== null}
          value={runnerId === null ? '' : cwd}
          onChangeText={(text) => {
            setCwd(text);
            setError(null);
          }}
          error={error}
          onSubmitEditing={() => void save()}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  check: { width: 16, alignItems: 'center' },
  flex: { flex: 1 },
  save: { minWidth: 160 },
});
