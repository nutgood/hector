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
import { Card, CardEyebrow, Pill, StatusLine } from '../../components/ui/Card';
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
  const { c } = useTheme();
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

  const privacy = oauth
    ? `Hector keeps the token in the vault as ${handle}. It never enters the chat.${tokenNote}`
    : replaces
      ? `Replaces ${handle} in the vault. The value never enters the chat.`
      : `Goes straight to the vault as ${handle}. The value never enters the chat.`;
  const helpUrl = request.helpUrl;

  return (
    <Card alert accessibilityLabel={`Hector needs a credential · ${request.purpose}`}>
      <CardEyebrow label="Credential needed" trailing={<Pill label={secretKindLabel(request.kind)} />} />
      <View style={styles.body}>
        <AppText textRole="headline" weight="bold" selectable>
          {request.purpose}
        </AppText>
        <AppText textRole="footnote" tone="foregroundMuted" selectable>
          {'Sent only to '}
          <AppText textRole="footnote" mono>
            {request.allowedHosts.join(', ')}
          </AppText>
          {request.integration !== undefined ? (
            <>
              {' · used by '}
              <AppText textRole="footnote" mono>
                {request.integration}
              </AppText>
            </>
          ) : null}
        </AppText>
      </View>
      {helpUrl !== undefined ? (
        <Button
          label={`Open ${hostOf(helpUrl).replace(/^www\./, '')}`}
          fullWidth
          onPress={() => void Linking.openURL(helpUrl).catch(() => undefined)}
        />
      ) : null}
      {oauth ? (
        <AppText textRole="footnote" tone="foregroundMuted">
          {connecting
            ? `Waiting for ${providerHost ?? 'the provider'}…`
            : `Connect opens ${providerHost ?? 'the provider'}. Sign in there and allow access; this card updates when you’re done.`}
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
        </View>
      )}
      {error !== null ? <Notice message={error} /> : null}
      {oauth ? (
        <Button
          label={connecting ? 'Open again' : 'Connect'}
          tone={connecting ? 'secondary' : 'primary'}
          disabled={cancelling}
          onPress={() => void connect()}
          fullWidth
        />
      ) : (
        <Button
          label="Save to vault"
          tone="primary"
          loading={saving}
          disabled={cancelling || body === null}
          onPress={() => void save()}
          fullWidth
        />
      )}
      <View style={styles.footer}>
        <View style={styles.privacy}>
          <AppSymbol name="checkmark.shield" size={13} color={c.iconMuted} style={styles.privacyIcon} />
          <AppText textRole="label" tone="foregroundMuted" selectable style={styles.flex}>
            {privacy}
          </AppText>
        </View>
        <Button label="Decline" tone="text" loading={cancelling} disabled={saving} onPress={onCancel} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  body: { gap: 4 },
  fields: { gap: 12 },
  field: { gap: 6 },
  inputWithToggle: { paddingRight: 44 },
  toggle: {
    position: 'absolute',
    right: 4,
    top: 0,
    bottom: 0,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  privacy: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  privacyIcon: { marginTop: 2 },
});
