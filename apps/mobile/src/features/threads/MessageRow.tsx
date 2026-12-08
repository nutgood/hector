import { clockTime, errorText, fileSize, modelLabel } from '@hector/client/format';
import { awaitingNextStep, type Segment, segmentsOf } from '@hector/client/tool-parts';
import type { AttachmentInfo, Message, MessagePart, Model } from '@hector/protocol';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { useTheme } from '../../lib/theme';
import { CallBlock, needsOwnBlock } from './CallBlock';
import { Markdown } from './Markdown';
import { shareAttachment } from './share-attachment';
import { ToolRow, type ToolSegment } from './ToolRow';
import { type TranscriptTools, useTranscriptTools } from './transcript-tools';

type Block =
  | { kind: 'text'; key: string; text: string }
  | { kind: 'tools'; key: string; segments: ToolSegment[] }
  | { kind: 'call'; key: string; segment: ToolSegment };

function blocksOf(segments: Segment[], tools: TranscriptTools): Block[] {
  const blocks: Block[] = [];
  for (const segment of segments) {
    const last = blocks.at(-1);
    if (segment.kind === 'text') {
      blocks.push(segment);
    } else if (needsOwnBlock(segment, tools)) {
      blocks.push({ kind: 'call', key: segment.key, segment });
    } else if (last?.kind === 'tools') {
      last.segments.push(segment);
    } else {
      blocks.push({ kind: 'tools', key: segment.key, segments: [segment] });
    }
  }
  return blocks;
}

const REVEAL = FadeIn.duration(280);

function BlockView({ block, streaming, live }: { block: Block; streaming: boolean; live: boolean }) {
  if (block.kind === 'text') {
    return <Markdown value={block.text} streaming={live} />;
  }
  if (block.kind === 'call') {
    return <CallBlock segment={block.segment} pending={streaming} />;
  }
  return (
    <View style={styles.toolGroup}>
      {block.segments.map((segment) => (
        <ToolRow key={segment.key} segment={segment} pending={streaming} />
      ))}
    </View>
  );
}

function AssistantBody({ parts, streaming }: { parts: MessagePart[]; streaming: boolean }) {
  const tools = useTranscriptTools();
  const blocks = blocksOf(segmentsOf(parts), tools);
  const lastPart = parts.at(-1);
  return (
    <View style={styles.body}>
      {blocks.map((block, index) => {
        const live = streaming && index === blocks.length - 1 && lastPart?.type === 'text';
        return streaming ? (
          <Animated.View key={block.key} entering={REVEAL}>
            <BlockView block={block} streaming={streaming} live={live} />
          </Animated.View>
        ) : (
          <BlockView key={block.key} block={block} streaming={false} live={false} />
        );
      })}
      {streaming && awaitingNextStep(parts) ? <WorkingLine label="Working" /> : null}
    </View>
  );
}

function WorkingLine({ label }: { label: string }) {
  const { c } = useTheme();
  return (
    <Animated.View entering={REVEAL} style={styles.working} accessibilityLiveRegion="polite">
      <ActivityIndicator size="small" color={c.foregroundMuted} />
      <AppText textRole="footnote" tone="foregroundMuted">
        {label}
      </AppText>
    </Animated.View>
  );
}

