import * as Haptics from 'expo-haptics';
import { type RefObject, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, type TextInputInstance, View } from 'react-native';
import { AppSymbol, type AppSymbolName } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { GlassSurface } from '../../components/ui/GlassSurface';
import { fonts, typography, useTheme } from '../../lib/theme';
import { AttachmentChip } from './MessageRow';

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
  modelName: string;
  onPickModel: () => void;
  runnerName: string;
  runnerOnline: boolean | undefined;
  onPickRunner: () => void;
  inputRef?: RefObject<TextInputInstance | null>;
}

const ROW_HEIGHT = 44;
const COMPACT_EDITOR_HEIGHT = 36;
const EXPANDED_INSET = 14;
const EXPANDED_TOP = 10;
const MAX_EXPANDED_LINES = 4;
const SURFACE_RADIUS = 27;
const SURFACE_PADDING = 2;

interface Slot {
  x: number;
  width: number;
}

function InlineControl({
  icon,
  label,
  iconOnly,
  onPress,
  accessibilityLabel,
  dot,
}: {
  icon: AppSymbolName;
  label: string;
  iconOnly: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  dot?: string;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [
        styles.control,
        iconOnly ? null : styles.controlLabelled,
        { backgroundColor: pressed ? c.rowHover : 'transparent' },
      ]}
    >
      <View>
        <AppSymbol name={icon} size={16} color={c.icon} />
        {dot !== undefined ? (
          <View style={[styles.dot, { backgroundColor: dot, borderColor: c.composerSurface }]} />
        ) : null}
      </View>
      {iconOnly ? null : (
        <AppText textRole="footnote" weight="medium" numberOfLines={1} style={styles.controlLabel}>
          {label}
        </AppText>
      )}
      <AppSymbol name="chevron.down" size={10} color={c.iconMuted} weight="semibold" />
    </Pressable>
  );
}

