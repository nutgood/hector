import { sameOriginBaseUrl } from '@hector/client/api';
import { listApprovals } from '@hector/client/approvals-api';
import { isDesktop, openExternal } from '@hector/client/desktop-bridge';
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
import { Eye, EyeOff } from 'lucide-react-native';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { Badge, Button, Ellipsis, IconButton, Pressable, StatusDot, Text, TextField, useIsWide, useTheme } from '../ui';

const CONNECT_POLL_MS = 3000;
const CONNECT_POLL_TRIES = 200;
const INPUT_MAX_WIDTH = 480;

export interface SecureCardProps {
  approvalId: string;
  request: SecretRequest;
  status: ApprovalStatus;
  decidedAt: string | null;
  cancelling: boolean;
  onCancel: () => void;
  onSettled: (status: ApprovalStatus) => void;
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  const { space } = useTheme();
  return (
    <View style={{ gap: space.xs }}>
      <Text variant="label" tone="ink3">
        {label}
      </Text>
      {children}
    </View>
  );
}

function SecretInput({
  field,
  value,
  revealed,
  onChange,
  onToggle,
  onSubmit,
  autoFocus,
}: {
  field: SecretField;
  value: string;
  revealed: boolean;
  onChange: (value: string) => void;
  onToggle: () => void;
  onSubmit: () => void;
  autoFocus: boolean;
}) {
  return (
    <TextField
      label={field.label}
      value={value}
      onChangeText={onChange}
      mono
      secureTextEntry={field.secret && !revealed}
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete="off"
      autoFocus={autoFocus}
      submitBehavior="blurAndSubmit"
      onSubmitEditing={onSubmit}
      accessory={
        field.secret ? (
          <IconButton
            icon={revealed ? EyeOff : Eye}
            size={16}
            accessibilityLabel={revealed ? `Hide ${field.label}` : `Show ${field.label}`}
            onPress={onToggle}
          />
        ) : undefined
      }
    />
  );
}

function ResolvedCard({ request, status, decidedAt }: Pick<SecureCardProps, 'request' | 'status' | 'decidedAt'>) {
  const { c, space, border } = useTheme();
  const time = decidedAt === null ? null : clockTime(decidedAt);
  const handle = secretHandle(request.name);
  const saved = status === 'approved';
  const label = saved
    ? request.kind === 'oauth'
      ? 'connected · saved to vault'
      : 'saved to vault'
    : status === 'denied'
      ? 'credential request cancelled'
      : 'credential request expired';
  return (
    <View
      accessibilityLabel={saved ? `${label} as ${handle}` : label}
      style={[
        styles.resolved,
        {
          gap: space.md,
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          borderWidth: border.hairline,
          borderColor: c.line,
        },
      ]}
    >
      <StatusDot label={label} tone={saved ? 'success' : 'ink3'} />
      {saved ? (
        <Text variant="meta" numberOfLines={1} selectable style={styles.shrink}>
          {handle}
        </Text>
      ) : null}
      <View style={styles.flex} />
      {time !== null ? (
        <Text variant="meta" tone="ink3">
          {time}
        </Text>
      ) : null}
    </View>
  );
}

export function SecureCard(props: SecureCardProps) {
  if (props.status !== 'pending') {
    return <ResolvedCard request={props.request} status={props.status} decidedAt={props.decidedAt} />;
  }
  return <PendingCard {...props} />;
}

