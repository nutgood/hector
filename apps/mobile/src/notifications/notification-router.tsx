import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useNotificationTaps } from './push-client';

export function NotificationRouter() {
  const router = useRouter();
  const open = useCallback((path: string) => router.push(path), [router]);
  useNotificationTaps(open);
  return null;
}
