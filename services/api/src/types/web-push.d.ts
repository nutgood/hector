declare module 'web-push' {
  export interface PushSubscription {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }

  export interface RequestOptions {
    vapidDetails: { subject: string; publicKey: string; privateKey: string };
    TTL?: number;
    urgency?: 'very-low' | 'low' | 'normal' | 'high';
  }

  export interface RequestDetails {
    method: string;
    endpoint: string;
    headers: Record<string, string | number>;
    body: Uint8Array | null;
  }

  export function generateRequestDetails(
    subscription: PushSubscription,
    payload: string,
    options: RequestOptions,
  ): RequestDetails;

  export function generateVAPIDKeys(): { publicKey: string; privateKey: string };
}
