import type { Api } from '@hector/client/api';
import { registerPushTarget, removePushTargets } from '@hector/client/inbox-api';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';
import { useEffect, useRef } from 'react';
import { type NotificationTarget, notificationTarget } from './notification-target';
import { easProjectId } from './push-project';

export type PushState = 'unsupported' | 'unconfigured' | 'denied' | 'off' | 'on';

export const pushTransportLabel = 'Expo push';

const ENABLED_KEY = 'hector.pushEnabled';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

export async function pushState(_client: Api): Promise<PushState> {
  if (easProjectId(Constants) === undefined) {
    return 'unconfigured';
  }
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && !permission.canAskAgain) {
    return 'denied';
  }
  return permission.granted && (await getItemAsync(ENABLED_KEY)) === '1' ? 'on' : 'off';
}

export async function enablePush(client: Api): Promise<PushState> {
  const projectId = easProjectId(Constants);
  if (projectId === undefined) {
    return 'unconfigured';
  }
  const permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) {
    return 'denied';
  }
  const token = await Notifications.getExpoPushTokenAsync({ projectId });
  await registerPushTarget(client, { kind: 'expo', token: token.data });
  await setItemAsync(ENABLED_KEY, '1');
  return 'on';
}

export async function disablePush(client: Api): Promise<PushState> {
  await removePushTargets(client);
  await deleteItemAsync(ENABLED_KEY);
  return 'off';
}

export function useNotificationTaps(open: (target: NotificationTarget) => void): void {
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (response === null || response === undefined) {
      return;
    }
    const id = response.notification.request.identifier;
    if (handled.current === id) {
      return;
    }
    handled.current = id;
    open(notificationTarget(response.notification.request.content.data));
  }, [response, open]);
}
