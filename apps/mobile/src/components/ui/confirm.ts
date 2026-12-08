import * as Haptics from 'expo-haptics';
import { ActionSheetIOS, Alert } from 'react-native';

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
}

export function confirmDestructive({
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
}: ConfirmRequest): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  Alert.alert(title, message, [
    { text: cancelLabel, style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: onConfirm },
  ]);
}

export interface SheetAction {
  label: string;
  destructive?: boolean;
  onPress: () => void;
}

export function showActions(title: string, actions: SheetAction[], message?: string): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  const destructive = actions.findIndex((action) => action.destructive === true);
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title,
      ...(message === undefined ? {} : { message }),
      options: [...actions.map((action) => action.label), 'Cancel'],
      cancelButtonIndex: actions.length,
      ...(destructive === -1 ? {} : { destructiveButtonIndex: destructive }),
    },
    (index) => actions[index]?.onPress(),
  );
}

export function promptText(
  title: string,
  message: string | undefined,
  initial: string,
  onSave: (value: string) => void,
): void {
  Alert.prompt(
    title,
    message,
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', isPreferred: true, onPress: (value?: string) => onSave(value?.trim() ?? '') },
    ],
    'plain-text',
    initial,
  );
}
