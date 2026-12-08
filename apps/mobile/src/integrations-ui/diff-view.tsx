import { type DiffRow, diffRows, diffStats, fileStatusLabel } from '@hector/client/integration-format';
import type { IntegrationFileDiff } from '@hector/protocol';
import { StyleSheet, View } from 'react-native';
import { Rule, Text, useTheme } from '../ui';

const NUMBER_WIDTH = 32;

function Line({ row }: { row: Extract<DiffRow, { kind: 'line' }> }) {
  const { c, space } = useTheme();
  const tint = row.op === 'add' ? c.successWash : row.op === 'del' ? c.dangerWash : 'transparent';
  const signTone = row.op === 'add' ? 'success' : row.op === 'del' ? 'danger' : 'ink3';
  const number = row.op === 'del' ? row.oldNo : row.newNo;
  return (
    <View style={[styles.line, { backgroundColor: tint, paddingRight: space.md }]}>
      <Text variant="code" tone="ink3" style={[styles.number, { paddingRight: space.sm }]}>
        {number ?? ''}
      </Text>
      <Text variant="code" tone={signTone} style={styles.sign}>
        {row.sign}
      </Text>
      <Text variant="code" tone={row.op === 'same' ? 'ink2' : 'ink'} selectable style={styles.text}>
        {row.text.length === 0 ? ' ' : row.text}
      </Text>
    </View>
  );
}

function Gap({ count }: { count: number }) {
  const { c, space } = useTheme();
  return (
    <View style={{ backgroundColor: c.sunken, paddingVertical: space.xs, paddingLeft: NUMBER_WIDTH + space.lg }}>
      <Text variant="meta" tone="ink3">
        {`⋯ ${count} unchanged ${count === 1 ? 'line' : 'lines'}`}
      </Text>
    </View>
  );
}

export function FileDiff({ file }: { file: IntegrationFileDiff }) {
  const { c, space, border } = useTheme();
  const { added, removed } = diffStats([file]);
  const rows = diffRows(file.lines);
  return (
    <View style={{ borderWidth: border.hairline, borderColor: c.line, backgroundColor: c.surface }}>
      <View
        style={[
          styles.header,
          { gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm + 2, backgroundColor: c.sunken },
        ]}
      >
        <Text variant="monoStrong" numberOfLines={1} selectable style={styles.path}>
          {file.path}
        </Text>
        <Text variant="meta" tone="ink3">
          {fileStatusLabel(file.status)}
        </Text>
        <View style={styles.flex} />
        {added > 0 ? (
          <Text variant="meta" tone="success">
            {`+${added}`}
          </Text>
        ) : null}
        {removed > 0 ? (
          <Text variant="meta" tone="danger">
            {`−${removed}`}
          </Text>
        ) : null}
      </View>
      <Rule />
      <View style={{ paddingVertical: space.xs }}>
        {rows.map((row, index) =>
          row.kind === 'gap' ? (
            <Gap key={`gap-${String(index)}`} count={row.count} />
          ) : (
            <Line key={`${row.sign}${String(row.oldNo)}-${String(row.newNo)}`} row={row} />
          ),
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center' },
  path: { flexShrink: 1, minWidth: 0 },
  flex: { flex: 1, minWidth: 0 },
  line: { flexDirection: 'row', alignItems: 'flex-start' },
  number: { width: NUMBER_WIDTH, textAlign: 'right' },
  sign: { width: 16, textAlign: 'center' },
  text: { flex: 1, minWidth: 0 },
});