function SendButton({ streaming, canSend, onPress }: { streaming: boolean; canSend: boolean; onPress: () => void }) {
  const { c } = useTheme();
  const inactive = !streaming && !canSend;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={streaming ? 'Stop' : 'Send'}
      accessibilityState={{ disabled: inactive }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [styles.action, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View
        style={[styles.actionCircle, { backgroundColor: streaming ? c.danger : canSend ? c.primary : c.sendDisabled }]}
      >
        <AppSymbol
          name={streaming ? 'tabler.stop' : 'tabler.arrow-up'}
          size={streaming ? 13 : 17}
          color={streaming ? c.dangerForeground : canSend ? c.primaryForeground : c.foregroundMuted}
        />
      </View>
    </Pressable>
  );
}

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
  modelName,
  onPickModel,
  runnerName,
  runnerOnline,
  onPickRunner,
  inputRef,
}: ComposerProps) {
  const { c } = useTheme();
  const [slot, setSlot] = useState<Slot | null>(null);
  const [textWidth, setTextWidth] = useState(0);
  const [bodyWidth, setBodyWidth] = useState(0);
  const [editorHeight, setEditorHeight] = useState<number>(typography.body.lineHeight);
  const canSend = !sending && !streaming && (draft.trim().length > 0 || files.length > 0);
  // The single-line width decides, not the wrapped height, so widening the editor can't collapse it again.
  const expanded = draft.length > 0 && (draft.includes('\n') || (slot !== null && textWidth > slot.width - 4));
  const maxEditorHeight = typography.body.lineHeight * MAX_EXPANDED_LINES + 12;
  const visibleEditorHeight = Math.min(editorHeight, maxEditorHeight);

  function primaryPress(): void {
    if (streaming) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onStop();
      return;
    }
    if (canSend) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onSend();
    }
  }

  const editorFrame = expanded
    ? { left: EXPANDED_INSET, right: EXPANDED_INSET, top: EXPANDED_TOP, height: visibleEditorHeight }
    : {
        left: slot?.x ?? 0,
        width: slot?.width ?? 0,
        top: (ROW_HEIGHT - COMPACT_EDITOR_HEIGHT) / 2,
        height: COMPACT_EDITOR_HEIGHT,
      };
  const bodyHeight = expanded ? EXPANDED_TOP + visibleEditorHeight + ROW_HEIGHT : ROW_HEIGHT;

  return (
    <GlassSurface radius={SURFACE_RADIUS} style={styles.surface}>
      {files.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.files}>
          {files.map((file) => (
            <AttachmentChip key={file.id} name={file.name} size={file.size} onRemove={() => onRemoveFile(file.id)} />
          ))}
        </ScrollView>
      ) : null}
      <View style={{ height: bodyHeight }} onLayout={(event) => setBodyWidth(event.nativeEvent.layout.width)}>
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Attach a file"
            onPress={onAttach}
            style={({ pressed }) => [styles.action, { opacity: pressed ? 0.6 : 1 }]}
          >
            <AppSymbol name="plus" size={20} color={c.icon} weight="medium" />
          </Pressable>
          <View
            style={expanded ? styles.spacer : styles.slot}
            onLayout={(event) => {
              if (!expanded) {
                const { x, width } = event.nativeEvent.layout;
                setSlot({ x, width });
              }
            }}
          />
          <View style={[styles.controls, expanded ? styles.controlsExpanded : null]}>
            <InlineControl
              icon="cpu"
              label={modelName}
              iconOnly={!expanded}
              accessibilityLabel={`Model: ${modelName}`}
              onPress={onPickModel}
            />
            <InlineControl
              icon="desktopcomputer"
              label={runnerName}
              iconOnly={!expanded}
              accessibilityLabel={`Runner: ${runnerName}`}
              onPress={onPickRunner}
              dot={runnerOnline === undefined ? undefined : runnerOnline ? c.successForeground : c.foregroundTertiary}
            />
          </View>
          <SendButton streaming={streaming} canSend={canSend} onPress={primaryPress} />
        </View>
        <View style={[styles.editor, editorFrame, { opacity: expanded || slot !== null ? 1 : 0 }]}>
          <TextInput
            ref={inputRef}
            value={draft}
            onChangeText={onChangeDraft}
            placeholder="Ask anything…"
            placeholderTextColor={c.placeholder}
            selectionColor={c.primary}
            cursorColor={c.primary}
            multiline
            scrollEnabled={expanded && editorHeight > maxEditorHeight}
            accessibilityLabel="Message"
            style={[styles.input, expanded ? styles.inputExpanded : styles.inputCompact, { color: c.foreground }]}
          />
        </View>
      </View>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.measure}
      >
        <Text
          style={styles.measureText}
          onLayout={(event) => setTextWidth(event.nativeEvent.layout.width)}
          numberOfLines={1}
        >
          {draft}
        </Text>
        <Text
          style={[styles.measureText, { width: Math.max(0, bodyWidth - EXPANDED_INSET * 2 - 4) }]}
          onLayout={(event) => setEditorHeight(Math.ceil(event.nativeEvent.layout.height))}
        >
          {draft.endsWith('\n') ? `${draft} ` : draft || ' '}
        </Text>
      </View>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  surface: { paddingVertical: SURFACE_PADDING, overflow: 'hidden' },
  files: { gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 2 },
  row: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
  },
  slot: { flex: 1, minWidth: '40%', alignSelf: 'stretch' },
  spacer: { flex: 1 },
  controls: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  controlsExpanded: { flexShrink: 1, minWidth: 0 },
  control: {
    height: ROW_HEIGHT,
    minWidth: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
    borderRadius: 12,
    flexShrink: 1,
  },
  controlLabelled: { minWidth: 0 },
  controlLabel: { flexShrink: 1 },
  dot: {
    position: 'absolute',
    right: -3,
    bottom: -2,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
  },
  action: { width: ROW_HEIGHT, height: ROW_HEIGHT, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  actionCircle: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  editor: { position: 'absolute', overflow: 'hidden' },
  input: { ...typography.body, fontFamily: fonts.regular, flex: 1, paddingHorizontal: 2 },
  inputCompact: { paddingTop: 7, paddingBottom: 6 },
  inputExpanded: { paddingTop: 0, paddingBottom: 0 },
  measure: { position: 'absolute', left: 0, top: 0, width: 4000, opacity: 0, alignItems: 'flex-start' },
  measureText: { ...typography.body, fontFamily: fonts.regular, alignSelf: 'flex-start' },
});
