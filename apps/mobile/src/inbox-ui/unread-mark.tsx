import { Inbox } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { IconButton, Text, useTheme } from '../ui';
import { unreadLabel } from './inbox-format';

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

export function InboxIconButton({ count, onPress }: { count: number; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <View>
      <IconButton icon={Inbox} accessibilityLabel={count > 0 ? `Inbox, ${count} unread` : 'Inbox'} onPress={onPress} />
      {count > 0 ? (
        <View pointerEvents="none" style={[styles.dot, { backgroundColor: c.accent, borderColor: c.bg }]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  dot: { position: 'absolute', top: 7, right: 7, width: 8, height: 8, borderWidth: 1 },
});
