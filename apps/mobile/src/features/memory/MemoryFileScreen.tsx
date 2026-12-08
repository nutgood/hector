import { ApiError } from '@hector/client/api';
import { errorText, timeAgo } from '@hector/client/format';
import { deleteMemoryFile, getMemoryFile, isConflict, isStandardFile, putMemoryFile } from '@hector/client/memory-api';
import { templateFor } from '@hector/client/memory-format';
import type { MemoryFile, MemoryScope } from '@hector/protocol';
import { useHeaderHeight } from '@react-navigation/elements';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useLayoutEffect, useState } from 'react';
import { ActionSheetIOS, ActivityIndicator, Alert, StyleSheet, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { HeaderButton } from '../../components/ui/HeaderButton';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { fonts, typography, useTheme } from '../../lib/theme';
import { useResource } from '../../lib/use-resource';
import type { RootParamList } from '../../navigation';
import { Markdown } from '../threads/Markdown';

function blankFile(scope: MemoryScope, path: string): MemoryFile {
  return {
    scope,
    path,
    version: 0,
    updatedAt: new Date(0).toISOString(),
    updatedVia: 'user',
    content: templateFor(path),
  };
}

async function loadFile(scope: MemoryScope, path: string): Promise<MemoryFile> {
  try {
    return await getMemoryFile(api, scope, path);
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 404) return blankFile(scope, path);
    throw cause;
  }
}

type Props = NativeStackScreenProps<RootParamList, 'MemoryFile'>;

export function MemoryFileScreen({ navigation, route }: Props) {
  const { scope, path, edit } = route.params;
  const { c } = useTheme();
  const headerHeight = useHeaderHeight();
  const file = useResource(() => loadFile(scope, path), `${scope}/${path}`);
  const [draft, setDraft] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [opened, setOpened] = useState(false);
  const current = file.data;
  const editing = draft !== null;

  if (current !== null && !opened) {
    setOpened(true);
    if (edit === true || current.version === 0) setDraft(current.content);
  }

  async function save(): Promise<void> {
    if (current === null || draft === null) return;
    setSaving(true);
    try {
      const saved = await putMemoryFile(api, scope, path, draft, current.version);
      file.setData(saved);
      setDraft(null);
      setConflict(false);
      toast.success('Saved', `${scope}/${path} · v${saved.version}`);
    } catch (cause) {
      if (isConflict(cause)) setConflict(true);
      else toast.error('Could not save the file', errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  async function loadLatest(): Promise<void> {
    try {
      file.setData(await loadFile(scope, path));
      setConflict(false);
    } catch (cause) {
      toast.error('Could not load the latest version', errorText(cause));
    }
  }

  function confirmDelete(): void {
    Alert.alert(`Delete ${path}?`, 'Hector forgets what it holds. Its history goes too.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete file',
        style: 'destructive',
        onPress: () => {
          deleteMemoryFile(api, scope, path).then(
            () => {
              toast.success('Deleted', `${scope}/${path}`);
              navigation.goBack();
            },
            (cause: unknown) => toast.error('Could not delete the file', errorText(cause)),
          );
        },
      },
    ]);
  }

  function showMore(): void {
    if (current === null) return;
    const deletable = !isStandardFile(scope, path) && current.version > 0;
    const options = ['History', ...(deletable ? ['Delete file'] : []), 'Cancel'];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: `${scope}/${path}`,
        options,
        destructiveButtonIndex: deletable ? 1 : undefined,
        cancelButtonIndex: options.length - 1,
      },
      (index) => {
        if (index === 0) navigation.navigate('MemoryHistory', { scope, path, version: current.version });
        else if (deletable && index === 1) confirmDelete();
      },
    );
  }

  useLayoutEffect(() => {
    navigation.setOptions({
      title: path,
      headerRight:
        current === null
          ? undefined
          : editing
            ? () => (
                <View style={styles.headerActions}>
                  <Button
                    label="Cancel"
                    tone="text"
                    size="compact"
                    disabled={saving}
                    onPress={() => {
                      setDraft(null);
                      setConflict(false);
                      if (current.version === 0) navigation.goBack();
                    }}
                  />
                  <Button
                    label="Save"
                    tone="primary"
                    size="compact"
                    loading={saving}
                    disabled={conflict}
                    onPress={() => void save()}
                  />
                </View>
              )
            : () => (
                <View style={styles.headerActions}>
                  {current.version > 0 ? (
                    <HeaderButton icon="ellipsis" accessibilityLabel="More" onPress={showMore} />
                  ) : null}
                  <HeaderButton icon="pencil" accessibilityLabel="Edit" onPress={() => setDraft(current.content)} />
                </View>
              ),
    });
  });

  if (current === null) {
    return (
      <ScreenScroll>
        {file.error === null ? <ActivityIndicator style={styles.loading} /> : <Notice message={file.error} />}
      </ScreenScroll>
    );
  }

  if (editing) {
    return (
      <KeyboardAvoidingView behavior="padding" style={[styles.flex, { backgroundColor: c.screen }]}>
        {conflict ? (
          <View style={[styles.conflict, { paddingTop: headerHeight + 8 }]}>
            <Notice
              tone="warning"
              message="Someone, maybe Hector, changed this file while you were editing. Your text stays in the editor."
            />
            <Button label="Use latest as base" size="compact" onPress={() => void loadLatest()} />
          </View>
        ) : null}
        <TextInput
          value={draft}
          onChangeText={setDraft}
          multiline
          autoFocus
          scrollEnabled
          autoCapitalize="sentences"
          accessibilityLabel={`Edit ${scope}/${path}`}
          placeholderTextColor={c.placeholder}
          selectionColor={c.primary}
          style={[styles.editor, { color: c.foreground, paddingTop: headerHeight + 12 }]}
        />
      </KeyboardAvoidingView>
    );
  }

  return (
    <ScreenScroll onRefresh={file.refresh} refreshing={file.refreshing}>
      <AppText textRole="label" tone="foregroundMuted">
        {current.version === 0
          ? `${scope === 'personal' ? 'Personal' : 'Household'} · not started`
          : `${scope === 'personal' ? 'Personal' : 'Household'} · v${current.version} · ${
              current.updatedVia === 'agent' ? 'Hector' : 'you'
            } · ${timeAgo(current.updatedAt, new Date())}`}
      </AppText>
      {current.content.trim().length === 0 ? (
        <AppText tone="foregroundMuted">This file is empty.</AppText>
      ) : (
        <Markdown value={current.content} />
      )}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loading: { marginTop: 48 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  conflict: { paddingHorizontal: 20, paddingTop: 12, gap: 10 },
  editor: {
    flex: 1,
    ...typography.footnote,
    fontFamily: fonts.mono,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 24,
    textAlignVertical: 'top',
  },
});
