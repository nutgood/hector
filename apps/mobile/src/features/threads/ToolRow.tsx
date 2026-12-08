import { thumbnailUri } from '@hector/client/browser-tools';
import { isWebTool, type Source, webSources } from '@hector/client/live-tools';
import { prettyJson, type Segment, summarizeTool, toolErrorText } from '@hector/client/tool-parts';
import { useState } from 'react';
import { ActivityIndicator, Image, Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import { AppSymbol, type AppSymbolName } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { CodeBox } from '../../components/ui/Card';
import { RowPressable } from '../../components/ui/RowPressable';
import { useTheme } from '../../lib/theme';
import { useTranscriptTools } from './transcript-tools';

export type ToolSegment = Extract<Segment, { kind: 'tool' }>;

export function toolIcon(name: string): AppSymbolName {
  if (name === 'shell_run') {
    return 'tabler.terminal';
  }
  if (name.startsWith('memory_')) {
    return 'brain';
  }
  if (name.startsWith('fs_')) {
    return 'doc.text';
  }
  if (isWebTool(name)) {
    return 'globe';
  }
  if (name.startsWith('browser_')) {
    return 'safari';
  }
  return 'wrench.and.screwdriver';
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detail}>
      <AppText textRole="caption" weight="medium" tone="foregroundMuted">
        {label}
      </AppText>
      <CodeBox value={value} />
    </View>
  );
}

function Screenshot({ uri, label }: { uri: string; label: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={`Enlarge ${label}`}
        onPress={() => setOpen(true)}
        style={[styles.thumb, { borderColor: c.border, backgroundColor: c.subtle }]}
      >
        <Image source={{ uri }} resizeMode="cover" style={styles.fill} />
      </Pressable>
      <Modal
        visible={open}
        animationType="fade"
        presentationStyle="overFullScreen"
        transparent
        onRequestClose={() => setOpen(false)}
      >
        <Pressable
          accessibilityLabel="Close screenshot"
          onPress={() => setOpen(false)}
          style={[styles.viewer, { backgroundColor: c.backdrop }]}
        >
          <Image source={{ uri }} resizeMode="contain" style={styles.large} />
        </Pressable>
      </Modal>
    </>
  );
}

function SourceList({ sources }: { sources: Source[] }) {
  return (
    <View style={styles.sources}>
      {sources.map((source) => (
        <RowPressable
          key={source.url}
          onPress={() => void Linking.openURL(source.url).catch(() => undefined)}
          accessibilityRole="link"
          accessibilityLabel={`${source.title}, ${source.host}`}
          style={styles.source}
        >
          <View style={styles.sourceRow}>
            <AppText textRole="footnote" numberOfLines={1} style={styles.flex}>
              {source.title}
            </AppText>
            <AppText textRole="caption" tone="foregroundTertiary" numberOfLines={1} style={styles.host}>
              {source.host}
            </AppText>
          </View>
        </RowPressable>
      ))}
    </View>
  );
}

export function ToolRow({ segment, pending }: { segment: ToolSegment; pending: boolean }) {
  const { c } = useTheme();
  const { browserHost } = useTranscriptTools();
  const [open, setOpen] = useState(false);
  const { call, result } = segment;
  const summary = summarizeTool(call.name, call.input, result);
  const failure = toolErrorText(result);
  const running = pending && result === null;
  const thumbnail = thumbnailUri(result);
  const sources =
    result === null || result.isError || !isWebTool(call.name) ? [] : webSources(call.name, result.output);
  const outcome = failure !== null ? 'failed' : !pending && result === null ? 'no result' : summary.outcome;

  return (
    <View style={styles.root}>
      <Pressable
        onPress={() => setOpen((current) => !current)}
        accessibilityRole="button"
        accessibilityLabel={`${call.name}${summary.subject === null ? '' : ` ${summary.subject}`}`}
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={styles.icon}>
          {running ? (
            <ActivityIndicator size="small" color={c.foregroundMuted} />
          ) : (
            <AppSymbol
              name={toolIcon(call.name)}
              size={16}
              color={failure === null ? c.foregroundMuted : c.dangerForeground}
            />
          )}
        </View>
        <AppText textRole="footnote" numberOfLines={open ? undefined : 1} style={styles.flex}>
          <AppText textRole="footnote" weight="medium" tone="foregroundMuted">
            {call.name}
          </AppText>
          {summary.subject !== null ? (
            <AppText textRole="footnote" tone="foregroundTertiary">{` ${summary.subject}`}</AppText>
          ) : null}
        </AppText>
        {outcome !== null ? (
          <AppText textRole="caption" tone={failure === null ? 'foregroundTertiary' : 'dangerForeground'}>
            {outcome}
          </AppText>
        ) : null}
        <AppSymbol name={open ? 'chevron.down' : 'chevron.right'} size={11} color={c.chevron} weight="semibold" />
      </Pressable>
      {thumbnail !== null ? (
        <Screenshot uri={thumbnail} label={browserHost === null ? 'Screenshot' : `Screenshot of ${browserHost}`} />
      ) : null}
      {sources.length > 0 ? <SourceList sources={sources} /> : null}
      {open ? (
        <View style={styles.expanded}>
          <Detail label="Input" value={prettyJson(call.input)} />
          {result !== null ? <Detail label="Output" value={prettyJson(result.output)} /> : null}
          {failure !== null ? (
            <AppText textRole="footnote" tone="dangerForeground">
              {failure}
            </AppText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 30 },
  icon: { width: 20, alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  expanded: { paddingLeft: 30, gap: 10, paddingBottom: 4 },
  detail: { gap: 6 },
  thumb: { marginLeft: 30, width: 176, height: 99, borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  fill: { width: '100%', height: '100%' },
  viewer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  large: { width: '100%', aspectRatio: 16 / 10 },
  sources: { marginLeft: 30 },
  source: { borderRadius: 10 },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  host: { maxWidth: '40%' },
});
