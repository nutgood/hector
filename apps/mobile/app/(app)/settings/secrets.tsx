import type { Secret } from '@hector/protocol';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../../../src/app-context';
import { dateTime, errorText, ordinal } from '../../../src/chat-ui/format';
import { lastUsedText, listSecrets, secretKindLabel, splitSecrets } from '../../../src/secrets-api';
import { SecretSheet } from '../../../src/settings-ui/secret-sheet';
import { SettingsPage } from '../../../src/settings-ui/settings-page';
import {
  Badge,
  Ellipsis,
  EmptyState,
  Index,
  IndexRow,
  Section,
  Text,
  useIsWide,
  useTheme,
  useToast,
} from '../../../src/ui';

function unbroken(text: string): string {
  return text.replace(/ /g, '\u00a0');
}

function usedBy(secret: Secret, wide: boolean): string {
  if (secret.integrations.length === 0) {
    return 'no integration';
  }
  const names = secret.integrations.join(', ');
  return wide ? `used by ${names}` : names;
}

function SecretRow({ secret, index, onPress }: { secret: Secret; index: number; onPress: () => void }) {
  const { space } = useTheme();
  const wide = useIsWide();
  const now = new Date();
  const kind = secretKindLabel(secret.kind);
  const summary = `${kind} · ${usedBy(secret, wide)} · ${unbroken(lastUsedText(secret.lastUsedAt, now))}`;
  const rotate = (
    <Text variant="meta" tone="ink2">
      {wide ? 'Rotate →' : '→'}
    </Text>
  );
  return (
    <IndexRow
      id={ordinal(index)}
      title={secret.name}
      monoTitle
      description={secret.allowedHosts.join(' · ')}
      monoDescription
      detail={summary}
      onPress={onPress}
      accessibilityLabel={`${secret.name}, ${kind}${secret.needsReconnect ? ', needs reconnect' : ''}`}
      trailing={
        <View style={[styles.trailing, { gap: space.sm }]}>
          {secret.needsReconnect ? <Badge label="reconnect" tone="danger" /> : null}
          {rotate}
        </View>
      }
    />
  );
}

function RevokedRow({ secret, index }: { secret: Secret; index: number }) {
  return (
    <IndexRow
      id={ordinal(index)}
      title={secret.name}
      monoTitle
      titleTone="ink3"
      description={`${secretKindLabel(secret.kind)} · ${secret.allowedHosts.join(' · ')}`}
      monoDescription
      meta={secret.revokedAt === null ? undefined : `revoked ${dateTime(secret.revokedAt)}`}
    />
  );
}

export default function SecretsScreen() {
  const { space } = useTheme();
  const toast = useToast();
  const [secrets, setSecrets] = useState<Secret[] | null>(null);
  const [selected, setSelected] = useState<Secret | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    try {
      setSecrets(await listSecrets(api));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
      setSecrets((current) => current ?? []);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const { active, revoked } = splitSecrets(secrets ?? []);

  return (
    <SettingsPage
      title="Secrets"
      lede="Credentials Hector keeps in the vault for your integrations. Values are write-only: you can replace or revoke them, never read them back."
      backLabel="settings"
    >
      {secrets === null ? (
        <Ellipsis variant="meta" />
      ) : active.length === 0 && revoked.length === 0 ? (
        <EmptyState
          label="No secrets"
          title="The vault is empty."
          body="When a task needs a password, API key or account connection, Hector asks for it with a secure card in the chat. You never paste credentials into a message."
        />
      ) : (
        <Section ordinal="01" label="Vault">
          {active.length === 0 ? (
            <Text variant="body" tone="ink2">
              Nothing stored right now. Hector asks again when it needs a credential.
            </Text>
          ) : (
            <Index>
              {active.map((secret, index) => (
                <SecretRow key={secret.name} secret={secret} index={index} onPress={() => setSelected(secret)} />
              ))}
            </Index>
          )}
        </Section>
      )}
      {revoked.length > 0 ? (
        <Section ordinal="02" label="Revoked">
          <Text variant="meta" tone="ink2">
            Values are wiped. The records stay for the audit log.
          </Text>
          <Index>
            {revoked.map((secret, index) => (
              <RevokedRow key={secret.name} secret={secret} index={index} />
            ))}
          </Index>
        </Section>
      ) : null}
      {error !== null ? (
        <Text variant="meta" tone="danger" style={{ marginTop: -space.xl }}>
          {error}
        </Text>
      ) : null}

      <SecretSheet
        secret={selected}
        onDismiss={() => setSelected(null)}
        onChanged={(message) => {
          setSelected(null);
          toast(message);
          void reload();
        }}
      />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  trailing: { alignItems: 'flex-end' },
});
