import { dateTime, errorText } from '@hector/client/format';
import {
  canRotateValue,
  lastUsedText,
  listSecrets,
  revokeSecret,
  rotateBody,
  secretKindLabel,
  splitSecrets,
  updateSecret,
  valueFields,
} from '@hector/client/secrets-api';
import type { Secret } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Pressable } from 'react-native';
import { api } from '../../app-context';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Pill } from '../../components/ui/Card';
import { confirmDestructive } from '../../components/ui/confirm';
import { EmptyState } from '../../components/ui/EmptyState';
import { FactRow, FormField } from '../../components/ui/Form';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { useTheme } from '../../lib/theme';
import { useResource } from '../../lib/use-resource';
import type { RootParamList } from '../../navigation';

function kindTitle(secret: Secret): string {
  const label = secretKindLabel(secret.kind);
  return label === 'api key' ? 'API key' : label === 'oauth' ? 'OAuth' : label.charAt(0).toUpperCase() + label.slice(1);
}

type ListProps = NativeStackScreenProps<RootParamList, 'Secrets'>;

export function SecretsScreen({ navigation }: ListProps) {
  const secrets = useResource(() => listSecrets(api));
  const { active, revoked } = splitSecrets(secrets.data ?? []);
  const now = new Date();
  return (
    <ScreenScroll onRefresh={secrets.refresh} refreshing={secrets.refreshing}>
      <AppText tone="foregroundMuted">
        Credentials Hector keeps in the vault for your integrations. Values are write-only: you can replace or revoke
        them, never read them back.
      </AppText>
      {secrets.error !== null ? <Notice message={secrets.error} /> : null}
      {secrets.data === null && secrets.error === null ? <ActivityIndicator /> : null}
      {secrets.data !== null && active.length === 0 && revoked.length === 0 ? (
        <EmptyState
          icon="key"
          title="The vault is empty"
          detail="When a task needs a password, API key or account connection, Hector asks for it with a secure card in the chat. You never paste credentials into a message."
        />
      ) : null}
      {active.length > 0 ? (
        <ListSection title="Vault">
          {active.map((secret) => (
            <ListRow
              key={secret.name}
              icon="key"
              label={secret.name}
              mono
              description={`${kindTitle(secret)} · ${
                secret.integrations.length === 0 ? 'no integration' : secret.integrations.join(', ')
              } · ${lastUsedText(secret.lastUsedAt, now)}`}
              accessory={secret.needsReconnect ? <Pill label="Reconnect" tone="dangerForeground" /> : undefined}
              onPress={() => navigation.navigate('Secret', { name: secret.name })}
            />
          ))}
        </ListSection>
      ) : null}
      {revoked.length > 0 ? (
        <ListSection title="Revoked" footer="Values are wiped. The records stay for the audit log.">
          {revoked.map((secret) => (
            <ListRow
              key={secret.name}
              icon="key"
              label={secret.name}
              mono
              disabled
              description={`${kindTitle(secret)}${secret.revokedAt === null ? '' : ` · revoked ${dateTime(secret.revokedAt)}`}`}
            />
          ))}
        </ListSection>
      ) : null}
    </ScreenScroll>
  );
}

function valueNote(secret: Secret): string | null {
  if (secret.kind === 'oauth') return `To reconnect, ask Hector to connect ${secret.name} again; it sends a new card.`;
  if (secret.kind === 'fields')
    return 'Field values are replaced when Hector asks for them again. Revoke to make it ask.';
  return null;
}

type DetailProps = NativeStackScreenProps<RootParamList, 'Secret'>;

