import { runningLabel } from '@hector/client/pursuit-format';
import { usePathname, useRouter } from 'expo-router';
import { Settings } from 'lucide-react-native';
import { ScrollView, StyleSheet, View } from 'react-native';
import { UnreadCount } from '../inbox-ui/unread-mark';
import { RunningCount } from '../pursuits-ui/pursuit-marks';
import { Avatar, Button, IconButton, Index, IndexRow, Rule, Text, useTheme, Wordmark } from '../ui';
import { useAppData } from './app-data';
import { ApprovalsBadge } from './approvals-badge';
import { ThreadIndex } from './thread-index';

function selectedThreadId(pathname: string): string | null {
  const match = /^\/threads\/([^/]+)$/.exec(pathname);
  return match?.[1] ?? null;
}

export function Sidebar() {
  const { c, space, layout, border } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const { me, threads, threadsLoaded, unreadCount, runningPursuits } = useAppData();
  const inset = space.lg;

  return (
    <View
      style={[
        styles.root,
        {
          width: layout.sidebarWidth,
          borderRightWidth: border.hairline,
          borderRightColor: c.line,
          backgroundColor: c.bg,
        },
      ]}
    >
      <View style={{ paddingHorizontal: inset, paddingTop: space.xl, paddingBottom: space.xl, gap: space.xl }}>
        <Wordmark size={28} />
        <Button label="New chat" variant="secondary" arrow fill onPress={() => router.navigate('/threads')} />
      </View>
      <View style={{ paddingBottom: space.xl }}>
        <Index inset={inset}>
          <IndexRow
            title="Inbox"
            trailing={<UnreadCount count={unreadCount} />}
            dense
            selected={pathname.startsWith('/inbox')}
            onPress={() => router.navigate('/inbox')}
            accessibilityLabel={unreadCount > 0 ? `Inbox, ${unreadCount} unread` : 'Inbox'}
          />
          <IndexRow
            title="Pursuits"
            trailing={<RunningCount count={runningPursuits} />}
            dense
            selected={pathname.startsWith('/pursuits')}
            onPress={() => router.navigate('/pursuits')}
            accessibilityLabel={runningPursuits > 0 ? `Pursuits, ${runningLabel(runningPursuits)}` : 'Pursuits'}
          />
          <IndexRow
            title="Memory"
            meta="→"
            dense
            selected={pathname.startsWith('/memory')}
            onPress={() => router.navigate('/memory')}
          />
        </Index>
      </View>
      <ScrollView style={styles.flex} contentContainerStyle={{ paddingBottom: space.xl }}>
        {threadsLoaded && threads.length === 0 ? (
          <Text variant="meta" tone="ink3" style={{ paddingHorizontal: inset }}>
            No chats yet.
          </Text>
        ) : (
          <ThreadIndex
            threads={threads}
            selectedId={selectedThreadId(pathname)}
            onSelect={(id) => router.navigate(`/threads/${id}`)}
            inset={inset}
          />
        )}
      </ScrollView>
      <Rule />
      <View style={[styles.footer, { gap: space.md, paddingLeft: inset, paddingRight: space.sm, height: 72 }]}>
        <Avatar name={me?.displayName ?? '?'} size={36} />
        <View style={styles.flex}>
          <Text variant="bodyStrong" numberOfLines={1} style={styles.name}>
            {me?.displayName ?? ''}
          </Text>
          <Text variant="meta" tone="ink3">
            {me?.role ?? ''}
          </Text>
        </View>
        <ApprovalsBadge />
        <IconButton
          icon={Settings}
          accessibilityLabel="Settings"
          onPress={() => router.navigate('/settings')}
          tone={pathname.startsWith('/settings') ? 'accent' : 'default'}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { height: '100%' },
  flex: { flex: 1, minWidth: 0 },
  footer: { flexDirection: 'row', alignItems: 'center' },
  name: { fontSize: 15, lineHeight: 20 },
});
