import { createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useCallback } from 'react';
import { SignInScreen } from './features/auth/SignInScreen';
import { InboxItemScreen } from './features/destinations/InboxItemScreen';
import { HomeScreen } from './features/home/HomeScreen';
import { LicensesScreen } from './features/settings/LicensesScreen';
import { TakeoverScreen } from './features/takeover/TakeoverScreen';
import { ModelPickerScreen } from './features/threads/ModelPickerScreen';
import { RunnerPickerScreen } from './features/threads/RunnerPickerScreen';
import { ThreadScreen } from './features/threads/ThreadScreen';
import { modalRoute, pageRoute, sheetRoute } from './lib/route-options';
import { useTheme } from './lib/theme';
import type { RootParamList } from './navigation';
import type { NotificationTarget } from './notifications/notification-target';
import { useNotificationTaps } from './notifications/push-client';
import { useSession } from './session';

const Stack = createNativeStackNavigator<RootParamList>();

export const navigationRef = createNavigationContainerRef<RootParamList>();

export function NotificationRouter() {
  const open = useCallback((target: NotificationTarget) => {
    if (!navigationRef.isReady()) {
      return;
    }
    if (target.kind === 'item') {
      navigationRef.navigate('InboxItem', { itemId: target.itemId });
    } else {
      navigationRef.navigate('Home', { tab: 'inbox' });
    }
  }, []);
  useNotificationTaps(open);
  return null;
}

export function RootStack() {
  const { c } = useTheme();
  const { status } = useSession();
  return (
    <Stack.Navigator screenOptions={{ contentStyle: { backgroundColor: c.screen }, headerTintColor: c.foreground }}>
      {status === 'signedIn' ? (
        <>
          <Stack.Screen name="Home" component={HomeScreen} options={pageRoute({ root: true })} />
          <Stack.Screen name="Thread" component={ThreadScreen} options={pageRoute()} />
          <Stack.Screen name="InboxItem" component={InboxItemScreen} options={pageRoute({ title: 'Inbox' })} />
          <Stack.Screen name="Licenses" component={LicensesScreen} options={pageRoute({ title: 'Licenses' })} />
          <Stack.Screen
            name="ModelPicker"
            component={ModelPickerScreen}
            options={sheetRoute({ title: 'Model', detents: [0.6, 1] })}
          />
          <Stack.Screen
            name="RunnerPicker"
            component={RunnerPickerScreen}
            options={sheetRoute({ title: 'Runner', detents: [0.75, 1] })}
          />
          <Stack.Screen name="Takeover" component={TakeoverScreen} options={modalRoute({ title: 'Browser' })} />
        </>
      ) : (
        <Stack.Screen name="SignIn" component={SignInScreen} options={{ headerShown: false }} />
      )}
    </Stack.Navigator>
  );
}
