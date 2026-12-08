import { noticedLine, statusLine, statusTone } from '@hector/client/pursuit-format';
import type { Pursuit, Runner } from '@hector/protocol';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Pressable, StatusDot, Text, useTheme } from '../ui';

export function PursuitRow({
  pursuit,
  ordinal,
  now,
  runners,
  trailing,
  onOpen,
}: {
  pursuit: Pursuit;
  ordinal?: string;
  now: Date;
  runners: Runner[];
  trailing?: ReactNode;
  onOpen: () => void;
}) {
  const { c, space, layout } = useTheme();
  const line = statusLine(pursuit, now, runners);
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${pursuit.title}, ${line}`}
      hoverStyle={{ backgroundColor: c.wash }}
      hitSlop={0}
      style={[styles.row, { gap: space.md, minHeight: layout.rowMinHeight, paddingVertical: space.lg }]}
    >
      {ordinal !== undefined ? (
        <Text variant="meta" tone="ink3" style={styles.ordinal}>
          {ordinal}
        </Text>
      ) : null}
      <View style={[styles.body, { gap: space.xs }]}>
        <Text variant="body" numberOfLines={2}>
          {pursuit.title}
        </Text>
        <StatusDot label={line} tone={statusTone(pursuit)} />
        <Text variant="small" tone="ink2" numberOfLines={2} style={{ marginTop: space.xxs }}>
          {noticedLine(pursuit.why)}
        </Text>
      </View>
      {trailing}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  ordinal: { minWidth: 28, lineHeight: 25 },
  body: { flex: 1, minWidth: 0 },
});
