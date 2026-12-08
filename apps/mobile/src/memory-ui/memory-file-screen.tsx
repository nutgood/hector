import { errorText, relativeAge } from '@hector/client/format';
import { deleteMemoryFile, getMemoryFile, isConflict, isStandardFile, putMemoryFile } from '@hector/client/memory-api';
import type { MemoryFile, MemoryScope } from '@hector/protocol';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { Markdown } from '../chat-ui/markdown';
import { SettingsPage } from '../settings-ui/settings-page';
import { Button, Ellipsis, Pressable, Rule, Sheet, Text, useTheme, useToast } from '../ui';
import { HistorySheet } from './history-sheet';
import { MemoryEditor } from './memory-editor';

export interface MemoryFileScreenProps {
  scope: MemoryScope;
  path: string;
  startEditing: boolean;
}

function Breadcrumb({ scope, onMemory }: { scope: MemoryScope; onMemory: () => void }) {
  const { c } = useTheme();
  return (
    <View style={styles.crumbs}>
      <Pressable onPress={onMemory} accessibilityLabel="All memory files" hoverStyle={{ backgroundColor: c.wash }}>
        <Text variant="meta" tone="ink3">
          memory
        </Text>
      </Pressable>
      <Text variant="meta" tone="ink3">
        {` / ${scope} /`}
      </Text>
    </View>
  );
}

export function MemoryFileScreen({ scope, path, startEditing }: MemoryFileScreenProps) {
  const { space } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [file, setFile] = useState<MemoryFile | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const label = `${scope}/${path}`;
  const editing = draft !== null;

  const load = useCallback(async (): Promise<MemoryFile | null> => {
    try {
      const loaded = await getMemoryFile(api, scope, path);
      setFile(loaded);
      setError(null);
      return loaded;
    } catch (cause) {
      setError(errorText(cause));
      return null;
    }
  }, [scope, path]);

  useEffect(() => {
    void load().then((loaded) => {
      if (loaded !== null && startEditing) {
        setDraft(loaded.content);
      }
    });
  }, [load, startEditing]);

  function toIndex(): void {
    router.navigate('/memory');
  }

  async function save(): Promise<void> {
    if (file === null || draft === null) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await putMemoryFile(api, scope, path, draft, file.version);
      setFile(saved);
      setDraft(null);
      setConflict(false);
      toast(`saved · ${label} · v${saved.version}`);
    } catch (cause) {
      if (isConflict(cause)) {
        setConflict(true);
      } else {
        setError(errorText(cause));
      }
    } finally {
      setSaving(false);
    }
  }

  async function reloadLatest(): Promise<void> {
    const latest = await load();
    if (latest !== null) {
      setDraft(latest.content);
      setConflict(false);
    }
  }

  async function remove(): Promise<void> {
    setDeleting(true);
    try {
      await deleteMemoryFile(api, scope, path);
      setConfirmDelete(false);
      toast(`deleted · ${label}`);
      router.replace('/memory');
    } catch (cause) {
      setConfirmDelete(false);
      setError(errorText(cause));
    } finally {
      setDeleting(false);
    }
  }

  const meta =
    file === null ? null : `v${file.version} · ${file.updatedVia} · ${relativeAge(file.updatedAt, new Date())}`;

  const actions = editing ? (
    <View style={[styles.actions, { gap: space.md }]}>
      <Button label="Save" loading={saving} onPress={() => void save()} />
      <Button
        label="Cancel"
        variant="ghost"
        onPress={() => {
          setDraft(null);
          setConflict(false);
        }}
      />
    </View>
  ) : (
    <View style={[styles.actions, { gap: space.md }]}>
      <Button label="Edit" disabled={file === null} onPress={() => setDraft(file?.content ?? '')} />
      <Button label="History" variant="secondary" disabled={file === null} onPress={() => setHistory(true)} />
      {isStandardFile(scope, path) ? null : (
        <Button label="Delete" variant="danger" disabled={file === null} onPress={() => setConfirmDelete(true)} />
      )}
    </View>
  );

  return (
    <SettingsPage
      title={path}
      eyebrow={<Breadcrumb scope={scope} onMemory={toIndex} />}
      backLabel="memory"
      onBack={() => (router.canGoBack() ? router.back() : toIndex())}
      action={
        <View style={{ gap: space.lg }}>
          {meta !== null ? (
            <Text variant="meta" tone="ink3">
              {meta}
            </Text>
          ) : null}
          {actions}
        </View>
      }
    >
      <View style={{ gap: space.lg, marginTop: -space.lg }}>
        {conflict ? (
          <View style={[styles.conflict, { gap: space.md }]}>
            <Text variant="meta" tone="danger" accessibilityRole="alert" style={styles.flex}>
              This file changed since you opened it · conflict
            </Text>
            <Button label="Reload latest" variant="secondary" size="sm" onPress={() => void reloadLatest()} />
          </View>
        ) : null}
        {error !== null ? (
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        {file === null ? (
          error === null ? (
            <Ellipsis variant="meta" />
          ) : null
        ) : editing ? (
          <MemoryEditor value={draft} onChangeText={setDraft} />
        ) : (
          <>
            <Rule />
            {file.content.trim().length === 0 ? (
              <Text variant="body" tone="ink2">
                This file is empty.
              </Text>
            ) : (
              <Markdown value={file.content} />
            )}
          </>
        )}
      </View>

      {file !== null ? (
        <HistorySheet
          visible={history}
          file={file}
          onDismiss={() => setHistory(false)}
          onRestored={(restored, from) => {
            setFile(restored);
            setHistory(false);
            toast(`restored · v${from} as v${restored.version}`);
          }}
        />
      ) : null}
      <Sheet
        visible={confirmDelete}
        onDismiss={() => setConfirmDelete(false)}
        title="Delete file"
        footer={
          <>
            <Button label="Cancel" variant="ghost" onPress={() => setConfirmDelete(false)} />
            <Button label="Delete file" variant="danger" loading={deleting} onPress={() => void remove()} />
          </>
        }
      >
        <Text variant="body" tone="ink2">
          {`${label} and its history will be removed for good. Hector will no longer recall it.`}
        </Text>
      </Sheet>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  crumbs: { flexDirection: 'row', alignItems: 'center' },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  conflict: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
});
