import { deleteThread, renameThread } from '@hector/client/chat-api';
import { errorText } from '@hector/client/format';
import type { Thread } from '@hector/protocol';
import * as Haptics from 'expo-haptics';
import { ActionSheetIOS, Alert } from 'react-native';
import { api } from '../../app-context';
import { publishThread } from '../../state/thread-settings';

export interface ThreadActionCallbacks {
  onChanged: () => void;
  onDeleted?: () => void;
}

export function promptRename(thread: Thread, callbacks: ThreadActionCallbacks): void {
  Alert.prompt(
    'Rename chat',
    undefined,
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Save',
        isPreferred: true,
        onPress: (value?: string) => {
          const title = value?.trim() ?? '';
          if (title.length === 0 || title === thread.title) {
            return;
          }
          renameThread(api, thread.id, title).then(
            (renamed) => {
              publishThread(renamed);
              callbacks.onChanged();
            },
            (cause: unknown) => Alert.alert('Couldn’t rename this chat', errorText(cause)),
          );
        },
      },
    ],
    'plain-text',
    thread.title,
  );
}

export function confirmDelete(thread: Thread, callbacks: ThreadActionCallbacks): void {
  Alert.alert('Delete chat?', `“${thread.title}” and its messages will be removed for good.`, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Delete',
      style: 'destructive',
      onPress: () => {
        deleteThread(api, thread.id).then(
          () => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            callbacks.onDeleted?.();
            callbacks.onChanged();
          },
          (cause: unknown) => Alert.alert('Couldn’t delete this chat', errorText(cause)),
        );
      },
    },
  ]);
}

export function showThreadActions(thread: Thread, callbacks: ThreadActionCallbacks): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title: thread.title,
      options: ['Rename', 'Delete chat', 'Cancel'],
      destructiveButtonIndex: 1,
      cancelButtonIndex: 2,
    },
    (index) => {
      if (index === 0) {
        promptRename(thread, callbacks);
      } else if (index === 1) {
        confirmDelete(thread, callbacks);
      }
    },
  );
}
