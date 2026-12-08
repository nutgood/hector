import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import { errorText, ordinal } from '@hector/client/format';
import {
  addDigestTime,
  cleanDraft,
  deviceTimezone,
  draftProblem,
  HEARTBEAT_STEPS,
  heartbeatSummary,
  isTimezone,
  MAX_DIGEST_TIMES,
  MAX_PUSH_BUDGET,
  normalizeClock,
  sameSettings,
  startingTimezone,
  stepHeartbeat,
} from '@hector/client/notification-format';
import type { NotificationSettings } from '@hector/protocol';
import { X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { SettingsPage } from '../settings-ui/settings-page';
import {
  Button,
  Ellipsis,
  IconButton,
  Index,
  IndexRow,
  Section,
  Switch,
  Text,
  TextField,
  useTheme,
  useToast,
} from '../ui';
import { disablePush, enablePush, type PushState, pushState, pushTransportLabel } from './push-client';
import { Stepper } from './stepper';

const DEFAULT_QUIET = { start: '22:00', end: '07:00' };
const isWeb = Platform.OS === 'web';

const PUSH_STATUS: Record<PushState, string> = {
  on: `on · ${pushTransportLabel}`,
  off: 'off',
  denied: isWeb ? 'blocked in browser settings' : 'blocked in iOS settings',
  unconfigured: isWeb ? 'not configured on this server' : 'not configured in this build',
  unsupported: 'not supported here',
};

const PUSH_NOTES: Partial<Record<PushState, string>> = {
  denied: isWeb
    ? 'Notifications are blocked for this site. Allow them in the browser’s site settings, then come back.'
    : 'Notifications are off for Hector. Turn them on in Settings › Notifications › Hector.',
  unconfigured: isWeb
    ? 'Web Push needs VAPID keys on the server · ask the admin to set them in the chart'
    : 'push needs an EAS project id in app.json · set expo.extra.eas.projectId and rebuild',
  unsupported:
    'This browser can’t receive push notifications. Install Hector to the home screen or use another browser.',
};

function PushSection() {
  const { space } = useTheme();
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    pushState(api).then(setState, (cause: unknown) => setError(errorText(cause)));
  }, []);

  async function change(enable: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const next = enable ? await enablePush(api) : await disablePush(api);
      setState(next);
      if (next === 'on' || next === 'off') {
        toast(`notifications ${next} · this ${isWeb ? 'browser' : 'device'}`);
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const actionable = state === 'on' || state === 'off';
  const note = state === null ? undefined : PUSH_NOTES[state];

  return (
    <Section ordinal="01" label={isWeb ? 'This browser' : 'This device'}>
      <Index>
        <IndexRow
          title="Push notifications"
          description={state === null ? 'checking…' : PUSH_STATUS[state]}
          monoDescription
          trailing={
            actionable ? (
              state === 'on' ? (
                <Button
                  label="Disable"
                  variant="secondary"
                  size="sm"
                  loading={busy}
                  onPress={() => void change(false)}
                />
              ) : (
                <Button label="Enable notifications" size="sm" loading={busy} onPress={() => void change(true)} />
              )
            ) : undefined
          }
        />
      </Index>
      {note !== undefined ? (
        <Text variant="meta" tone="ink2">
          {note}
        </Text>
      ) : null}
      {error !== null ? (
        <Text variant="meta" tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Text variant="meta" tone="ink3" style={{ marginTop: -space.xs }}>
        Pushes carry no content. They say “Needs you” or “New in your inbox”; details load once you open Hector.
      </Text>
    </Section>
  );
}

function DigestTimes({ times, onChange }: { times: string[]; onChange: (times: string[]) => void }) {
  const { space, layout, border } = useTheme();
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  function add(): void {
    const result = addDigestTime(times, input);
    setError(result.error);
    if (result.error === null) {
      onChange(result.times);
      setInput('');
    }
  }

  return (
    <>
      {times.length === 0 ? (
        <Text variant="body" tone="ink2">
          No digest times. Items that don’t push wait quietly in the inbox.
        </Text>
      ) : (
        <Index>
          {times.map((time, index) => (
            <IndexRow
              key={time}
              id={ordinal(index)}
              title={time}
              monoTitle
              trailing={
                <View style={{ marginRight: -space.sm }}>
                  <IconButton
                    icon={X}
                    accessibilityLabel={`Remove ${time}`}
                    onPress={() => onChange(times.filter((entry) => entry !== time))}
                  />
                </View>
              }
            />
          ))}
        </Index>
      )}
      {times.length < MAX_DIGEST_TIMES ? (
        <View style={[styles.addRow, { gap: space.md }]}>
          <TextField
            placeholder="12:30"
            mono
            autoCapitalize="none"
            autoCorrect={false}
            value={input}
            onChangeText={(text) => {
              setInput(text);
              setError(null);
            }}
            onSubmitEditing={add}
            error={error}
            style={styles.flex}
          />
          <Button
            label="Add time"
            variant="secondary"
            disabled={input.trim().length === 0}
            onPress={add}
            style={{ height: layout.inputHeight - border.hairline * 2 }}
          />
        </View>
      ) : (
        <Text variant="meta" tone="ink3">
          {`${MAX_DIGEST_TIMES} digest times is the most Hector sends.`}
        </Text>
      )}
    </>
  );
}

function QuietHoursFields({
  quiet,
  onChange,
}: {
  quiet: { start: string; end: string };
  onChange: (quiet: { start: string; end: string }) => void;
}) {
  const { space } = useTheme();
  const problem = (value: string): string | null => (normalizeClock(value) === null ? 'Use HH:MM' : null);
  return (
    <View style={[styles.addRow, { gap: space.md }]}>
      <TextField
        label="From"
        mono
        value={quiet.start}
        onChangeText={(start) => onChange({ ...quiet, start })}
        error={problem(quiet.start)}
        style={styles.flex}
      />
      <TextField
        label="Until"
        mono
        value={quiet.end}
        onChangeText={(end) => onChange({ ...quiet, end })}
        error={problem(quiet.end)}
        style={styles.flex}
      />
    </View>
  );
}

export function NotificationsScreen() {
  const { space } = useTheme();
  const toast = useToast();
  const [saved, setSaved] = useState<NotificationSettings | null>(null);
  const [draft, setDraft] = useState<NotificationSettings | null>(null);
  const [detected, setDetected] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastQuiet, setLastQuiet] = useState(DEFAULT_QUIET);

  useEffect(() => {
    fetchUserSettings(api).then(
      (settings) => {
        const current = settings.notifications;
        const start = startingTimezone(current.timezone, deviceTimezone());
        setSaved(current);
        setDraft({ ...current, timezone: start.timezone });
        setDetected(start.detected);
        if (current.quietHours !== null) {
          setLastQuiet(current.quietHours);
        }
      },
      (cause: unknown) => setError(errorText(cause)),
    );
  }, []);

  function update(patch: Partial<NotificationSettings>): void {
    setDraft((current) => (current === null ? current : { ...current, ...patch }));
    setError(null);
  }

  async function save(): Promise<void> {
    if (draft === null) {
      return;
    }
    const clean = cleanDraft(draft);
    setSaving(true);
    setError(null);
    try {
      const result = await saveUserSettings(api, { notifications: clean });
      setSaved(result.notifications);
      setDraft(result.notifications);
      setDetected(false);
      toast('saved · notifications');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setSaving(false);
    }
  }

  const dirty = draft !== null && saved !== null && !sameSettings(draft, saved);
  const problem = draft === null ? null : draftProblem(draft);
  const heartbeatMax = HEARTBEAT_STEPS[HEARTBEAT_STEPS.length - 1] ?? 0;

  return (
    <SettingsPage
      title="Notifications"
      lede="Hector pushes only what needs you now. Everything else waits for a digest."
      backLabel="settings"
    >
      <PushSection />

      {draft === null ? (
        error === null ? (
          <Ellipsis variant="meta" />
        ) : (
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        )
      ) : (
        <>
          <Section ordinal="02" label="Time zone">
            <TextField
              mono
              autoCapitalize="none"
              autoCorrect={false}
              value={draft.timezone}
              onChangeText={(timezone) => update({ timezone })}
              error={isTimezone(draft.timezone) ? null : 'Not an IANA time zone · for example America/Toronto'}
              hint={
                detected
                  ? 'Detected from this device · saved with your next change'
                  : 'Quiet hours, digests and new jobs follow this clock'
              }
            />
          </Section>

          <Section ordinal="03" label="Quiet hours">
            <Index>
              <IndexRow
                title="Hold pushes overnight"
                description="Blockers wait, the rest go to the digest"
                trailing={
                  <Switch
                    value={draft.quietHours !== null}
                    accessibilityLabel="Quiet hours"
                    onValueChange={(on) => {
                      if (!on && draft.quietHours !== null) {
                        setLastQuiet(draft.quietHours);
                      }
                      update({ quietHours: on ? lastQuiet : null });
                    }}
                  />
                }
              />
            </Index>
            {draft.quietHours !== null ? (
              <QuietHoursFields quiet={draft.quietHours} onChange={(quietHours) => update({ quietHours })} />
            ) : null}
          </Section>

          <Section ordinal="04" label="Digests">
            <Text variant="body" tone="ink2">
              One list of unread items, sent at these times when there’s anything new.
            </Text>
            <DigestTimes times={draft.digestTimes} onChange={(digestTimes) => update({ digestTimes })} />
          </Section>

          <Section ordinal="05" label="Limits">
            <Index>
              <IndexRow
                title="Daily push budget"
                description="Timely pushes per day"
                trailing={
                  <Stepper
                    label="daily push budget"
                    value={String(draft.pushBudget)}
                    canDecrease={draft.pushBudget > 0}
                    canIncrease={draft.pushBudget < MAX_PUSH_BUDGET}
                    onStep={(direction) => update({ pushBudget: draft.pushBudget + direction })}
                  />
                }
              />
              <IndexRow
                title="Heartbeat"
                description="How often Hector checks in"
                trailing={
                  <Stepper
                    label="heartbeat interval"
                    value={heartbeatSummary(draft.heartbeatHours)}
                    canDecrease={draft.heartbeatHours > 0}
                    canIncrease={draft.heartbeatHours < heartbeatMax}
                    onStep={(direction) => update({ heartbeatHours: stepHeartbeat(draft.heartbeatHours, direction) })}
                  />
                }
              />
            </Index>
          </Section>

          <View style={{ gap: space.md }}>
            {error !== null ? (
              <Text variant="meta" tone="danger" accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
            <View style={[styles.addRow, { gap: space.md }]}>
              <Button
                label={dirty || detected ? 'Save changes' : 'Saved'}
                loading={saving}
                disabled={(!dirty && !detected) || problem !== null}
                onPress={() => void save()}
              />
              {dirty && saved !== null ? (
                <Button
                  label="Discard"
                  variant="ghost"
                  onPress={() => {
                    setDraft(saved);
                    setDetected(false);
                  }}
                />
              ) : null}
            </View>
          </View>
        </>
      )}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, width: 'auto' },
  addRow: { flexDirection: 'row', alignItems: 'flex-start' },
});
