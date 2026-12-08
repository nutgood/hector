import { type OutputChunk, terminalLines } from '@hector/client/live-tools';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { shape, useTheme } from '../../lib/theme';

const VISIBLE_LINES = 14;
const LINE_HEIGHT = 17;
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
    return 'Running';
  }
  if (exitCode !== null) {
    return `Exit ${exitCode}`;
  }
  return failure ?? 'No exit code';
}

export function TerminalPanel({ command, chunks, exitCode, running, failure, runnerName }: TerminalPanelProps) {
  const { c } = useTheme();
  const [open, setOpen] = useState(true);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const lines = terminalLines(chunks);
  const hidden = Math.max(0, lines.length - RENDER_LIMIT);
  const shown = lines.map((line, position) => ({ ...line, number: position + 1 })).slice(hidden);
  const failed = !running && (failure !== null || (exitCode !== null && exitCode !== 0));

  return (
    <View style={[styles.panel, { backgroundColor: c.mdCodeBackground, borderColor: c.border }]}>
      <Pressable
        onPress={() => setOpen((current) => !current)}
        accessibilityRole="button"
        accessibilityLabel={`Terminal: ${command}`}
        accessibilityState={{ expanded: open }}
        style={styles.header}
      >
        <AppSymbol name="tabler.terminal" size={16} color={c.foregroundMuted} />
        <AppText textRole="label" mono numberOfLines={1} style={styles.flex}>
          {command}
        </AppText>
        {runnerName !== null ? (
          <AppText textRole="caption" tone="foregroundTertiary" numberOfLines={1}>
            {runnerName}
          </AppText>
        ) : null}
        <AppSymbol name={open ? 'chevron.down' : 'chevron.right'} size={11} color={c.chevron} weight="semibold" />
      </Pressable>
      {open ? (
        <ScrollView
          ref={scrollRef}
          nestedScrollEnabled
          style={[styles.output, { maxHeight: VISIBLE_LINES * LINE_HEIGHT + 20, borderColor: c.border }]}
          contentContainerStyle={styles.outputContent}
          onContentSizeChange={() => {
            if (running) {
              scrollRef.current?.scrollToEnd({ animated: false });
            }
          }}
        >
          {hidden > 0 ? (
            <AppText textRole="caption" mono tone="foregroundTertiary">{`… ${hidden} earlier lines`}</AppText>
          ) : null}
          {shown.length === 0 ? (
            <AppText textRole="caption" mono tone="foregroundTertiary">
              {running ? 'Waiting for output' : 'No output'}
            </AppText>
          ) : null}
          {shown.map((line) => (
            <AppText
              key={line.number}
              textRole="caption"
              mono
              selectable
              tone={line.stream === 'stderr' ? 'warningForeground' : 'foreground'}
              style={{ lineHeight: LINE_HEIGHT }}
            >
              {line.text.length === 0 ? ' ' : line.text}
            </AppText>
          ))}
        </ScrollView>
      ) : null}
      <View style={[styles.footer, { borderColor: c.border }]}>
        {running ? <ActivityIndicator size="small" color={c.foregroundMuted} /> : null}
        <AppText
          textRole="caption"
          weight="medium"
          tone={failed ? 'dangerForeground' : 'foregroundMuted'}
          style={styles.flex}
        >
          {footerText(running, exitCode, failure)}
        </AppText>
        <AppText textRole="caption" tone="foregroundTertiary">
          {`${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderWidth: 1, borderRadius: shape.card - 4, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, minHeight: 40 },
  flex: { flex: 1, minWidth: 0 },
  output: { borderTopWidth: StyleSheet.hairlineWidth },
  outputContent: { paddingHorizontal: 12, paddingVertical: 10 },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    minHeight: 32,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
