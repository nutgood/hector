import { unreadLabel } from '@hector/client/inbox-format';
import { StyleSheet, View } from 'react-native';
import { Text, useTheme } from '../ui';

const MARK = 8;

export function UnreadMark({ unread }: { unread: boolean }) {
  const { c } = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{ width: MARK, height: MARK, backgroundColor: unread ? c.accent : 'transparent' }}
    />
  );
}

export function UnreadCount({ count }: { count: number }) {
  const { c, space } = useTheme();
  if (count === 0) {
    return (
      <Text variant="meta" tone="ink3">
        →
      </Text>
    );
  }
  return (
    <View style={[styles.row, { gap: space.sm }]} accessibilityLabel={`${count} unread`}>
      <View style={{ width: 6, height: 6, backgroundColor: c.accent }} />
      <Text variant="meta" tone="accent">
        {unreadLabel(count)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
