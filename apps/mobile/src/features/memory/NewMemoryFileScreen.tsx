import { errorText } from '@hector/client/format';
import { isConflict, putMemoryFile } from '@hector/client/memory-api';
import { normalizePath, pathProblem, templateFor } from '@hector/client/memory-format';
import type { MemoryScope } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useLayoutEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { FormField } from '../../components/ui/Form';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import type { RootParamList } from '../../navigation';

type Props = NativeStackScreenProps<RootParamList, 'NewMemoryFile'>;

export function NewMemoryFileScreen({ navigation }: Props) {
  const [scope, setScope] = useState<MemoryScope>('personal');
  const [path, setPath] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const normalized = normalizePath(path);

  async function create(): Promise<void> {
    const found = pathProblem(normalized);
    setProblem(found);
    if (found !== null) return;
    setBusy(true);
    try {
      await putMemoryFile(api, scope, normalized, templateFor(normalized), 0);
      navigation.replace('MemoryFile', { scope, path: normalized, edit: true });
    } catch (cause) {
      setProblem(isConflict(cause) ? `${scope}/${normalized} already exists.` : errorText(cause));
      setBusy(false);
    }
  }

  useLayoutEffect(() => {
    navigation.setOptions({
      headerLeft: () => <Button label="Cancel" tone="text" size="compact" onPress={() => navigation.goBack()} />,
      headerRight: () => (
        <Button
          label="Create"
          tone="primary"
          size="compact"
          loading={busy}
          disabled={normalized.length === 0}
          onPress={() => void create()}
        />
      ),
    });
  });

  return (
    <ScreenScroll>
      <AppText tone="foregroundMuted">Hector reads these files when they matter to a conversation.</AppText>
      <View style={styles.group}>
        <SegmentedControl
          options={[
            { value: 'personal', label: 'Personal' },
            { value: 'household', label: 'Household' },
          ]}
          selected={scope}
          onSelect={setScope}
        />
        <FormField
          label="Path"
          value={path}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="projects/garden"
          returnKeyType="done"
          onSubmitEditing={() => void create()}
          onChangeText={(text) => {
            setPath(text);
            setProblem(null);
          }}
          error={problem}
          hint={
            normalized.length > 0 ? `${scope}/${normalized}` : 'Up to three lowercase segments, like projects/garden.md'
          }
          mono
        />
      </View>
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  group: { gap: 16 },
});
