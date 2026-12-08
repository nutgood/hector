import { Redirect, Stack } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { AppDataProvider } from '../../src/chat-ui/app-data';
import { DesktopSync } from '../../src/chat-ui/desktop-sync';
import { Sidebar } from '../../src/chat-ui/sidebar';
import { NotificationRouter } from '../../src/notifications/notification-router';
import { useSignedIn } from '../../src/session';
import { ToastProvider, useIsWide, useTheme } from '../../src/ui';

export default function AppLayout() {
  const { c } = useTheme();
  const wide = useIsWide();
  const signedIn = useSignedIn();
  if (signedIn === null) {
    return <View style={[styles.flex, { backgroundColor: c.bg }]} />;
  }
  if (!signedIn) {
    return <Redirect href="/sign-in" />;
  }
  const stack = (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: wide ? 'none' : 'default',
        contentStyle: { backgroundColor: c.bg },
      }}
    />
  );
  return (
    <AppDataProvider>
      <NotificationRouter />
      <DesktopSync />
      {wide ? (
        <View style={[styles.row, { backgroundColor: c.bg }]}>
          <Sidebar />
          <View style={styles.flex}>
            <ToastProvider>{stack}</ToastProvider>
          </View>
        </View>
      ) : (
        stack
      )}
    </AppDataProvider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  row: { flex: 1, flexDirection: 'row' },
});
