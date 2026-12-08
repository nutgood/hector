import { clockTime, fileSize, modelLabel } from '@hector/client/format';
import { awaitingNextStep, type Segment, segmentsOf } from '@hector/client/tool-parts';
import type { AttachmentInfo, Message, MessagePart, Model } from '@hector/protocol';
import { Download, Paperclip, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { Badge, Ellipsis, Pressable, Text, useTheme } from '../ui';
import { animatedViewStyle } from '../ui/pressable';
import { CallBlock, needsOwnBlock } from './call-block';
import { Markdown } from './markdown';
import { useOpenAttachment } from './open-attachment';
import { ToolGroup } from './tool-row';
import { type TranscriptTools, useTranscriptTools } from './transcript-tools';

type ToolSegment = Extract<Segment, { kind: 'tool' }>;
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

interface AssistantBodyProps {
  parts: MessagePart[];
  streaming: boolean;
}

function AssistantBody({ parts, streaming }: AssistantBodyProps) {
  const { c, space } = useTheme();
  const tools = useTranscriptTools();
  const blocks = blocksOf(segmentsOf(parts), tools);
  const lastPart = parts.at(-1);
  const awaitingStep = streaming && awaitingNextStep(parts);
  return (
    <View style={{ gap: space.lg }}>
      {blocks.map((block, index) =>
        block.kind === 'text' ? (
          <Markdown
            key={block.key}
            value={block.text}
            streaming={streaming && index === blocks.length - 1 && lastPart?.type === 'text'}
          />
        ) : block.kind === 'call' ? (
          <CallBlock key={block.key} segment={block.segment} pending={streaming} />
        ) : (
          <ToolGroup key={block.key} segments={block.segments} pending={streaming} />
        ),
      )}
      {awaitingStep ? (
        <Text variant="meta" tone="ink3">
          working
          <Ellipsis variant="meta" color={c.ink3} />
        </Text>
      ) : null}
    </View>
  );
}

export function FadeIn({ children, animate }: { children: ReactNode; animate: boolean }) {
  const opacity = useRef(new Animated.Value(animate ? 0 : 1)).current;
  useEffect(() => {
    if (animate) {
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        easing: Easing.out(Easing.quad),
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }
  }, [animate, opacity]);
  return <Animated.View style={animatedViewStyle({ opacity })}>{children}</Animated.View>;
}

export interface AttachmentChipProps {
  name: string;
  size?: number;
  onRemove?: () => void;
  onOpen?: () => void;
  opening?: boolean;
}

export function AttachmentChip({ name, size, onRemove, onOpen, opening = false }: AttachmentChipProps) {
  const { c, space, border } = useTheme();
  const label = size === undefined ? name : `${name} · ${fileSize(size)}`;
  const chipStyle = [
    styles.chip,
    {
      borderWidth: border.hairline,
      borderColor: c.line,
      backgroundColor: c.bg,
      gap: space.sm,
      paddingLeft: space.sm + 2,
      paddingRight: onRemove === undefined ? space.sm + 2 : space.xs,
    },
  ];
  const content = (
    <>
      <Paperclip size={13} color={c.ink3} strokeWidth={1.5} />
      <Text variant="meta" tone="ink2" numberOfLines={1} style={styles.chipLabel}>
        {label}
      </Text>
    </>
  );
  if (onOpen !== undefined) {
    return (
      <Pressable
        onPress={opening ? undefined : onOpen}
        accessibilityRole="button"
        accessibilityLabel={`Download ${name}`}
        accessibilityState={{ busy: opening }}
        hoverStyle={{ backgroundColor: c.wash, borderColor: c.lineStrong }}
        style={chipStyle}
      >
        {content}
        {opening ? <Ellipsis variant="meta" color={c.ink3} /> : <Download size={13} color={c.ink3} strokeWidth={1.5} />}
      </Pressable>
    );
  }
  return (
    <View style={chipStyle}>
      {content}
      {onRemove !== undefined ? (
        <Pressable
          onPress={onRemove}
          accessibilityLabel={`Remove ${name}`}
          hoverStyle={{ backgroundColor: c.wash }}
          style={styles.chipRemove}
        >
          <X size={13} color={c.ink2} strokeWidth={1.5} />
        </Pressable>
      ) : null}
    </View>
  );
}

function MessageAttachments({ attachments }: { attachments: AttachmentInfo[] }) {
  const { space } = useTheme();
  const { open, openingId, error } = useOpenAttachment();
  if (attachments.length === 0) {
    return null;
  }
  return (
    <View style={{ gap: space.sm }}>
      <View style={[styles.chips, { gap: space.sm }]}>
        {attachments.map((attachment) => (
          <AttachmentChip
            key={attachment.id}
            name={attachment.name}
            size={attachment.size}
            onOpen={() => open(attachment)}
            opening={openingId === attachment.id}
          />
        ))}
      </View>
      {error !== null ? (
        <Text variant="meta" tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function assistantMeta(model: string | null, models: Model[]): string[] {
  if (model === null) {
    return [];
  }
  const label = modelLabel(model, models);
  return label.provider === null ? [label.model] : [label.model, label.provider];
}

export interface MessageBlockProps {
  message: Message;
  models: Model[];
  animate?: boolean;
}

export function MessageBlock({ message, models, animate = false }: MessageBlockProps) {
  const { c, space } = useTheme();
  const time = clockTime(message.createdAt);
  const failed = message.status === 'error';
  const cancelled = message.status === 'cancelled';

  if (message.role === 'user') {
    return (
      <FadeIn animate={animate}>
        <View style={{ gap: space.sm }}>
          <Text variant="meta" tone="ink3" numberOfLines={1}>{`you · ${time}`}</Text>
          <View style={[styles.userBody, { borderLeftColor: c.lineStrong, paddingLeft: space.lg, gap: space.md }]}>
            {message.content.length > 0 ? (
              <Text variant="body" selectable>
                {message.content}
              </Text>
            ) : null}
            <MessageAttachments attachments={message.attachments} />
          </View>
        </View>
      </FadeIn>
    );
  }

  const meta = [...assistantMeta(message.model, models), time];
  return (
    <FadeIn animate={animate}>
      <View style={{ gap: space.sm }}>
        <View style={[styles.metaRow, { gap: space.sm }]}>
          <Text variant="meta" tone="ink3" numberOfLines={1}>
            <Text variant="meta" tone="accent">
              hector
            </Text>
            {` · ${meta.join(' · ')}`}
          </Text>
          {failed ? <Badge label="error" tone="danger" /> : null}
          {cancelled ? <Badge label="cancelled" /> : null}
        </View>
        {message.parts.some((part) => part.type !== 'text') ? (
          <AssistantBody parts={message.parts} streaming={false} />
        ) : message.content.length > 0 ? (
          <Markdown value={message.content} />
        ) : null}
        <MessageAttachments attachments={message.attachments} />
        {failed && message.error !== null ? (
          <Text variant="meta" tone="danger">
            {message.error}
          </Text>
        ) : null}
      </View>
    </FadeIn>
  );
}

export interface StreamingBlockProps {
  parts: MessagePart[];
  model: string | null;
  models: Model[];
}

export function StreamingBlock({ parts, model, models }: StreamingBlockProps) {
  const { space } = useTheme();
  const waiting = parts.length === 0;
  const meta = assistantMeta(model, models);
  return (
    <FadeIn animate>
      <View style={{ gap: space.sm }} accessibilityLiveRegion="polite">
        <Text variant="meta" tone="ink3" numberOfLines={1}>
          <Text variant="meta" tone="accent">
            hector
          </Text>
          {waiting ? ' · thinking' : ` · ${meta.length > 0 ? meta.join(' · ') : 'writing'}`}
          {waiting ? <Ellipsis variant="meta" /> : null}
        </Text>
        {waiting ? null : <AssistantBody parts={parts} streaming />}
      </View>
    </FadeIn>
  );
}

const styles = StyleSheet.create({
  userBody: { borderLeftWidth: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: { flexDirection: 'row', alignItems: 'center', height: 30, maxWidth: '100%' },
  chipLabel: { flexShrink: 1 },
  chipRemove: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  metaRow: { flexDirection: 'row', alignItems: 'center' },
});
