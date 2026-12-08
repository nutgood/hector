import { Paperclip } from 'lucide-react-native';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import {
  Platform,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  type TextInputKeyPressEvent,
  View,
} from 'react-native';
import { Button, Kbd, Rule, useIsWide, useTheme } from '../ui';
import { AttachmentChip } from './message-block';

export interface PendingFile {
  id: string;
  name: string;
  size?: number;
}

export interface ComposerProps {
  draft: string;
  onChangeDraft: (text: string) => void;
  files: PendingFile[];
  onRemoveFile: (id: string) => void;
  onAttach: () => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  sending: boolean;
  inputRef?: RefObject<TextInputInstance | null>;
}

const MAX_LINES = 8;
const isWeb = Platform.OS === 'web';

interface MeasurableNode {
  style: { height: string };
  scrollHeight: number;
}

function isMeasurable(node: unknown): node is MeasurableNode {
  return typeof node === 'object' && node !== null && 'scrollHeight' in node && 'style' in node;
}

type WebKeyEvent = TextInputKeyPressEvent & {
  nativeEvent: { shiftKey?: boolean };
  preventDefault?: () => void;
};

export function Composer({
  draft,
  onChangeDraft,
  files,
  onRemoveFile,
  onAttach,
  onSend,
  onStop,
  streaming,
  sending,
  inputRef,
}: ComposerProps) {
  const { c, type, space, layout, border } = useTheme();
  const wide = useIsWide();
  const localRef = useRef<TextInputInstance>(null);
  const ref = inputRef ?? localRef;
  const [focused, setFocused] = useState(false);
  const lineHeight = type.body.lineHeight;
  const [contentHeight, setContentHeight] = useState<number>(lineHeight);
  const inputHeight = Math.min(Math.max(contentHeight, lineHeight), lineHeight * MAX_LINES);
  const canSend = !streaming && !sending && (draft.trim().length > 0 || files.length > 0);
  const gutter = wide ? space.xl : space.lg;
  const padY = space.md;

  useLayoutEffect(() => {
    const node: unknown = ref.current;
    if (!isWeb || !isMeasurable(node)) {
      return;
    }
    if (draft.length === 0) {
      setContentHeight(lineHeight);
      return;
    }
    const previous = node.style.height;
    node.style.height = '0px';
    const measured = node.scrollHeight - padY * 2;
    node.style.height = previous;
    setContentHeight(measured);
  }, [draft, ref, padY, lineHeight]);

  function onKeyPress(event: WebKeyEvent): void {
    if (!isWeb || event.nativeEvent.key !== 'Enter' || event.nativeEvent.shiftKey === true) {
      return;
    }
    event.preventDefault?.();
    if (canSend) {
      onSend();
    }
  }

  return (
    <View style={{ backgroundColor: c.bg }}>
      <Rule />
      <View
        style={[
          styles.column,
          {
            maxWidth: layout.readingWidth + gutter * 2,
            paddingHorizontal: gutter,
            paddingTop: space.lg,
            paddingBottom: space.lg,
            gap: space.md,
          },
        ]}
      >
        <View
          style={{
            borderWidth: border.hairline,
            borderColor: focused ? c.ink : c.line,
            backgroundColor: c.surface,
          }}
        >
          {files.length > 0 ? (
            <View style={[styles.chips, { gap: space.sm, paddingHorizontal: space.md, paddingTop: space.md }]}>
              {files.map((file) => (
                <AttachmentChip
                  key={file.id}
                  name={file.name}
                  size={file.size}
                  onRemove={() => onRemoveFile(file.id)}
                />
              ))}
            </View>
          ) : null}
          <TextInput
            ref={ref}
            value={draft}
            onChangeText={onChangeDraft}
            placeholder="Message hector"
            placeholderTextColor={c.ink3}
            multiline
            editable={!sending}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyPress={onKeyPress}
            onContentSizeChange={isWeb ? undefined : (event) => setContentHeight(event.nativeEvent.contentSize.height)}
            accessibilityLabel="Message"
            style={[
              type.body,
              {
                color: c.ink,
                height: inputHeight + padY * 2,
                paddingHorizontal: space.lg,
                paddingVertical: padY,
                textAlignVertical: 'top',
                outlineWidth: 0,
              },
            ]}
          />
        </View>
        <View style={[styles.actions, { gap: space.lg }]}>
          <Button label="Attach" icon={Paperclip} variant="secondary" size="sm" onPress={onAttach} disabled={sending} />
          {isWeb && wide ? (
            <View style={[styles.hints, { gap: space.lg }]}>
              <Kbd keys="↵" action="send" />
              <Kbd keys="⇧↵" action="newline" />
            </View>
          ) : null}
          <View style={styles.spacer} />
          {streaming ? (
            <Button label="Stop" variant="danger" size="sm" onPress={onStop} />
          ) : (
            <Button label="Send" size="sm" arrow onPress={onSend} disabled={!canSend} loading={sending} />
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  column: { width: '100%', alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  actions: { flexDirection: 'row', alignItems: 'center' },
  hints: { flexDirection: 'row', alignItems: 'center' },
  spacer: { flex: 1 },
});
