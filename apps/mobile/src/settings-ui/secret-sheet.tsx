import type { Secret } from '@hector/protocol';
import { Eye, EyeOff } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { dateTime, errorText } from '../chat-ui/format';
import {
  canRotateValue,
  lastUsedText,
  revokeSecret,
  rotateBody,
  secretKindLabel,
  updateSecret,
  valueFields,
} from '../secrets-api';
import { Badge, Button, IconButton, Sheet, Text, TextField, useIsWide, useTheme } from '../ui';
import { Detail } from './runner-sheets';

function valueNote(secret: Secret): string | null {
  if (secret.kind === 'oauth') {
    return `To reconnect, ask Hector to connect ${secret.name} again; it sends a new card.`;
  }
  if (secret.kind === 'fields') {
    return 'Field values are replaced when Hector asks for them again. Revoke to make it ask.';
  }
  return null;
}

export interface SecretSheetProps {
  secret: Secret | null;
  onDismiss: () => void;
  onChanged: (message: string) => void;
}

export function SecretSheet({ secret, onDismiss, onChanged }: SecretSheetProps) {
  const { space } = useTheme();
  const wide = useIsWide();
  const [value, setValue] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [hosts, setHosts] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<'save' | 'revoke' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue('');
    setRevealed(false);
    setConfirming(false);
    setError(null);
    setHosts(secret === null ? '' : secret.allowedHosts.join('\n'));
  }, [secret]);

  async function save(): Promise<void> {
    if (secret === null) {
      return;
    }
    const result = rotateBody(secret, value, hosts);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setBusy('save');
    setError(null);
    try {
      await updateSecret(api, secret.name, result.body);
      setValue('');
      onChanged(result.body.value === undefined ? `saved · ${secret.name} hosts` : `rotated · ${secret.name}`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(null);
    }
  }

  async function revoke(): Promise<void> {
    if (secret === null) {
      return;
    }
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setBusy('revoke');
    setError(null);
    try {
      await revokeSecret(api, secret.name);
      onChanged(`revoked · ${secret.name}`);
    } catch (cause) {
      setError(errorText(cause));
      setConfirming(false);
    } finally {
      setBusy(null);
    }
  }

  const saveButton = (
    <Button
      label="Save"
      loading={busy === 'save'}
      disabled={busy !== null}
      onPress={() => void save()}
      fill={!wide}
      style={wide ? styles.saveWide : undefined}
    />
  );
  const revokeButton = (
    <Button
      label={confirming ? 'Confirm revoke' : 'Revoke secret'}
      variant={confirming ? 'danger' : 'ghost-danger'}
      loading={busy === 'revoke'}
      disabled={busy !== null}
      onPress={() => void revoke()}
      style={wide || confirming ? undefined : styles.centered}
    />
  );
  const cancelButton = (
    <Button label="Cancel" variant="secondary" disabled={busy !== null} onPress={() => setConfirming(false)} />
  );
  const valueField = secret === null ? undefined : valueFields(secret.kind)[0];
  const note = secret === null ? null : valueNote(secret);

  return (
    <Sheet
      visible={secret !== null}
      onDismiss={onDismiss}
      title={secret === null ? 'Secret' : `${confirming ? 'Revoke' : 'Rotate'} · ${secret.handle}`}
      footer={
        confirming ? (
          <>
            {cancelButton}
            <View style={styles.flex} />
            {revokeButton}
          </>
        ) : wide ? (
          <>
            {revokeButton}
            <View style={styles.flex} />
            {saveButton}
          </>
        ) : (
          <View style={[styles.flex, { gap: space.sm }]}>
            {saveButton}
            {revokeButton}
          </View>
        )
      }
    >
      {secret !== null && confirming ? (
        <>
          <View style={{ gap: space.md }}>
            <Detail label="Name">
              <Text variant="mono">{secret.handle}</Text>
            </Detail>
            <Detail label="Kind">
              <Badge label={secretKindLabel(secret.kind)} />
            </Detail>
            <Detail label="Hosts">
              <Text variant="mono" tone={secret.allowedHosts.length > 0 ? 'ink' : 'ink3'}>
                {secret.allowedHosts.length > 0 ? secret.allowedHosts.join('\n') : 'no hosts'}
              </Text>
            </Detail>
            <Detail label="Used by">
              <Text variant="mono" tone={secret.integrations.length > 0 ? 'ink' : 'ink3'}>
                {secret.integrations.length > 0 ? secret.integrations.join(' · ') : 'no integration yet'}
              </Text>
            </Detail>
          </View>
          <Text variant="meta" tone="danger">
            {`This wipes the value now. Anything using ${secret.handle} stops working until Hector asks for it again.`}
          </Text>
          {error !== null ? (
            <Text variant="meta" tone="danger">
              {error}
            </Text>
          ) : null}
        </>
      ) : secret !== null ? (
        <>
          <View style={{ gap: space.md }}>
            <Detail label="Kind">
              <View style={[styles.row, { gap: space.sm }]}>
                <Badge label={secretKindLabel(secret.kind)} />
                {secret.needsReconnect ? <Badge label="reconnect" tone="danger" /> : null}
              </View>
            </Detail>
            <Detail label="Used by">
              <Text variant="mono" tone={secret.integrations.length > 0 ? 'ink' : 'ink3'}>
                {secret.integrations.length > 0 ? secret.integrations.join(' · ') : 'no integration yet'}
              </Text>
            </Detail>
            <Detail label="Last used">
              <Text variant="mono">{lastUsedText(secret.lastUsedAt, new Date())}</Text>
            </Detail>
            <Detail label={secret.rotatedAt === null ? 'Stored' : 'Rotated'}>
              <Text variant="mono">{dateTime(secret.rotatedAt ?? secret.createdAt)}</Text>
            </Detail>
          </View>
          {secret.needsReconnect ? (
            <Text variant="meta" tone="danger">
              The provider refused the stored token. Integrations using it fail until it is connected again.
            </Text>
          ) : null}
          {valueField !== undefined && canRotateValue(secret.kind) ? (
            <TextField
              label={`New ${valueField.label.toLowerCase()}`}
              value={value}
              onChangeText={setValue}
              mono
              secureTextEntry={!revealed}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              hint="Leave empty to keep the current value. Values are never shown again."
              accessory={
                <IconButton
                  icon={revealed ? EyeOff : Eye}
                  size={16}
                  accessibilityLabel={revealed ? 'Hide value' : 'Show value'}
                  onPress={() => setRevealed((current) => !current)}
                />
              }
            />
          ) : null}
          {note !== null ? (
            <Text variant="meta" tone="ink2">
              {note}
            </Text>
          ) : null}
          <TextField
            label="Allowed hosts"
            value={hosts}
            onChangeText={setHosts}
            mono
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            hint="One per line. The value is only ever sent to these hosts."
          />
          {error !== null ? (
            <Text variant="meta" tone="danger">
              {error}
            </Text>
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center' },
  saveWide: { minWidth: 160 },
  centered: { alignSelf: 'center' },
});
