import { thumbnailUri } from '@hector/client/browser-tools';
import { prettyJson, type Segment, summarizeTool, toolErrorText } from '@hector/client/tool-parts';
import { Fragment, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Ellipsis, Pressable, Rule, Text, useTheme } from '../ui';
import { useBrowserChat } from './browser-chat';
import { BrowserThumbnail } from './browser-thumbnail';

type ToolSegment = Extract<Segment, { kind: 'tool' }>;

function CodePanel({ label, value }: { label: string; value: string }) {
  const { space } = useTheme();
  return (
    <View style={{ gap: space.xs + 2 }}>
      <Text variant="label" tone="ink3">
        {label}
      </Text>
      <Text variant="code" selectable>
        {value}
      </Text>
    </View>
  );
}

export interface ToolRowProps {
  segment: ToolSegment;
  pending: boolean;
}

export function ToolRow({ segment, pending }: ToolRowProps) {
  const { c, space } = useTheme();
  const [open, setOpen] = useState(false);
  const { call, result } = segment;
  const summary = summarizeTool(call.name, call.input, result);
  const failure = toolErrorText(result);
  const waiting = pending && result === null;
  const unanswered = !pending && result === null;
  const thumbnail = thumbnailUri(result);
  const { host } = useBrowserChat();

  return (
    <View>
      <Pressable
        onPress={() => setOpen((current) => !current)}
        accessibilityRole="button"
        accessibilityLabel={`${call.name} tool call`}
        accessibilityState={{ expanded: open }}
        hoverStyle={{ backgroundColor: c.wash }}
        hitSlop={0}
        style={[styles.row, { gap: space.sm, paddingHorizontal: space.md, minHeight: 36 }]}
      >
        <Text variant="code" numberOfLines={1} style={styles.summary}>
          <Text variant="code" tone="ink3">
            {'→ '}
          </Text>
          {call.name}
          {summary.subject !== null ? (
            <Text variant="code" tone="ink2">
              {` ${summary.subject}`}
            </Text>
          ) : null}
          {summary.outcome !== null ? (
            <Text variant="code" tone="ink3">
              {` · ${summary.outcome}`}
            </Text>
          ) : null}
          {unanswered ? (
            <Text variant="code" tone="ink3">
              {' · no result'}
            </Text>
          ) : null}
          {waiting ? (
            <Text variant="code" tone="ink3">
              {' '}
              <Ellipsis variant="code" color={c.ink3} />
            </Text>
          ) : null}
        </Text>
        {failure !== null ? (
          <View>
            <Badge label="error" tone="danger" />
          </View>
        ) : null}
        <Text variant="code" tone="ink3">
          {open ? '−' : '+'}
        </Text>
      </Pressable>
      {thumbnail !== null ? (
        <BrowserThumbnail uri={thumbnail} label={host === null ? 'Screenshot' : `Screenshot · ${host}`} />
      ) : null}
      {open ? (
        <>
          <Rule />
          <View style={{ backgroundColor: c.sunken, padding: space.md, gap: space.lg }}>
            <CodePanel label="Input" value={prettyJson(call.input)} />
            {result !== null ? <CodePanel label="Output" value={prettyJson(result.output)} /> : null}
            {failure !== null ? (
              <Text variant="meta" tone="danger">
                {failure}
              </Text>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  );
}

export interface ToolGroupProps {
  segments: ToolSegment[];
  pending: boolean;
}

export function ToolGroup({ segments, pending }: ToolGroupProps) {
  const { c, border } = useTheme();
  return (
    <View style={{ borderWidth: border.hairline, borderColor: c.line }}>
      {segments.map((segment, index) => (
        <Fragment key={segment.key}>
          {index > 0 ? <Rule /> : null}
          <ToolRow segment={segment} pending={pending} />
        </Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  summary: { flex: 1, minWidth: 0 },
});
