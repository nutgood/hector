import type { Thread } from '@hector/protocol';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Button, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { describeError } from '../../../src/api';
import { api } from '../../../src/app-context';
import { createThread, deleteThread, listThreads, renameThread } from '../../../src/chat-api';
import { screen } from '../../../src/styles';

export default function ThreadsScreen() {
  const router = useRouter();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async (): Promise<void> => {
    try {
      setThreads(await listThreads(api));
    } catch (cause) {
      setError(describeError(cause));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  async function newThread(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const thread = await createThread(api);
      router.push(`/threads/${thread.id}`);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveRename(): Promise<void> {
    if (renaming === null) {
      return;
    }
    const title = renaming.title.trim();
    if (title.length === 0) {
      setRenaming(null);
      return;
    }
    try {
      await renameThread(api, renaming.id, title);
      setRenaming(null);
      setSelectedId(null);
      await reload();
    } catch (cause) {
      setError(describeError(cause));
    }
  }

  async function remove(id: string): Promise<void> {
    try {
      await deleteThread(api, id);
      setConfirmId(null);
      setSelectedId(null);
      await reload();
    } catch (cause) {
      setError(describeError(cause));
    }
  }

  async function signOut(): Promise<void> {
    await api.logout().catch(() => undefined);
    router.replace('/sign-in');
  }

  function select(id: string): void {
    setConfirmId(null);
    setRenaming(null);
    setSelectedId((current) => (current === id ? null : id));
  }

  return (
    <View style={styles.container}>
      <Text style={screen.title}>Chats</Text>
      {error !== null ? <Text style={screen.error}>{error}</Text> : null}
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Button title="New chat" onPress={() => void newThread()} disabled={busy} />
        </View>
        <Button title="Settings" onPress={() => router.push('/settings')} />
        <Button title="Sign out" onPress={() => void signOut()} />
      </View>
      {threads.length === 0 ? <Text style={screen.muted}>No chats yet.</Text> : null}
      <FlatList
        data={threads}
        keyExtractor={(thread) => thread.id}
        renderItem={({ item: thread }) => (
          <View style={styles.item}>
            {renaming?.id === thread.id ? (
              <View style={styles.row}>
                <TextInput
                  style={[screen.input, { flex: 1 }]}
                  value={renaming.title}
                  onChangeText={(title) => setRenaming({ id: thread.id, title })}
                  autoCapitalize="sentences"
                />
                <Button title="Save" onPress={() => void saveRename()} />
                <Button title="Cancel" onPress={() => setRenaming(null)} />
              </View>
            ) : (
              <Pressable
                onPress={() => router.push(`/threads/${thread.id}`)}
                onLongPress={() => select(thread.id)}
                style={styles.row}
              >
                <Text style={[screen.body, { flex: 1 }]}>{thread.title}</Text>
                <Button title="Actions" onPress={() => select(thread.id)} />
              </Pressable>
            )}
            {selectedId === thread.id && renaming?.id !== thread.id ? (
              <View style={styles.row}>
                <Button title="Rename" onPress={() => setRenaming({ id: thread.id, title: thread.title })} />
                {confirmId === thread.id ? (
                  <Button title="Confirm delete" color="#b3261e" onPress={() => void remove(thread.id)} />
                ) : (
                  <Button title="Delete" color="#b3261e" onPress={() => setConfirmId(thread.id)} />
                )}
              </View>
            ) : null}
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: 12, padding: 24 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  item: { gap: 8, paddingVertical: 6 },
});