export function AttachmentChip({
  name,
  size,
  busy = false,
  onPress,
  onRemove,
}: {
  name: string;
  size?: number;
  busy?: boolean;
  onPress?: () => void;
  onRemove?: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      disabled={onPress === undefined || busy}
      onPress={onPress}
      accessibilityRole={onPress === undefined ? undefined : 'button'}
      accessibilityLabel={onPress === undefined ? name : `Open ${name}`}
      style={[styles.chip, { backgroundColor: c.card, borderColor: c.border }]}
    >
      <View style={[styles.chipIcon, { backgroundColor: c.groupedCard }]}>
        {busy ? (
          <ActivityIndicator size="small" color={c.foregroundMuted} />
        ) : (
          <AppSymbol name="doc" size={15} color={c.iconMuted} />
        )}
      </View>
      <View style={styles.chipText}>
        <AppText textRole="label" weight="medium" numberOfLines={1}>
          {name}
        </AppText>
        {size !== undefined ? (
          <AppText textRole="caption" tone="foregroundTertiary">
            {fileSize(size)}
          </AppText>
        ) : null}
      </View>
      {onRemove !== undefined ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${name}`} onPress={onRemove} hitSlop={8}>
          <AppSymbol name="xmark.circle.fill" size={18} color={c.iconMuted} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

function MessageAttachments({ attachments, align }: { attachments: AttachmentInfo[]; align: 'start' | 'end' }) {
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (attachments.length === 0) {
    return null;
  }
  function open(attachment: AttachmentInfo): void {
    setOpeningId(attachment.id);
    setError(null);
    shareAttachment(attachment)
      .catch((cause: unknown) => setError(errorText(cause)))
      .finally(() => setOpeningId(null));
  }
  return (
    <View style={[styles.attachments, { alignItems: align === 'end' ? 'flex-end' : 'flex-start' }]}>
      {attachments.map((attachment) => (
        <AttachmentChip
          key={attachment.id}
          name={attachment.name}
          size={attachment.size}
          busy={openingId === attachment.id}
          onPress={() => open(attachment)}
        />
      ))}
      {error !== null ? (
        <AppText textRole="footnote" tone="dangerForeground">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

function CopyButton({ text }: { text: string }) {
  const { c } = useTheme();
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? 'Copied' : 'Copy message'}
      hitSlop={8}
      onPress={() => {
        void Clipboard.setStringAsync(text).then(() => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      <AppSymbol name={copied ? 'checkmark' : 'doc.on.doc'} size={15} color={c.iconMuted} />
    </Pressable>
  );
}

function assistantMeta(model: string | null, models: Model[]): string | null {
  return model === null ? null : modelLabel(model, models).model;
}

export function MessageRow({ message, models }: { message: Message; models: Model[] }) {
  const { c } = useTheme();
  const time = clockTime(message.createdAt);

  if (message.role === 'user') {
    return (
      <View style={styles.user}>
        {message.content.length > 0 ? (
          <View style={[styles.bubble, { backgroundColor: c.userBubble }]}>
            <AppText selectable tone="userBubbleForeground">
              {message.content}
            </AppText>
          </View>
        ) : null}
        <MessageAttachments attachments={message.attachments} align="end" />
        <View style={styles.userMeta}>
          <AppText textRole="footnote" tone="foregroundTertiary">
            {time}
          </AppText>
          {message.content.length > 0 ? <CopyButton text={message.content} /> : null}
        </View>
      </View>
    );
  }

  const model = assistantMeta(message.model, models);
  return (
    <View style={styles.assistant}>
      {message.parts.some((part) => part.type !== 'text') ? (
        <AssistantBody parts={message.parts} streaming={false} />
      ) : message.content.length > 0 ? (
        <Markdown value={message.content} />
      ) : null}
      <MessageAttachments attachments={message.attachments} align="start" />
      {message.status === 'error' ? (
        <AppText textRole="footnote" tone="dangerForeground">
          {message.error ?? 'This reply failed.'}
        </AppText>
      ) : null}
      {message.status === 'cancelled' ? (
        <AppText textRole="footnote" tone="foregroundMuted">
          Stopped
        </AppText>
      ) : null}
      <View style={styles.assistantMeta}>
        {message.content.length > 0 ? <CopyButton text={message.content} /> : null}
        <AppText textRole="footnote" tone="foregroundTertiary" numberOfLines={1} style={styles.shrink}>
          {model === null ? time : `${time} · ${model}`}
        </AppText>
      </View>
    </View>
  );
}

export function StreamingRow({ parts }: { parts: MessagePart[] }) {
  if (parts.length === 0) {
    return <WorkingLine label="Thinking" />;
  }
  return (
    <Animated.View entering={REVEAL} style={styles.assistant} accessibilityLiveRegion="polite">
      <AssistantBody parts={parts} streaming />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 14 },
  toolGroup: { gap: 2 },
  working: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 24 },
  user: { alignItems: 'flex-end', gap: 6 },
  bubble: { maxWidth: '85%', borderRadius: 22, borderCurve: 'continuous', paddingHorizontal: 16, paddingVertical: 10 },
  userMeta: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingRight: 6 },
  assistant: { gap: 10 },
  assistantMeta: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  shrink: { flexShrink: 1 },
  attachments: { gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingLeft: 6,
    paddingRight: 10,
    paddingVertical: 6,
    maxWidth: 280,
  },
  chipIcon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  chipText: { flexShrink: 1, minWidth: 0 },
});
