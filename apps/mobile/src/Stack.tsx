import { createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SignInScreen } from './features/auth/SignInScreen';
import { HomeScreen } from './features/home/HomeScreen';
import { InboxItemScreen } from './features/inbox/InboxItemScreen';
import { MemoryFileScreen } from './features/memory/MemoryFileScreen';
import { MemoryHistoryScreen } from './features/memory/MemoryHistoryScreen';
import { NewMemoryFileScreen } from './features/memory/NewMemoryFileScreen';
import { PursuitScreen } from './features/pursuits/PursuitScreen';
import { AccountScreen } from './features/settings/AccountScreen';
import { AddModelScreen } from './features/settings/AddModelScreen';
import { IntegrationScreen, IntegrationsScreen } from './features/settings/IntegrationsScreens';
import { JobsScreen, NewJobScreen } from './features/settings/JobsScreens';
import { LicensesScreen } from './features/settings/LicensesScreen';
import { ModelsScreen } from './features/settings/ModelsScreen';
import { NotificationsScreen } from './features/settings/NotificationsScreen';
import { PursuitSettingsScreen } from './features/settings/PursuitSettingsScreen';
import { RunnerScreen, RunnersScreen } from './features/settings/RunnersScreens';
import { SecretScreen, SecretsScreen } from './features/settings/SecretsScreens';
import { TakeoverScreen } from './features/takeover/TakeoverScreen';
import { ModelPickerScreen } from './features/threads/ModelPickerScreen';
import { RunnerPickerScreen } from './features/threads/RunnerPickerScreen';
import { ThreadScreen } from './features/threads/ThreadScreen';
import { modalRoute, pageRoute, sheetRoute } from './lib/route-options';
import { useTheme } from './lib/theme';
import type { RootParamList } from './navigation';
import { createNotificationTaps } from './notifications/notification-taps';
import type { NotificationTarget } from './notifications/notification-target';
import { useNotificationTaps } from './notifications/push-client';
import { useSession } from './session';

const Stack = createNativeStackNavigator<RootParamList>();

export const navigationRef = createNavigationContainerRef<RootParamList>();

function openNotificationTarget(target: NotificationTarget): boolean {
  if (!navigationRef.isReady() || !navigationRef.getRootState()?.routeNames.includes('InboxItem')) {
    return false;
  }
  if (target.kind === 'item') {
    navigationRef.navigate('InboxItem', { itemId: target.itemId });
  } else {
    navigationRef.navigate('Home', { tab: 'inbox' });
  }
  return true;
}

export const notificationTaps = createNotificationTaps(openNotificationTarget);

export function NotificationRouter() {
  useNotificationTaps(notificationTaps.receive);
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
          <Stack.Screen name="Pursuit" component={PursuitScreen} options={pageRoute({ title: 'Pursuit' })} />
          <Stack.Screen name="MemoryFile" component={MemoryFileScreen} options={pageRoute({ title: 'Memory' })} />
          <Stack.Screen
            name="MemoryHistory"
            component={MemoryHistoryScreen}
            options={sheetRoute({ title: 'History', detents: [0.7, 1] })}
          />
          <Stack.Screen
            name="NewMemoryFile"
            component={NewMemoryFileScreen}
            options={sheetRoute({ title: 'New memory file', detents: [0.5, 1] })}
          />
          <Stack.Screen name="Account" component={AccountScreen} options={pageRoute({ title: 'Account' })} />
          <Stack.Screen
            name="Notifications"
            component={NotificationsScreen}
            options={pageRoute({ title: 'Notifications' })}
          />
          <Stack.Screen name="Models" component={ModelsScreen} options={pageRoute({ title: 'Models' })} />
          <Stack.Screen
            name="AddModel"
            component={AddModelScreen}
            options={sheetRoute({ title: 'Add a model', detents: [0.6, 1] })}
          />
          <Stack.Screen name="Runners" component={RunnersScreen} options={pageRoute({ title: 'Runners' })} />
          <Stack.Screen name="Runner" component={RunnerScreen} options={pageRoute({ title: 'Runner' })} />
          <Stack.Screen name="Secrets" component={SecretsScreen} options={pageRoute({ title: 'Secrets' })} />
          <Stack.Screen name="Secret" component={SecretScreen} options={pageRoute({ title: 'Secret' })} />
          <Stack.Screen
            name="Integrations"
            component={IntegrationsScreen}
            options={pageRoute({ title: 'Integrations' })}
          />
          <Stack.Screen
            name="Integration"
            component={IntegrationScreen}
            options={pageRoute({ title: 'Integration' })}
          />
          <Stack.Screen name="Jobs" component={JobsScreen} options={pageRoute({ title: 'Jobs' })} />
          <Stack.Screen
            name="NewJob"
            component={NewJobScreen}
            options={sheetRoute({ title: 'New job', detents: [1] })}
          />
          <Stack.Screen
            name="PursuitSettings"
            component={PursuitSettingsScreen}
            options={pageRoute({ title: 'Pursuits' })}
          />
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
