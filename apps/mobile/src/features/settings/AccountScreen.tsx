import {
  activeDevices,
  deletePasskey,
  deviceClientLabel,
  listDevices,
  listPasskeys,
  renamePasskey,
  revokeDevice,
  revokeOtherDevices,
  updateDisplayName,
} from '@hector/client/account-api';
import { errorText, timeAgo } from '@hector/client/format';
import type { Device, Passkey } from '@hector/protocol';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { api, currentServerUrl } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Pill } from '../../components/ui/Card';
import { confirmDestructive, promptText, showActions } from '../../components/ui/confirm';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { useResource } from '../../lib/use-resource';
import { useSession } from '../../session';
import { hostOf } from './host';
import { Avatar } from './SettingsPane';

function deviceIcon(device: Device) {
  if (device.client === 'native') return 'iphone' as const;
  return device.client === 'cli' ? ('terminal' as const) : ('laptopcomputer' as const);
}

export function AccountScreen() {
  const { user, refresh, signOut } = useSession();
  const devices = useResource(() => listDevices(api));
  const passkeys = useResource(() => listPasskeys(api));
  const now = new Date();
  const active = activeDevices(devices.data ?? []);
  const keys = passkeys.data ?? [];

  function rename(): void {
    if (user === null) return;
    promptText('Display name', 'How Hector and your household see you.', user.displayName, (name) => {
      if (name.length === 0 || name === user.displayName) return;
      updateDisplayName(api, name).then(
        () => {
          toast.success('Name saved');
          void refresh();
        },
        (cause: unknown) => toast.error('Could not rename you', errorText(cause)),
      );
    });
  }

  function deviceActions(device: Device): void {
    showActions(device.name, [
      {
        label: 'Sign out this device',
        destructive: true,
        onPress: () =>
          confirmDestructive({
            title: `Sign out ${device.name}?`,
            message: 'It has to sign in again with a passkey before it can use Hector.',
            confirmLabel: 'Sign out device',
            onConfirm: () => {
              revokeDevice(api, device.id).then(
                () => {
                  toast.success('Device signed out', device.name);
                  void devices.reload();
                },
                (cause: unknown) => toast.error('Could not sign out the device', errorText(cause)),
              );
            },
          }),
      },
    ]);
  }

  function signOutEverywhere(): void {
    confirmDestructive({
      title: 'Sign out everywhere?',
      message: 'Every device signed in to your account is signed out, including this one.',
      confirmLabel: 'Sign out everywhere',
      onConfirm: () => {
        revokeOtherDevices(api, devices.data ?? [])
          .then(() => signOut())
          .catch((cause: unknown) => toast.error('Could not sign out everywhere', errorText(cause)));
      },
    });
  }

  function passkeyActions(passkey: Passkey): void {
    showActions(passkey.name, [
      {
        label: 'Rename',
        onPress: () =>
          promptText(
            'Rename passkey',
            'A name that tells you which device or password manager holds it.',
            passkey.name,
            (name) => {
              if (name.length === 0 || name === passkey.name) return;
              renamePasskey(api, passkey.id, name).then(
                () => void passkeys.reload(),
                (cause: unknown) => toast.error('Could not rename the passkey', errorText(cause)),
              );
            },
          ),
      },
      ...(keys.length > 1
        ? [
            {
              label: 'Delete',
              destructive: true,
              onPress: () =>
                confirmDestructive({
                  title: `Delete ${passkey.name}?`,
                  message: 'You can no longer sign in with it. Keep at least one passkey or your recovery codes.',
                  confirmLabel: 'Delete passkey',
                  onConfirm: () => {
                    deletePasskey(api, passkey.id).then(
                      () => void passkeys.reload(),
                      (cause: unknown) => toast.error('Could not delete the passkey', errorText(cause)),
                    );
                  },
                }),
            },
          ]
        : []),
    ]);
  }

  return (
    <ScreenScroll
      onRefresh={() => {
        devices.refresh();
        passkeys.refresh();
      }}
      refreshing={devices.refreshing || passkeys.refreshing}
    >
      <View style={styles.profile}>
        <Avatar name={user?.displayName ?? '?'} size={64} />
        <AppText textRole="title" weight="bold">
          {user?.displayName ?? 'Signed in'}
        </AppText>
        <AppText textRole="footnote" tone="foregroundMuted">
          {hostOf(currentServerUrl())}
        </AppText>
      </View>
      <ListSection title="Profile">
        <ListRow icon="person" label="Display name" detail={user?.displayName} onPress={rename} />
        <ListRow icon="envelope" label="Email" detail={user?.email ?? 'None on file'} />
        <ListRow
          icon="person.badge.shield.checkmark"
          label="Role"
          accessory={
            <Pill
              label={user?.role === 'admin' ? 'Admin' : 'Member'}
              tone={user?.role === 'admin' ? 'primaryText' : 'foregroundMuted'}
            />
          }
        />
      </ListSection>
      <ListSection title="Devices" footer="Browsers and apps signed in to your account. Tap one to sign it out.">
        {devices.data === null ? (
          devices.error === null ? (
            <ActivityIndicator style={styles.rowLoading} />
          ) : (
            <ListRow label={devices.error} tone="danger" />
          )
        ) : (
          active.map((device) => (
            <ListRow
              key={device.id}
              icon={deviceIcon(device)}
              label={device.name}
              description={`${deviceClientLabel(device.client)} · active ${timeAgo(device.lastSeenAt, now)} · ${device.lastSeenIp}`}
              accessory={device.current ? <Pill label="This device" tone="successForeground" /> : undefined}
              chevron={false}
              onPress={device.current ? undefined : () => deviceActions(device)}
            />
          ))
        )}
        {devices.data !== null ? (
          <ListRow
            icon="rectangle.portrait.and.arrow.right"
            label="Sign out everywhere"
            tone="danger"
            chevron={false}
            onPress={signOutEverywhere}
          />
        ) : null}
      </ListSection>
      <ListSection
        title="Passkeys"
        footer="Hector has no passwords. Add a passkey from Hector on the web: Settings › General › Passkeys."
      >
        {passkeys.data === null ? (
          passkeys.error === null ? (
            <ActivityIndicator style={styles.rowLoading} />
          ) : (
            <ListRow label={passkeys.error} tone="danger" />
          )
        ) : keys.length === 0 ? (
          <ListRow label="No passkeys yet" />
        ) : (
          keys.map((passkey) => (
            <ListRow
              key={passkey.id}
              icon="person.badge.key"
              label={passkey.name}
              description={`Added ${timeAgo(passkey.createdAt, now)} · ${
                passkey.lastUsedAt === null ? 'never used' : `last used ${timeAgo(passkey.lastUsedAt, now)}`
              }`}
              accessory={passkey.backedUp ? <Pill label="Synced" /> : undefined}
              chevron={false}
              onPress={() => passkeyActions(passkey)}
            />
          ))
        )}
      </ListSection>
      {devices.error !== null && devices.data !== null ? <Notice message={devices.error} /> : null}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  profile: { alignItems: 'center', gap: 6, paddingVertical: 8 },
  rowLoading: { paddingVertical: 18 },
});
