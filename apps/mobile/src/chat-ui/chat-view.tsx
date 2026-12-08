import type { AttachmentInfo, Message, MessagePart, Thread } from '@hector/protocol';
import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react-native';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  type TextInputInstance,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../app-context';
import type { PickedFile } from '../chat-api';
import {
  cancelTurn,
  createThread,
  decodeBase64,
  deleteThread,
  getThread,
  renameThread,
  sendMessage,
  setThreadModel,
  uploadAttachment,
} from '../chat-api';
import {
  Button,
  Ellipsis,
  IconButton,
  Menu,
  Pressable,
  Rule,
  ScreenHeader,
  Sheet,
  Text,
  TextField,
  useIsWide,
  useMenuAnchor,
  useTheme,
} from '../ui';
import { cachedThread, cacheThread, forgetThread, useAppData } from './app-data';
import { Composer } from './composer';
import { errorText, modelLabel } from './format';
import { MessageBlock, StreamingBlock } from './message-block';
import { ModelSheet } from './model-sheet';
import { NewChat } from './new-chat';
import { appendStreamEvent } from './tool-parts';

type Pending = PickedFile & { id: string; size?: number };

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

function optimisticUserMessage(content: string, attachments: AttachmentInfo[]): Message {
  return {
    id: 'pending-user',
    role: 'user',
    content,
    parts: [{ type: 'text', text: content }],
    attachments,
    model: null,
    status: 'complete',
    error: null,
    usage: null,
    createdAt: new Date().toISOString(),
  };
}

function ModelSelector({ label, onPress, compact }: { label: string; onPress: () => void; compact: boolean }) {
  const { c, space } = useTheme();
  const variant = compact ? 'meta' : 'mono';
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={`Model: ${label}`}
      hoverStyle={{ backgroundColor: c.wash }}
      style={[
        styles.selector,
        { paddingHorizontal: space.sm + 2, gap: space.xs + 2 },
        compact && { height: 28, maxWidth: '100%' },
      ]}
    >
      <Text variant={variant} numberOfLines={1} style={styles.selectorLabel}>
        {label}
      </Text>
      <Text variant={variant} tone="ink3">
        ▾
      </Text>
    </Pressable>
  );
}

function ModelRow({ children }: { children: ReactNode }) {
  const { space } = useTheme();
  return (
    <View>
      <View style={[styles.modelRow, { paddingHorizontal: space.lg - (space.sm + 2), paddingVertical: space.xs }]}>
        {children}
      </View>
      <Rule />
    </View>
  );
}

export interface ChatViewProps {
  threadId: string | null;
}

