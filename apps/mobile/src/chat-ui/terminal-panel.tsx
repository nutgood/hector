import { type OutputChunk, terminalLines } from '@hector/client/live-tools';
import { useRef, useState } from 'react';
import { ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { Ellipsis, Pressable, Rule, Text, useTheme } from '../ui';

const VISIBLE_LINES = 20;
const RENDER_LIMIT = 1000;

export interface TerminalPanelProps {
  command: string;
  chunks: OutputChunk[];
  exitCode: number | null;
  running: boolean;
  failure: string | null;
  runnerName: string | null;
}

function footerText(running: boolean, exitCode: number | null, failure: string | null): string {
  if (running) {
    return 'running';
  }
  if (exitCode !== null) {
    return `exit ${exitCode}`;
  }
  return failure ?? 'no exit code';
}

export function TerminalPanel({ command, chunks, exitCode, running, failure, runnerName }: TerminalPanelProps) {
  const { c, space, border, type } = useTheme();
  const [open, setOpen] = useState(true);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const lines = terminalLines(chunks);
  const hidden = Math.max(0, lines.length - RENDER_LIMIT);
  const shown = lines.map((line, position) => ({ ...line, number: position + 1 })).slice(hidden);
  const gutter = `${lines.length}`.length;
  const lineHeight = type.code.lineHeight;
  const failed = !running && (failure !== null || (exitCode !== null && exitCode !== 0));
  const lineCount = `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`;

  return (
    <View style={{ backgroundColor: c.sunken, borderWidth: border.hairline, borderColor: c.line }}>
      <Pressable
        onPress={() => setOpen((current) => !current)}
        accessibilityRole="button"
        accessibilityLabel={`Terminal: ${command}`}
        accessibilityState={{ expanded: open }}
        hoverStyle={{ backgroundColor: c.wash }}
        hitSlop={0}
        style={[styles.row, { minHeight: 40, paddingHorizontal: space.md, gap: space.sm }]}
      >
        <Text variant="code" numberOfLines={1} style={styles.flex}>
          <Text variant="code" tone="ink3">
            {'$ '}
          </Text>
          {command}
        </Text>
        {runnerName !== null ? (
          <Text variant="meta" tone="ink3" numberOfLines={1}>
            {runnerName}
          </Text>
        ) : null}
        <Text variant="code" tone="ink3">
          {open ? '−' : '+'}
        </Text>
      </Pressable>
      {open ? (
        <>
          <Rule />
          <ScrollView
            ref={scrollRef}
            nestedScrollEnabled
            style={{ maxHeight: VISIBLE_LINES * lineHeight + space.md * 2 }}
            contentContainerStyle={{ paddingVertical: space.md }}
            onContentSizeChange={() => {
              if (running) {
                scrollRef.current?.scrollToEnd({ animated: false });
              }
            }}
          >
            {hidden > 0 ? (
              <Text variant="code" tone="ink3" style={{ paddingHorizontal: space.md }}>
                {`… ${hidden} earlier lines`}
              </Text>
            ) : null}
            {shown.length === 0 ? (
              <Text variant="code" tone="ink3" style={{ paddingHorizontal: space.md }}>
                {running ? 'waiting for output' : 'no output'}
              </Text>
            ) : null}
            {shown.map((line) => (
              <View key={line.number} style={[styles.line, { paddingHorizontal: space.md, gap: space.md }]}>
                <Text
                  variant="code"
                  tone="ink3"
                  style={{ minWidth: gutter * 8 + 4, textAlign: 'right' }}
                  selectable={false}
                >
                  {line.number}
                </Text>
                <Text variant="code" tone={line.stream === 'stderr' ? 'ink2' : 'ink'} selectable style={styles.flex}>
                  {line.text.length === 0 ? ' ' : line.text}
                </Text>
              </View>
            ))}
          </ScrollView>
          <Rule />
          <View style={[styles.row, { minHeight: 32, paddingHorizontal: space.md, gap: space.sm }]}>
            <Text variant="meta" tone={failed ? 'danger' : 'ink3'} style={styles.flex} numberOfLines={1}>
              {footerText(running, exitCode, failure)}
              {running ? <Ellipsis variant="meta" color={c.ink3} /> : null}
            </Text>
            <Text variant="meta" tone="ink3">
              {lineCount}
            </Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  line: { flexDirection: 'row', alignItems: 'flex-start' },
  flex: { flex: 1, minWidth: 0 },
});
