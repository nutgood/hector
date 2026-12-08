import { listApprovals } from '@hector/client/approvals-api';
import { clockTime, errorText } from '@hector/client/format';
import { hostOf } from '@hector/client/live-tools';
import {
  answerBody,
  answerSecretRequest,
  launchOAuth,
  listSecrets,
  type SecretValues,
  secretHandle,
  secretKindLabel,
  valueFields,
} from '@hector/client/secrets-api';
import type { ApprovalStatus, SecretField, SecretRequest } from '@hector/protocol';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText, AppTextInput } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Card, Pill, StatusLine } from '../../components/ui/Card';
import { Notice } from '../../components/ui/Notice';
import { useTheme } from '../../lib/theme';

const CONNECT_POLL_MS = 3000;
const CONNECT_POLL_TRIES = 200;

export interface SecureCardProps {
  approvalId: string;
  request: SecretRequest;
  status: ApprovalStatus;
  decidedAt: string | null;
  cancelling: boolean;
  onCancel: () => void;
  onSettled: (status: ApprovalStatus) => void;
}

function SecretInput({
  field,
  value,
  revealed,
  onChange,
  onToggle,
  onSubmit,
}: {
  field: SecretField;
  value: string;
  revealed: boolean;
  onChange: (value: string) => void;
  onToggle: () => void;
  onSubmit: () => void;
}) {
  const { c } = useTheme();
  return (
    <View style={styles.field}>
      <AppText textRole="footnote" weight="medium">
        {field.label}
      </AppText>
      <View>
        <AppTextInput
          mono
          value={value}
          onChangeText={onChange}
          secureTextEntry={field.secret && !revealed}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType="none"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={onSubmit}
          accessibilityLabel={field.label}
          style={field.secret ? styles.inputWithToggle : undefined}
        />
        {field.secret ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? `Hide ${field.label}` : `Show ${field.label}`}
            onPress={onToggle}
            hitSlop={8}
            style={styles.toggle}
          >
            <AppSymbol name={revealed ? 'eye.slash' : 'eye'} size={18} color={c.iconMuted} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function resolvedLabel(request: SecretRequest, status: ApprovalStatus): string {
  if (status === 'approved') {
    return request.kind === 'oauth' ? 'Connected · saved to vault' : 'Saved to vault';
  }
  return status === 'denied' ? 'Credential request cancelled' : 'Credential request expired';
}

export function SecureCard(props: SecureCardProps) {
  if (props.status !== 'pending') {
    const saved = props.status === 'approved';
    const label = resolvedLabel(props.request, props.status);
    return (
      <StatusLine
        icon={saved ? 'lock.shield' : 'xmark.circle'}
        label={saved ? `${label} as ${secretHandle(props.request.name)}` : label}
        tone={saved ? 'successForeground' : 'foregroundMuted'}
        trailing={props.decidedAt === null ? undefined : clockTime(props.decidedAt)}
      />
    );
  }
  return <PendingCard {...props} />;
}

function PendingCard({ approvalId, request, cancelling, onCancel, onSettled }: SecureCardProps) {
  const [values, setValues] = useState<SecretValues>({});
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replaces, setReplaces] = useState(false);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fields = valueFields(request.kind, request.fields);
  const handle = secretHandle(request.name);
  const oauth = request.kind === 'oauth';
  const providerHost = request.oauth === undefined ? null : hostOf(request.oauth.authorizeUrl);
  const tokenHost = request.oauth === undefined ? null : hostOf(request.oauth.tokenUrl);
  const tokenNote = tokenHost === null || tokenHost === providerHost ? '' : ` Hector then talks to ${tokenHost}.`;
  const body = answerBody(request, values);

  useEffect(() => {
    let live = true;
    listSecrets(api).then(
      (items) => {
        if (live) {
          setReplaces(items.some((item) => item.name === request.name && item.revokedAt === null));
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [request.name]);

  useEffect(
    () => () => {
      if (pollTimer.current !== null) {
        clearTimeout(pollTimer.current);
      }
    },
    [],
  );

  function watchConnect(attempt: number): void {
    pollTimer.current = setTimeout(() => {
      const retry = (): void => {
        if (attempt < CONNECT_POLL_TRIES) {
          watchConnect(attempt + 1);
        }
      };
      listApprovals(api).then((items) => {
        const found = items.find((item) => item.id === approvalId);
        if (found !== undefined && found.status !== 'pending') {
          onSettled(found.status);
        } else {
          retry();
        }
      }, retry);
    }, CONNECT_POLL_MS);
  }

  async function connect(): Promise<void> {
    setError(null);
    try {
      await launchOAuth(api, approvalId, '', {
        browserTab: false,
        desktop: false,
        openTab: (url) => Linking.openURL(url),
        openExternal: (url) => Linking.openURL(url),
        openAuthSession: (url) => WebBrowser.openAuthSessionAsync(url, null),
      });
      setConnecting(true);
      if (pollTimer.current !== null) {
        clearTimeout(pollTimer.current);
      }
      watchConnect(0);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function save(): Promise<void> {
    if (body === null || saving) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await answerSecretRequest(api, approvalId, body);
      setValues({});
      setRevealed(new Set());
      onSettled('approved');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  function toggle(name: string): void {
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(name)) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  }

  return (
    <Card alert accessibilityLabel={`Hector needs a credential · ${request.purpose}`}>
      <View style={styles.header}>
        <View style={styles.flex}>
          <StatusLine icon="key" label="Hector needs a credential" tone="warningForeground" />
        </View>
        <Pill label={secretKindLabel(request.kind)} />
      </View>
      <View style={styles.body}>
        <AppText textRole="headline" weight="bold">
          {request.purpose}
        </AppText>
        <AppText textRole="caption" mono tone="foregroundTertiary" selectable>
          {replaces ? `replaces ${handle}` : `saves as ${handle}`}
        </AppText>
      </View>
      <View style={styles.facts}>
        <AppText textRole="footnote" tone="foregroundMuted">
          {'Sent only to '}
          <AppText textRole="footnote" mono>
            {request.allowedHosts.join(', ')}
          </AppText>
        </AppText>
        {request.integration !== undefined ? (
          <AppText textRole="footnote" tone="foregroundMuted">
            {'Used by '}
            <AppText textRole="footnote" mono>
              {request.integration}
            </AppText>
          </AppText>
        ) : null}
        {request.helpUrl !== undefined ? (
          <AppText
            textRole="footnote"
            tone="primaryText"
            accessibilityRole="link"
            onPress={() => void Linking.openURL(request.helpUrl ?? '').catch(() => undefined)}
          >
            {`Help on ${hostOf(request.helpUrl)}`}
          </AppText>
        ) : null}
      </View>
      {oauth ? (
        <AppText textRole="footnote" tone="foregroundMuted">
          {connecting
            ? `Waiting for ${providerHost ?? 'the provider'}…`
            : `Connect opens ${providerHost ?? 'the provider'}. Sign in there and allow access; this card updates when you’re done.${tokenNote}`}
        </AppText>
      ) : (
        <View style={styles.fields}>
          {fields.map((field) => (
            <SecretInput
              key={field.name}
              field={field}
              value={values[field.name] ?? ''}
              revealed={revealed.has(field.name)}
              onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
              onToggle={() => toggle(field.name)}
              onSubmit={() => void save()}
            />
          ))}
          <AppText textRole="caption" tone="foregroundTertiary">
            {`Goes straight to the vault, never into the chat. Hector only ever sees ${handle}.`}
          </AppText>
        </View>
      )}
      {error !== null ? <Notice message={error} /> : null}
      <View style={styles.actions}>
        <Button
          label="Cancel"
          size="compact"
          loading={cancelling}
          disabled={saving}
          onPress={onCancel}
          style={styles.flex}
          fullWidth
        />
        {oauth ? (
          <Button
            label={connecting ? 'Open again' : 'Connect'}
            size="compact"
            tone={connecting ? 'secondary' : 'primary'}
            disabled={cancelling}
            onPress={() => void connect()}
            style={styles.flex}
            fullWidth
          />
        ) : (
          <Button
            label="Save to vault"
            size="compact"
            tone="primary"
            loading={saving}
            disabled={cancelling || body === null}
            onPress={() => void save()}
            style={styles.flex}
            fullWidth
          />
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  flex: { flex: 1, minWidth: 0 },
  body: { gap: 4 },
  facts: { gap: 4 },
  fields: { gap: 12 },
  field: { gap: 6 },
  inputWithToggle: { paddingRight: 44 },
  toggle: { position: 'absolute', right: 14, top: 0, bottom: 0, justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 2 },
});
