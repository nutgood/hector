import type {
  AddPasskeyOptionsRequest,
  AddPasskeyVerifyRequest,
  Device,
  Passkey,
  RegenerateRecoveryCodesRequest,
  RenamePasskeyRequest,
  UpdateMeRequest,
  User,
  WebAuthnJson,
} from '@hector/protocol';
import {
  AddPasskeyOptionsResponse,
  DeviceList,
  MeResponse,
  PasskeyList,
  PasskeyResponse,
  RecoveryCodesResponse,
} from '@hector/protocol';
import type { Api } from './api';

export function updateDisplayName(client: Api, displayName: string): Promise<User> {
  const body: UpdateMeRequest = { displayName };
  return client.request('/me', 'PATCH', MeResponse, body).then((data) => data.user);
}

export function listDevices(client: Api): Promise<Device[]> {
  return client.request('/me/devices', 'GET', DeviceList).then((data) => data.items);
}

export function revokeDevice(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/me/devices/${encodeURIComponent(id)}`, 'DELETE');
}

export function listPasskeys(client: Api): Promise<Passkey[]> {
  return client.request('/me/passkeys', 'GET', PasskeyList).then((data) => data.items);
}

export function renamePasskey(client: Api, id: string, name: string): Promise<Passkey> {
  const body: RenamePasskeyRequest = { name };
  return client
    .request(`/me/passkeys/${encodeURIComponent(id)}`, 'PATCH', PasskeyResponse, body)
    .then((data) => data.passkey);
}

export function deletePasskey(client: Api, id: string): Promise<void> {
  return client.requestVoid(`/me/passkeys/${encodeURIComponent(id)}`, 'DELETE');
}

export function passkeyOptions(client: Api): Promise<{ challengeId: string; options: WebAuthnJson }> {
  const body: AddPasskeyOptionsRequest = {};
  return client.request('/me/passkeys/options', 'POST', AddPasskeyOptionsResponse, body);
}

export function verifyPasskey(client: Api, body: AddPasskeyVerifyRequest): Promise<Passkey> {
  return client.request('/me/passkeys/verify', 'POST', PasskeyResponse, body).then((data) => data.passkey);
}

export function regenerateRecoveryCodes(client: Api): Promise<string[]> {
  const body: RegenerateRecoveryCodesRequest = {};
  return client.request('/me/recovery-codes', 'POST', RecoveryCodesResponse, body).then((data) => data.recoveryCodes);
}

export function activeDevices(devices: Device[]): Device[] {
  return devices
    .filter((device) => device.revokedAt === null)
    .sort((a, b) => {
      if (a.current !== b.current) return a.current ? -1 : 1;
      return b.lastSeenAt.localeCompare(a.lastSeenAt);
    });
}

export async function revokeOtherDevices(client: Api, devices: Device[]): Promise<number> {
  const others = activeDevices(devices).filter((device) => !device.current);
  await Promise.all(others.map((device) => revokeDevice(client, device.id)));
  return others.length;
}

const CLIENT_LABELS: Record<Device['client'], string> = {
  web: 'Browser',
  native: 'App',
  cli: 'Command line',
};

export function deviceClientLabel(client: Device['client']): string {
  return CLIENT_LABELS[client];
}

export function recoveryCodesText(codes: string[]): string {
  return `${codes.join('\n')}\n`;
}