export function ChatView({ threadId: routeId }: ChatViewProps) {
  const { c, space, layout } = useTheme();
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { me, models, reloadThreads } = useAppData();
  const initial = routeId === null ? undefined : cachedThread(routeId);
  const [threadId, setThreadId] = useState<string | null>(routeId);
  const [thread, setThread] = useState<Thread | null>(initial?.thread ?? null);
  const [messages, setMessages] = useState<Message[]>(initial?.messages ?? []);
  const [loaded, setLoaded] = useState(routeId === null || initial !== undefined);
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<Pending[]>([]);
  const [streamParts, setStreamParts] = useState<MessagePart[] | null>(null);
  const [streamModel, setStreamModel] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modelSheet, setModelSheet] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renameValue, setRenameValue] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const pickSeq = useRef(0);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const menuAnchor = useMenuAnchor();

  const load = useCallback(async (id: string): Promise<void> => {
    try {
      const detail = await getThread(api, id);
      cacheThread(detail);
      setThread(detail.thread);
      setMessages(detail.messages);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (routeId !== null) {
      void load(routeId);
    }
  }, [routeId, load]);

  async function attach(): Promise<void> {
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      const asset = result.canceled ? undefined : result.assets[0];
      if (asset === undefined) {
        return;
      }
      const picked = await pickedFileOf(asset);
      pickSeq.current += 1;
      const id = `${asset.uri}#${pickSeq.current}`;
      setPending((current) => [...current, { ...picked, id, size: asset.size }]);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function send(): Promise<void> {
    const content = draft.trim();
    if (sending || streaming || (content.length === 0 && pending.length === 0)) {
      return;
    }
    const isNew = threadId === null;
    let id = threadId;
    setSending(true);
    setError(null);
    try {
      if (id === null) {
        const created = await createThread(api, draftModel === null ? {} : { model: draftModel });
        id = created.id;
        setThreadId(created.id);
        setThread(created);
      }
      const uploaded: AttachmentInfo[] = [];
      for (const file of pending) {
        uploaded.push(await uploadAttachment(api, file));
      }
      setPending([]);
      setDraft('');
      setMessages((current) => [...current, optimisticUserMessage(content, uploaded)]);
      setStreamParts([]);
      setStreamModel(null);
      setSending(false);
      setStreaming(true);
      const threadKey = id;
      await sendMessage(api, threadKey, { content, attachmentIds: uploaded.map((file) => file.id) }, (event) => {
        setStreamParts((current) => appendStreamEvent(current ?? [], event));
        if (event.type === 'start') {
          setStreamModel(event.model);
        } else if (event.type === 'error') {
          setError(event.message);
        }
      });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSending(false);
      setStreaming(false);
      if (id !== null) {
        await finishTurn(id, isNew);
      }
      void reloadThreads().catch(() => undefined);
    }
  }

  async function finishTurn(id: string, isNew: boolean): Promise<void> {
    try {
      const detail = await getThread(api, id);
      cacheThread(detail);
      if (isNew) {
        router.replace(`/threads/${id}`);
        return;
      }
      setThread(detail.thread);
      setMessages(detail.messages);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setStreamParts(null);
    }
  }

  function stop(): void {
    if (threadId !== null) {
      void cancelTurn(api, threadId).catch(() => undefined);
    }
  }

  async function pickModel(model: string | null): Promise<void> {
    setModelSheet(false);
    if (threadId === null) {
      setDraftModel(model);
      return;
    }
    try {
      setThread(await setThreadModel(api, threadId, model));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function saveRename(): Promise<void> {
    const title = renameValue?.trim() ?? '';
    if (threadId === null || title.length === 0) {
      setRenameValue(null);
      return;
    }
    try {
      setThread(await renameThread(api, threadId, title));
      setRenameValue(null);
      void reloadThreads().catch(() => undefined);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function remove(): Promise<void> {
    if (threadId === null) {
      return;
    }
    try {
      await deleteThread(api, threadId);
      forgetThread(threadId);
      setConfirmDelete(false);
      void reloadThreads().catch(() => undefined);
      router.replace('/threads');
    } catch (cause) {
      setConfirmDelete(false);
      setError(errorText(cause));
    }
  }

  function suggest(text: string): void {
    setDraft(text);
    inputRef.current?.focus();
  }

  const selectedModel = threadId === null ? draftModel : (thread?.model ?? null);
  const modelName = selectedModel === null ? 'Default chain' : modelLabel(selectedModel, models).model;
  const empty = loaded && messages.length === 0 && streamParts === null;
  const gutter = wide ? space.xl : space.lg;
  const column = { width: '100%' as const, maxWidth: layout.readingWidth + gutter * 2, paddingHorizontal: gutter };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.flex, { backgroundColor: c.bg, paddingTop: wide ? 0 : insets.top }]}
    >
      <ScreenHeader
        back={!wide}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/threads'))}
        left={
          <Text variant="bodyStrong" numberOfLines={1} style={[styles.flex, wide && { paddingLeft: space.sm }]}>
            {thread?.title ?? 'New chat'}
          </Text>
        }
        right={
          <View style={[styles.headerRight, { gap: space.xs }]}>
            {wide ? <ModelSelector label={modelName} onPress={() => setModelSheet(true)} compact={false} /> : null}
            {threadId !== null ? (
              <View ref={menuAnchor.ref} collapsable={false}>
                <IconButton
                  icon={MoreHorizontal}
                  accessibilityLabel="Chat actions"
                  onPress={() => menuAnchor.measure(() => setMenuOpen(true))}
                />
              </View>
            ) : null}
          </View>
        }
      />
      {wide ? null : (
        <ModelRow>
          <ModelSelector label={modelName} onPress={() => setModelSheet(true)} compact />
        </ModelRow>
      )}
      <ScrollView
        ref={scrollRef}
        style={styles.flex}
        contentContainerStyle={[styles.scroll, empty && wide && styles.centered]}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (!empty) {
            scrollRef.current?.scrollToEnd({ animated: streaming });
          }
        }}
      >
        <View
          style={[
            column,
            {
              gap: space.xxl,
              paddingTop: empty && !wide ? space.huge : space.xxl,
              paddingBottom: empty ? space.huge : space.xxl,
            },
          ]}
        >
          {!loaded ? <Ellipsis variant="meta" /> : null}
          {empty ? <NewChat name={me?.displayName ?? null} onSuggest={suggest} /> : null}
          {messages.map((message) => (
            <MessageBlock key={message.id} message={message} models={models} animate={message.id === 'pending-user'} />
          ))}
          {streamParts !== null ? <StreamingBlock parts={streamParts} model={streamModel} models={models} /> : null}
        </View>
      </ScrollView>
      {error !== null ? (
        <View style={[column, styles.errorRow, { paddingBottom: space.md }]}>
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        </View>
      ) : null}
      <View style={{ paddingBottom: wide ? 0 : insets.bottom, backgroundColor: c.bg }}>
        <Composer
          draft={draft}
          onChangeDraft={setDraft}
          files={pending.map((file) => ({ id: file.id, name: file.name, size: file.size }))}
          onRemoveFile={(id) => setPending((current) => current.filter((file) => file.id !== id))}
          onAttach={() => void attach()}
          onSend={() => void send()}
          onStop={stop}
          streaming={streaming}
          sending={sending}
          inputRef={inputRef}
        />
      </View>

      <ModelSheet
        visible={modelSheet}
        onDismiss={() => setModelSheet(false)}
        models={models}
        selected={selectedModel}
        onSelect={(model) => void pickModel(model)}
      />
      <Menu
        visible={menuOpen}
        onDismiss={() => setMenuOpen(false)}
        title={thread?.title ?? 'Chat'}
        anchor={menuAnchor.anchor}
        actions={[
          { label: 'Rename', icon: Pencil, onPress: () => setRenameValue(thread?.title ?? '') },
          { label: 'Delete chat', icon: Trash2, tone: 'danger', onPress: () => setConfirmDelete(true) },
        ]}
      />
      <Sheet
        visible={renameValue !== null}
        onDismiss={() => setRenameValue(null)}
        title="Rename chat"
        footer={
          <>
            <Button label="Save" onPress={() => void saveRename()} />
            <Button label="Cancel" variant="ghost" onPress={() => setRenameValue(null)} />
          </>
        }
      >
        <TextField
          label="Title"
          value={renameValue ?? ''}
          onChangeText={setRenameValue}
          autoFocus
          onSubmitEditing={() => void saveRename()}
        />
      </Sheet>
      <Sheet
        visible={confirmDelete}
        onDismiss={() => setConfirmDelete(false)}
        title="Delete chat"
        footer={
          <>
            <Button label="Delete chat" variant="danger" onPress={() => void remove()} />
            <Button label="Cancel" variant="ghost" onPress={() => setConfirmDelete(false)} />
          </>
        }
      >
        <Text variant="body" tone="ink2">
          {`“${thread?.title ?? 'This chat'}” and its messages will be removed for good.`}
        </Text>
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  scroll: { flexGrow: 1, alignItems: 'center' },
  centered: { justifyContent: 'center' },
  headerRight: { flexDirection: 'row', alignItems: 'center' },
  selector: { flexDirection: 'row', alignItems: 'center', height: 34, maxWidth: 220 },
  selectorLabel: { flexShrink: 1 },
  modelRow: { flexDirection: 'row', alignItems: 'center' },
  errorRow: { alignSelf: 'center' },
});
