import type { Message, Model } from '@hector/protocol';
import { Paperclip, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { Badge, Ellipsis, Pressable, Text, useTheme } from '../ui';
import { animatedViewStyle } from '../ui/pressable';
import { clockTime, fileSize, modelLabel } from './format';
import { Markdown } from './markdown';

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
}

export function AttachmentChip({ name, size, onRemove }: AttachmentChipProps) {
  const { c, space, border } = useTheme();
  const label = size === undefined ? name : `${name} · ${fileSize(size)}`;
  return (
    <View
      style={[
        styles.chip,
        {
          borderWidth: border.hairline,
          borderColor: c.line,
          backgroundColor: c.bg,
          gap: space.sm,
          paddingLeft: space.sm + 2,
          paddingRight: onRemove === undefined ? space.sm + 2 : space.xs,
        },
      ]}
    >
      <Paperclip size={13} color={c.ink3} strokeWidth={1.5} />
      <Text variant="meta" tone="ink2" numberOfLines={1} style={styles.chipLabel}>
        {label}
      </Text>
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
            {message.attachments.length > 0 ? (
              <View style={[styles.chips, { gap: space.sm }]}>
                {message.attachments.map((attachment) => (
                  <AttachmentChip key={attachment.id} name={attachment.name} size={attachment.size} />
                ))}
              </View>
            ) : null}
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
        {message.content.length > 0 ? <Markdown value={message.content} /> : null}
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
  text: string;
  model: string | null;
  models: Model[];
}

export function StreamingBlock({ text, model, models }: StreamingBlockProps) {
  const { space } = useTheme();
  const waiting = text.length === 0;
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
        {waiting ? null : <Markdown value={text} streaming />}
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
