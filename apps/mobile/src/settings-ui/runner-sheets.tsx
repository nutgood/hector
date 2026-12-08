import type { Runner } from '@hector/protocol';
import { type ReactNode, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, savedServerUrl } from '../app-context';
import { errorText } from '../chat-ui/format';
import {
  approvePairing,
  formatUserCode,
  isCompleteUserCode,
  listRunners,
  newRunners,
  revokeRunner,
  runnerCode,
  updateRunner,
} from '../runners-api';
import { Badge, Button, Sheet, StatusDot, Switch, Text, TextField, useIsWide, useTheme } from '../ui';
import { lastSeenText, platformText, serverOrigin } from './runner-format';

function CodeBlock({ value }: { value: string }) {
  const { c, space, border } = useTheme();
  return (
    <View
      style={{
        backgroundColor: c.sunken,
        borderWidth: border.hairline,
        borderColor: c.line,
        paddingHorizontal: space.md,
        paddingVertical: space.sm + 2,
      }}
    >
      <Text variant="code" selectable>
        <Text variant="code" tone="ink3">
          {'$ '}
        </Text>
        {value}
      </Text>
    </View>
  );
}

export function Detail({ label, children }: { label: string; children: ReactNode }) {
  const { space } = useTheme();
  const wide = useIsWide();
  return (
    <View style={[wide ? styles.detailRow : undefined, { gap: wide ? space.lg : space.xs }]}>
      <Text variant="label" tone="ink3" style={wide ? styles.detailLabel : undefined}>
        {label}
      </Text>
      <View style={styles.flex}>{children}</View>
    </View>
  );
}

export function RunnerBadges({ runner, mine }: { runner: Runner; mine: boolean }) {
  const { space } = useTheme();
  return (
    <View style={[styles.row, { gap: space.xs + 2 }]}>
      <Badge label={runner.kind} />
      {runner.sharedWithHousehold || !mine ? <Badge label="shared" tone="accent" /> : null}
    </View>
  );
}

export interface RunnerDetailSheetProps {
  runner: Runner | null;
  mine: boolean;
  onDismiss: () => void;
  onChanged: (message: string) => void;
}

