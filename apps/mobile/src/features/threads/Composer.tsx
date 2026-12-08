import * as Haptics from 'expo-haptics';
import type { RefObject } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, type TextInputInstance, View } from 'react-native';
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

const MAX_INPUT_HEIGHT = 23 * 6 + 12;

function Chip({
  icon,
  label,
  onPress,
  accessibilityLabel,
  dot,
}: {
  icon: AppSymbolName;
  label: string;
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
      style={({ pressed }) => [styles.chip, { opacity: pressed ? 0.55 : 1 }]}
    >
      <AppSymbol name={icon} size={15} color={c.foreground} />
      {dot !== undefined ? <View style={[styles.dot, { backgroundColor: dot }]} /> : null}
      <AppText textRole="footnote" weight="medium" numberOfLines={1} style={styles.chipLabel}>
        {label}
      </AppText>
      <AppSymbol name="chevron.up.chevron.down" size={10} color={c.foregroundMuted} weight="semibold" />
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
  const canSend = !sending && !streaming && (draft.trim().length > 0 || files.length > 0);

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

  return (
    <GlassSurface radius={28} style={styles.surface}>
      {files.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.files}>
          {files.map((file) => (
            <AttachmentChip key={file.id} name={file.name} size={file.size} onRemove={() => onRemoveFile(file.id)} />
          ))}
        </ScrollView>
      ) : null}
      <View style={styles.inputRow}>
        <TextInput
          ref={inputRef}
          value={draft}
          onChangeText={onChangeDraft}
          placeholder="Ask anything…"
          placeholderTextColor={c.placeholder}
          selectionColor={c.primary}
          cursorColor={c.primary}
          multiline
          accessibilityLabel="Message"
          style={[styles.input, { color: c.foreground }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={streaming ? 'Stop' : 'Send'}
          accessibilityState={{ disabled: !streaming && !canSend }}
          disabled={!streaming && !canSend}
          onPress={primaryPress}
          style={({ pressed }) => [
            styles.send,
            {
              backgroundColor: streaming ? c.stop : canSend ? c.primary : c.sendDisabled,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <AppSymbol
            name={streaming ? 'tabler.stop' : 'tabler.arrow-up'}
            size={streaming ? 14 : 19}
            color={streaming ? '#ffffff' : canSend ? c.primaryForeground : c.foregroundMuted}
          />
        </Pressable>
      </View>
      <View style={styles.toolbar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Attach a file"
          onPress={onAttach}
          hitSlop={6}
          style={({ pressed }) => [styles.attach, { backgroundColor: c.groupedCard, opacity: pressed ? 0.6 : 1 }]}
        >
          <AppSymbol name="plus" size={16} color={c.foreground} weight="medium" />
        </Pressable>
        <Chip icon="cpu" label={modelName} accessibilityLabel={`Model: ${modelName}`} onPress={onPickModel} />
        <Chip
          icon="desktopcomputer"
          label={runnerName}
          accessibilityLabel={`Runner: ${runnerName}`}
          onPress={onPickRunner}
          dot={runnerOnline === undefined ? undefined : runnerOnline ? c.successForeground : c.foregroundTertiary}
        />
      </View>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  surface: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8, gap: 2 },
  files: { gap: 8, paddingBottom: 6, paddingTop: 2 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    flex: 1,
    ...typography.body,
    fontFamily: fonts.regular,
    minHeight: 40,
    maxHeight: MAX_INPUT_HEIGHT,
    paddingTop: 9,
    paddingBottom: 8,
    paddingHorizontal: 4,
  },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36 },
  attach: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', marginRight: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    height: 32,
    flexShrink: 1,
    minWidth: 0,
  },
  chipLabel: { flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