function PendingCard({ approvalId, request, cancelling, onCancel, onSettled }: SecureCardProps) {
  const { c, space, border } = useTheme();
  const wide = useIsWide();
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
      listApprovals(api).then(
        (items) => {
          const found = items.find((item) => item.id === approvalId);
          if (found !== undefined && found.status !== 'pending') {
            onSettled(found.status);
          } else if (attempt < CONNECT_POLL_TRIES) {
            watchConnect(attempt + 1);
          }
        },
        () => {
          if (attempt < CONNECT_POLL_TRIES) {
            watchConnect(attempt + 1);
          }
        },
      );
    }, CONNECT_POLL_MS);
  }

  async function connect(): Promise<void> {
    setError(null);
    try {
      const browserTab = Platform.OS === 'web';
      await launchOAuth(api, approvalId, browserTab ? sameOriginBaseUrl() : '', {
        browserTab,
        desktop: browserTab && isDesktop(),
        openTab: (url) => Linking.openURL(url),
        openExternal,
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

  const busy = saving || cancelling;
  const primary = oauth ? (
    <Button
      label={connecting ? 'Open again' : 'Connect'}
      arrow
      size="sm"
      variant={connecting ? 'secondary' : 'primary'}
      disabled={cancelling}
      fill={!wide}
      style={wide ? styles.primary : styles.flex}
      onPress={() => void connect()}
    />
  ) : (
    <Button
      label="Save to vault"
      arrow
      size="sm"
      loading={saving}
      disabled={busy || body === null}
      fill={!wide}
      style={wide ? styles.primary : styles.flex}
      onPress={() => void save()}
    />
  );

  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel={`Hector needs a credential · ${request.purpose}`}
      style={[
        styles.card,
        {
          backgroundColor: c.surface,
          borderWidth: border.hairline,
          borderColor: c.line,
          borderTopWidth: 2,
          borderTopColor: c.accent,
        },
      ]}
    >
      <View style={{ padding: space.lg, gap: space.lg }}>
        <View style={{ gap: space.sm }}>
          <View style={[styles.row, { gap: space.sm }]}>
            <Text variant="label" tone="accent" style={styles.flex}>
              Hector needs a credential
            </Text>
            <Badge label={secretKindLabel(request.kind)} />
          </View>
          <Text variant="heading">{request.purpose}</Text>
          <Text variant="meta" tone="ink3" selectable>
            {replaces ? `replaces ${handle}` : `saves as ${handle}`}
          </Text>
        </View>

        <View style={[styles.details, { columnGap: wide ? space.xxl : space.xl, rowGap: space.md }]}>
          <Detail label="Sent only to">
            {request.allowedHosts.map((host) => (
              <Text key={host} variant="mono" selectable>
                {host}
              </Text>
            ))}
          </Detail>
          {request.integration !== undefined ? (
            <Detail label="Used by">
              <Text variant="mono">{request.integration}</Text>
            </Detail>
          ) : null}
          {request.helpUrl !== undefined ? (
            <Detail label="Help">
              <Pressable
                onPress={() => void Linking.openURL(request.helpUrl ?? '').catch(() => undefined)}
                accessibilityRole="link"
                accessibilityLabel={`Help on ${hostOf(request.helpUrl)}`}
              >
                <Text variant="mono" tone="accent" style={styles.link}>
                  {`${hostOf(request.helpUrl)} ↗`}
                </Text>
              </Pressable>
            </Detail>
          ) : null}
        </View>

        {oauth ? (
          <View style={{ gap: space.sm }}>
            <Text variant="small" tone="ink2">
              {`Connect opens ${providerHost ?? 'the provider'} in your browser. Sign in there and allow access; this card updates when you're done.${tokenNote}`}
            </Text>
            {connecting ? (
              <Text variant="meta" tone="ink3">
                {`waiting for ${providerHost ?? 'the provider'} `}
                <Ellipsis variant="meta" color={c.ink3} />
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={{ gap: space.md, maxWidth: wide ? INPUT_MAX_WIDTH : undefined }}>
            {fields.map((field, index) => (
              <SecretInput
                key={field.name}
                field={field}
                value={values[field.name] ?? ''}
                revealed={revealed.has(field.name)}
                onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
                onToggle={() => toggle(field.name)}
                onSubmit={() => void save()}
                autoFocus={wide && index === 0}
              />
            ))}
            <Text variant="meta" tone="ink3">
              {`Goes straight to the vault, never into the chat. Hector only ever sees ${handle}.`}
            </Text>
          </View>
        )}

        {error !== null ? (
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </View>
      <View style={[styles.row, { gap: space.sm, paddingHorizontal: space.lg, paddingBottom: space.lg }]}>
        {primary}
        <Button
          label="Cancel"
          size="sm"
          variant="secondary"
          loading={cancelling}
          disabled={busy}
          fill={!wide}
          style={wide ? styles.button : styles.flex}
          onPress={onCancel}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center' },
  details: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start' },
  resolved: { flexDirection: 'row', alignItems: 'center', width: '100%' },
  flex: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  primary: { minWidth: 160 },
  button: { minWidth: 112 },
  link: { textDecorationLine: 'underline' },
});