export function RunnerDetailSheet({ runner, mine, onDismiss, onChanged }: RunnerDetailSheetProps) {
  const { space } = useTheme();
  const wide = useIsWide();
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<'save' | 'revoke' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (runner !== null) {
      setName(runner.name);
      setShared(runner.sharedWithHousehold);
      setConfirming(false);
      setError(null);
    }
  }, [runner]);

  async function save(): Promise<void> {
    if (runner === null) {
      return;
    }
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError('Name is required.');
      return;
    }
    setBusy('save');
    setError(null);
    try {
      await updateRunner(api, runner.id, { name: trimmed, sharedWithHousehold: shared });
      onChanged(`saved · ${trimmed}`);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(null);
    }
  }

  async function revoke(): Promise<void> {
    if (runner === null) {
      return;
    }
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setBusy('revoke');
    setError(null);
    try {
      await revokeRunner(api, runner.id);
      onChanged(`revoked · ${runner.name}`);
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
      onPress={() => void save()}
      fill={!wide}
      style={wide ? styles.saveWide : undefined}
    />
  );
  const revokeButton = (
    <Button
      label={confirming ? 'Confirm revoke' : 'Revoke runner'}
      variant={confirming ? 'danger' : 'ghost-danger'}
      loading={busy === 'revoke'}
      onPress={() => void revoke()}
      style={wide ? undefined : styles.centered}
    />
  );

  return (
    <Sheet
      visible={runner !== null}
      onDismiss={onDismiss}
      title={runner === null ? 'Runner' : `${runnerCode(runner)} · ${runner.name}`}
      footer={
        mine ? (
          wide ? (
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
        ) : undefined
      }
    >
      {runner !== null ? (
        <>
          <View style={{ gap: space.md }}>
            <Detail label="Status">
              <View style={[styles.row, { gap: space.md }]}>
                <StatusDot label={runner.online ? 'online' : 'offline'} tone={runner.online ? 'success' : 'ink3'} />
                <Text variant="meta" tone="ink3">
                  {lastSeenText(runner, new Date())}
                </Text>
              </View>
            </Detail>
            <Detail label="Kind">
              <RunnerBadges runner={runner} mine={mine} />
            </Detail>
            <Detail label="Platform">
              <Text variant="mono">{platformText(runner)}</Text>
            </Detail>
            <Detail label="Tools">
              <Text variant="mono">{runner.capabilities.length > 0 ? runner.capabilities.join(' · ') : 'none'}</Text>
            </Detail>
            <Detail label="Allowed dirs">
              {runner.allowedDirs.length > 0 ? (
                runner.allowedDirs.map((dir) => (
                  <Text key={dir} variant="mono" selectable>
                    {dir}
                  </Text>
                ))
              ) : (
                <Text variant="mono" tone="ink3">
                  reported when the runner connects
                </Text>
              )}
            </Detail>
          </View>
          {mine ? (
            <>
              <TextField label="Name" value={name} onChangeText={setName} autoCorrect={false} />
              <View style={[styles.row, { gap: space.lg }]}>
                <View style={styles.flex}>
                  <Text variant="monoStrong">Share with household</Text>
                  <Text variant="meta" tone="ink3">
                    Members can pick it in their chats. Only you can change it.
                  </Text>
                </View>
                <Switch value={shared} onValueChange={setShared} accessibilityLabel="Share with household" />
              </View>
              {confirming ? (
                <Text variant="meta" tone="danger">
                  The device loses access at once. Pair it again to bring it back.
                </Text>
              ) : null}
            </>
          ) : (
            <Text variant="body" tone="ink2">
              Shared with you by its owner. Only they can rename or revoke it.
            </Text>
          )}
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

export interface PairSheetProps {
  visible: boolean;
  onDismiss: () => void;
  onPaired: () => void;
}

export function PairSheet({ visible, onDismiss, onPaired }: PairSheetProps) {
  const { space } = useTheme();
  const wide = useIsWide();
  const [origin, setOrigin] = useState(serverOrigin());
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paired, setPaired] = useState<Runner | 'unknown' | null>(null);

  useEffect(() => {
    if (typeof location === 'undefined') {
      savedServerUrl().then(
        (url) => {
          if (url.length > 0) {
            setOrigin(url);
          }
        },
        () => undefined,
      );
    }
  }, []);

  useEffect(() => {
    if (visible) {
      setCode('');
      setName('');
      setError(null);
      setPaired(null);
    }
  }, [visible]);

  async function approve(): Promise<void> {
    if (!isCompleteUserCode(code)) {
      setError('Enter the 8-character code the device shows.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const before = await listRunners(api);
      await approvePairing(api, formatUserCode(code), name);
      const added = newRunners(before, await listRunners(api));
      setPaired(added[0] ?? 'unknown');
      onPaired();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const done = paired !== null;
  const footer = done ? (
    <>
      {wide ? <View style={styles.flex} /> : null}
      <Button label="Done" onPress={onDismiss} fill={!wide} style={wide ? styles.saveWide : styles.flex} />
    </>
  ) : (
    <>
      {wide ? <View style={styles.flex} /> : null}
      <Button
        label="Approve"
        arrow
        loading={busy}
        disabled={!isCompleteUserCode(code)}
        onPress={() => void approve()}
        fill={!wide}
        style={wide ? styles.saveWide : styles.flex}
      />
    </>
  );

  return (
    <Sheet visible={visible} onDismiss={onDismiss} title="Pair a device" footer={footer}>
      {done ? (
        <View style={{ gap: space.lg }}>
          <Text variant="label" tone="success">
            Paired
          </Text>
          {paired === 'unknown' ? (
            <Text variant="body">The device is approved. It shows up in the list once it connects.</Text>
          ) : (
            <View style={{ gap: space.sm }}>
              <Text variant="heading">{paired.name}</Text>
              <Text variant="meta" tone="ink3">
                {`${runnerCode(paired)} · ${paired.platform} · ${paired.capabilities.join(' · ') || 'no tools'}`}
              </Text>
              <Text variant="body" tone="ink2">
                The device picks up its token within a few seconds. Keep it running in the background with:
              </Text>
              <CodeBlock value="hector runner install" />
            </View>
          )}
        </View>
      ) : (
        <>
          <View style={{ gap: space.sm }}>
            <Text variant="label" tone="ink3">
              01 · On the device
            </Text>
            <Text variant="body" tone="ink2">
              Install the hector CLI, then start pairing. It prints a code.
            </Text>
            <CodeBlock value={`hector pair ${origin}`} />
          </View>
          <View style={{ gap: space.sm }}>
            <Text variant="label" tone="ink3">
              02 · Here
            </Text>
            <TextField
              label="Code"
              placeholder="ABCD-EFGH"
              mono
              autoCapitalize="characters"
              autoCorrect={false}
              value={code}
              onChangeText={(text) => {
                setCode(formatUserCode(text));
                setError(null);
              }}
              error={error}
              onSubmitEditing={() => void approve()}
            />
            <TextField
              label="Name"
              placeholder="Keep the name the device sent"
              autoCorrect={false}
              value={name}
              onChangeText={setName}
            />
          </View>
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  detailRow: { flexDirection: 'row', alignItems: 'flex-start' },
  detailLabel: { width: 120, paddingTop: 4 },
  saveWide: { minWidth: 160 },
  centered: { alignSelf: 'center' },
});
