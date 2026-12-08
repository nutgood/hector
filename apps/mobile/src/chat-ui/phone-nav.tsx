import { unreadLabel } from '@hector/client/inbox-format';
import { runningLabel } from '@hector/client/pursuit-format';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Button, Pressable, Rule, ScreenHeader, Text, useTheme, Wordmark } from '../ui';
import { useAppData } from './app-data';
import { ApprovalsBadge } from './approvals-badge';

export type PhoneDestination = 'chats' | 'inbox' | 'pursuits' | 'memory' | 'settings';

const MARK = 6;
const BAR = 2;

interface NavItem {
  key: PhoneDestination;
  label: string;
  name: string;
  href: string;
  stacked: boolean;
}

const ITEMS: NavItem[] = [
  { key: 'chats', label: 'chats', name: 'Chats', href: '/threads', stacked: false },
  { key: 'inbox', label: 'inbox', name: 'Inbox', href: '/inbox', stacked: false },
  { key: 'pursuits', label: 'pursuits', name: 'Pursuits', href: '/pursuits', stacked: false },
  { key: 'memory', label: 'memory', name: 'Memory', href: '/memory', stacked: true },
  { key: 'settings', label: 'settings', name: 'Settings', href: '/settings', stacked: true },
];

function NavLink({
  label,
  current,
  signal,
  count,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  current: boolean;
  signal: boolean;
  count?: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const { c, space, type } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: current }}
      hitSlop={0}
      style={[styles.link, { gap: space.xs + space.xxs }]}
    >
      <Text
        variant="code"
        tone={current ? 'ink' : 'ink2'}
        style={current ? { fontFamily: type.monoStrong.fontFamily } : undefined}
      >
        {label}
      </Text>
      {signal ? <View style={{ width: MARK, height: MARK, backgroundColor: c.accent }} /> : null}
      {signal && count !== undefined ? (
        <Text variant="code" tone="accent">
          {count}
        </Text>
      ) : null}
      {current ? <View style={[styles.bar, { backgroundColor: c.accent }]} /> : null}
    </Pressable>
  );
}

export function PhoneNav({ current }: { current: PhoneDestination }) {
  const { space } = useTheme();
  const router = useRouter();
  const { unreadCount, runningPursuits } = useAppData();

  function describe(item: NavItem): { signal: boolean; count?: string; accessibilityLabel: string } {
    if (item.key === 'inbox' && unreadCount > 0) {
      return { signal: true, count: unreadLabel(unreadCount), accessibilityLabel: `Inbox, ${unreadCount} unread` };
    }
    if (item.key === 'pursuits' && runningPursuits > 0) {
      return { signal: true, accessibilityLabel: `Pursuits, ${runningLabel(runningPursuits)}` };
    }
    return { signal: false, accessibilityLabel: item.name };
  }

  return (
    <View>
      <View style={[styles.row, { paddingHorizontal: space.lg }]}>
        {ITEMS.map((item) => (
          <NavLink
            key={item.key}
            label={item.label}
            current={item.key === current}
            {...describe(item)}
            onPress={() => (item.stacked ? router.push(item.href) : router.navigate(item.href))}
          />
        ))}
      </View>
      <Rule />
    </View>
  );
}

export function PhoneHomeHeader({ current }: { current: PhoneDestination }) {
  const { space } = useTheme();
  const router = useRouter();
  return (
    <View>
      <ScreenHeader
        left={<Wordmark size={18} />}
        right={
          <View style={[styles.actions, { gap: space.md, paddingRight: space.sm }]}>
            <ApprovalsBadge />
            <Button label="New chat" variant="secondary" size="sm" onPress={() => router.push('/threads/new')} />
          </View>
        }
      />
      <PhoneNav current={current} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'stretch', justifyContent: 'space-between' },
  link: { flexDirection: 'row', alignItems: 'center', height: 44, position: 'relative' },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, height: BAR },
  actions: { flexDirection: 'row', alignItems: 'center' },
});
