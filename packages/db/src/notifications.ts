import postgres from 'postgres';

export interface Notifications {
  notify(channel: string, payload: string): Promise<void>;
  listen(channel: string, onPayload: (payload: string) => void): Promise<void>;
  close(): Promise<void>;
}

export function createNotifications(url: string): Notifications {
  const client = postgres(url, { max: 1, onnotice: () => {} });
  return {
    async notify(channel, payload) {
      await client.notify(channel, payload);
    },
    async listen(channel, onPayload) {
      await client.listen(channel, onPayload);
    },
    close: () => client.end({ timeout: 5 }),
  };
}
