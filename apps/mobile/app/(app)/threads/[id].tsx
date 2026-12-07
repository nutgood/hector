import type { Message, Model, Thread } from '@hector/protocol';
import * as DocumentPicker from 'expo-document-picker';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScrollViewInstance } from 'react-native';
import { Button, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { describeError } from '../../../src/api';
import { api } from '../../../src/app-context';
import type { PickedFile } from '../../../src/chat-api';
import {
  cancelTurn,
  decodeBase64,
  getThread,
  sendMessage,
  setThreadModel,
  uploadAttachment,
} from '../../../src/chat-api';
import { fetchModels } from '../../../src/settings-api';
import { screen } from '../../../src/styles';

async function pickedFileOf(asset: DocumentPicker.DocumentPickerAsset): Promise<PickedFile> {
  const mediaType = asset.mimeType ?? 'application/octet-stream';
  if (asset.file !== undefined) {
    return { name: asset.name, mediaType, data: new Uint8Array(await asset.file.arrayBuffer()) };
  }
  if (asset.base64 !== undefined) {
    return { name: asset.name, mediaType, data: decodeBase64(asset.base64) };
  }
  return { name: asset.name, mediaType, uri: asset.uri };
}

function modelLabel(model: string, models: Model[]): string {
  const found = models.find((entry) => entry.id === model);
  return found === undefined ? model : `${found.providerName} · ${found.modelId}`;
}

function Badge({ status }: { status: string }) {
  return <Text style={styles.badge}>{status}</Text>;
}

function Bubble({ message, models }: { message: Message; models: Model[] }) {
  return (
    <View style={[styles.bubble, message.role === 'user' ? styles.userBubble : styles.assistantBubble]}>
      {message.content.length > 0 ? <Text style={screen.body}>{message.content}</Text> : null}
      {message.attachments.map((attachment) => (
        <Text key={attachment.id} style={screen.muted}>
          📎 {attachment.name}
        </Text>
      ))}
      {message.role === 'assistant' && message.model !== null ? (
        <Text style={styles.small}>{modelLabel(message.model, models)}</Text>
      ) : null}
      {message.status === 'error' || message.status === 'cancelled' ? <Badge status={message.status} /> : null}
    </View>
  );
}

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pickSeq = useRef(0);
  const listRef = useRef<ScrollViewInstance>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<(PickedFile & { id: string })[]>([]);
  const [streamText, setStreamText] = useState<string | null>(null);
  const [streamModel, setStreamModel] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    try {
      const detail = await getThread(api, id);
      setThread(detail.thread);
      setMessages(detail.messages);
    } catch (cause) {
      setError(describeError(cause));
    }
  }, [id]);

  useEffect(() => {
    void reload();
    fetchModels(api).then(setModels, () => {});
  }, [reload]);

  async function attach(): Promise<void> {
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (result.canceled) {
        return;
      }
      const asset = result.assets[0];
      if (asset !== undefined) {
        const picked = await pickedFileOf(asset);
        pickSeq.current += 1;
        const id = `${asset.uri}#${pickSeq.current}`;
        setPending((current) => [...current, { ...picked, id }]);
      }
    } catch (cause) {
      setError(describeError(cause));
    }
  }

  async function send(): Promise<void> {
    const content = draft.trim();
    if (streaming || (content.length === 0 && pending.length === 0)) {
      return;
    }
    setStreaming(true);
    setError(null);
    try {
      const attachmentIds: string[] = [];
      for (const file of pending) {
        const uploaded = await uploadAttachment(api, file);
        attachmentIds.push(uploaded.id);
      }
      setPending([]);
      setDraft('');
      setStreamText('');
      setStreamModel(null);
      setMessages((current) => [
        ...current,
        {
          id: 'pending-user',
          role: 'user',
          content,
          attachments: [],
          model: null,
          status: 'complete',
          error: null,
          usage: null,
          createdAt: new Date().toISOString(),
        },
      ]);
      await sendMessage(api, id, { content, attachmentIds }, (event) => {
        if (event.type === 'start') {
          setStreamModel(event.model);
        } else if (event.type === 'delta') {
          setStreamText((current) => (current ?? '') + event.text);
        } else if (event.type === 'error') {
          setError(event.message);
        }
      });
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setStreaming(false);
      setStreamText(null);
      void reload();
    }
  }

  function stop(): void {
    void cancelTurn(api, id).catch(() => undefined);
  }

  async function pickModel(model: string | null): Promise<void> {
    try {
      setThread(await setThreadModel(api, id, model));
      setPickerOpen(false);
      setError(null);
    } catch (cause) {
      setError(describeError(cause));
    }
  }

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Text style={[screen.muted, { flex: 1 }]}>
          Model: {thread === null ? '…' : thread.model === null ? 'Default chain' : modelLabel(thread.model, models)}
        </Text>
        <Button title={pickerOpen ? 'Close' : 'Change'} onPress={() => setPickerOpen((open) => !open)} />
      </View>
      {pickerOpen ? (
        <View style={styles.picker}>
          <Button title="Default chain" onPress={() => void pickModel(null)} />
          {models.map((model) => (
            <Button
              key={model.id}
              title={`${model.providerName} · ${model.modelId}`}
              onPress={() => void pickModel(model.id)}
            />
          ))}
        </View>
      ) : null}
      <ScrollView
        ref={listRef}
        style={styles.messages}
        contentContainerStyle={styles.messagesContent}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
      >
        {messages.map((message) => (
          <Bubble key={message.id} message={message} models={models} />
        ))}
        {streamText !== null ? (
          <View style={[styles.bubble, styles.assistantBubble]}>
            <Text style={screen.body}>{streamText}</Text>
            {streamModel !== null ? <Text style={styles.small}>{modelLabel(streamModel, models)}</Text> : null}
          </View>
        ) : null}
      </ScrollView>
      {error !== null ? <Text style={screen.error}>{error}</Text> : null}
      <View style={styles.composer}>
        {pending.length > 0 ? (
          <View style={styles.chips}>
            {pending.map((file) => (
              <Pressable
                key={file.id}
                onPress={() => setPending((current) => current.filter((entry) => entry.id !== file.id))}
              >
                <Text style={styles.chip}>📎 {file.name} ✕</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <TextInput
          style={[screen.input, styles.composerInput]}
          placeholder="Message"
          multiline
          value={draft}
          onChangeText={setDraft}
          editable={!streaming}
        />
        <View style={styles.row}>
          <Button title="Attach" onPress={() => void attach()} disabled={streaming} />
          {streaming ? (
            <Button title="Stop" color="#b3261e" onPress={stop} />
          ) : (
            <Button
              title="Send"
              onPress={() => void send()}
              disabled={draft.trim().length === 0 && pending.length === 0}
            />
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: 8, padding: 16 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  picker: { gap: 4 },
  messages: { flex: 1 },
  messagesContent: { gap: 8, paddingBottom: 8 },
  bubble: { borderRadius: 8, maxWidth: '85%', padding: 10 },
  userBubble: { alignSelf: 'flex-end', backgroundColor: '#dce8ff' },
  assistantBubble: { alignSelf: 'flex-start', backgroundColor: '#efefef' },
  small: { color: '#5b5b5b', fontSize: 12 },
  badge: {
    backgroundColor: '#b3261e',
    borderRadius: 4,
    color: '#ffffff',
    fontSize: 11,
    marginTop: 4,
    overflow: 'hidden',
    paddingHorizontal: 6,
    paddingVertical: 2,
    alignSelf: 'flex-start',
  },
  composer: { gap: 8 },
  composerInput: { minHeight: 44 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    backgroundColor: '#e4e4e4',
    borderRadius: 12,
    fontSize: 13,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
});