export function SecretScreen({ navigation, route }: DetailProps) {
  const { name } = route.params;
  const { c } = useTheme();
  const secrets = useResource(() => listSecrets(api));
  const secret = secrets.data?.find((entry) => entry.name === name) ?? null;
  const [value, setValue] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [hosts, setHosts] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const hostsText = hosts ?? secret?.allowedHosts.join('\n') ?? '';

  useLayoutEffect(() => {
    async function save(): Promise<void> {
      if (secret === null) return;
      const result = rotateBody(secret, value, hostsText);
      if ('error' in result) {
        setProblem(result.error);
        return;
      }
      setSaving(true);
      setProblem(null);
      try {
        await updateSecret(api, secret.name, result.body);
        toast.success(result.body.value === undefined ? 'Hosts saved' : 'Secret rotated', secret.name);
        setValue('');
        setHosts(null);
        await secrets.reload();
      } catch (cause) {
        setProblem(errorText(cause));
      } finally {
        setSaving(false);
      }
    }
    const dirty = value.trim().length > 0 || (hosts !== null && hosts !== secret?.allowedHosts.join('\n'));
    navigation.setOptions({
      title: name,
      headerRight: dirty
        ? () => <Button label="Save" tone="primary" size="compact" loading={saving} onPress={() => void save()} />
        : undefined,
    });
  }, [navigation, name, secret, value, hosts, hostsText, saving, secrets]);

  function revoke(): void {
    if (secret === null) return;
    confirmDestructive({
      title: `Revoke ${secret.handle}?`,
      message: `This wipes the value now. Anything using ${secret.handle} stops working until Hector asks for it again.`,
      confirmLabel: 'Revoke secret',
      onConfirm: () => {
        revokeSecret(api, secret.name).then(
          () => {
            toast.success('Secret revoked', secret.name);
            navigation.goBack();
          },
          (cause: unknown) => toast.error('Could not revoke the secret', errorText(cause)),
        );
      },
    });
  }

  if (secret === null) {
    return (
      <ScreenScroll>
        {secrets.data === null && secrets.error === null ? (
          <ActivityIndicator />
        ) : (
          <EmptyState icon="key" title="Secret not found" detail={secrets.error ?? 'It may have been removed.'} />
        )}
      </ScreenScroll>
    );
  }

  const field = valueFields(secret.kind)[0];
  const note = valueNote(secret);
  return (
    <ScreenScroll>
      <ListSection>
        <FactRow label="Handle" mono>
          {secret.handle}
        </FactRow>
        <FactRow label="Kind">{kindTitle(secret)}</FactRow>
        <FactRow label="Used by">
          {secret.integrations.length > 0 ? secret.integrations.join(' · ') : 'No integration yet'}
        </FactRow>
        <FactRow label="Last used">{lastUsedText(secret.lastUsedAt, new Date())}</FactRow>
        <FactRow label={secret.rotatedAt === null ? 'Stored' : 'Rotated'}>
          {dateTime(secret.rotatedAt ?? secret.createdAt)}
        </FactRow>
      </ListSection>
      {secret.needsReconnect ? (
        <Notice message="The provider refused the stored token. Integrations using it fail until it is connected again." />
      ) : null}
      {field !== undefined && canRotateValue(secret.kind) ? (
        <FormField
          label={`New ${field.label}`}
          value={value}
          onChangeText={(text) => {
            setValue(text);
            setProblem(null);
          }}
          mono
          secureTextEntry={!revealed}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType="none"
          hint="Leave empty to keep the current value. Values are never shown again."
          accessory={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={revealed ? 'Hide value' : 'Show value'}
              hitSlop={8}
              onPress={() => setRevealed((current) => !current)}
              style={{ padding: 8 }}
            >
              <AppSymbol name={revealed ? 'eye.slash' : 'eye'} size={18} color={c.iconMuted} />
            </Pressable>
          }
        />
      ) : null}
      {note !== null ? (
        <AppText textRole="footnote" tone="foregroundMuted">
          {note}
        </AppText>
      ) : null}
      <FormField
        label="Allowed hosts"
        value={hostsText}
        onChangeText={(text) => {
          setHosts(text);
          setProblem(null);
        }}
        mono
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        hint="One per line. The value is only ever sent to these hosts."
        error={problem}
      />
      <ListSection>
        <ListRow icon="xmark.octagon" label="Revoke secret" tone="danger" chevron={false} onPress={revoke} />
      </ListSection>
    </ScreenScroll>
  );
}
