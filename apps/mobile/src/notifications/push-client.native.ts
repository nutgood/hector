import type { Api } from '@hector/client/api';
import { registerPushTarget, removePushTargets } from '@hector/client/inbox-api';
import { inboxHref } from '@hector/client/inbox-format';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';
import { useEffect, useRef } from 'react';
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

function pathFromResponse(response: Notifications.NotificationResponse): string {
  const data: unknown = response.notification.request.content.data;
  const itemId = typeof data === 'object' && data !== null ? (data as { itemId?: unknown }).itemId : undefined;
  return typeof itemId === 'string' ? (inboxHref(`/inbox/${itemId}`) ?? '/inbox') : '/inbox';
}

export function useNotificationTaps(open: (path: string) => void): void {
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
    open(pathFromResponse(response));
  }, [response, open]);
}
