import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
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
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { FormField, Stepper, ThemedSwitch } from '../../components/ui/Form';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { useTheme } from '../../lib/theme';
import type { RootParamList } from '../../navigation';
import { disablePush, enablePush, type PushState, pushState } from '../../notifications/push-client';

const DEFAULT_QUIET = { start: '22:00', end: '07:00' };

const PUSH_STATUS: Record<PushState, string> = {
  on: 'On for this iPhone',
  off: 'Off for this iPhone',
  denied: 'Blocked in iOS Settings',
  unconfigured: 'Not available in this build',
  unsupported: 'Not supported here',
};

const PUSH_NOTES: Partial<Record<PushState, string>> = {
  denied: 'Notifications are off for Hector. Turn them on in Settings › Notifications › Hector, then come back.',
  unconfigured:
    'This build has no EAS project id, so iOS can’t give it a push token. Set expo.extra.eas.projectId in app.json (eas init) and rebuild.',
};

function PushSection() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    pushState(api).then(setState, (cause: unknown) => toast.error('Could not read push state', errorText(cause)));
  }, []);

  async function change(enable: boolean): Promise<void> {
    setBusy(true);
    try {
      const next = enable ? await enablePush(api) : await disablePush(api);
      setState(next);
      if (next === 'on' || next === 'off') toast.success(`Notifications ${next} for this iPhone`);
    } catch (cause) {
      toast.error('Could not change notifications', errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const actionable = state === 'on' || state === 'off';
  const note = state === null ? undefined : PUSH_NOTES[state];
  return (
    <ListSection
      title="This iPhone"
      footer={`${note === undefined ? '' : `${note} `}Pushes carry no content. They say “Needs you” or “New in your inbox”; details load once you open Hector.`}
    >
      <ListRow
        icon="bell.badge"
        label="Push notifications"
        description={state === null ? 'Checking…' : PUSH_STATUS[state]}
        accessory={
          busy ? (
            <ActivityIndicator />
          ) : (
            <ThemedSwitch
              value={state === 'on'}
              disabled={!actionable}
              onValueChange={(value) => void change(value)}
              accessibilityLabel="Push notifications"
            />
          )
        }
      />
    </ListSection>
  );
}

function DigestTimes({ times, onChange }: { times: string[]; onChange: (times: string[]) => void }) {
  const { c } = useTheme();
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
      <ListSection title="Digests" footer="One list of unread items, sent at these times when there’s anything new.">
        {times.length === 0 ? (
          <ListRow label="No digest times" description="Items that don’t push wait quietly in the inbox." />
        ) : (
          times.map((time) => (
            <ListRow
              key={time}
              icon="clock"
              label={time}
              mono
              accessory={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${time}`}
                  hitSlop={8}
                  onPress={() => onChange(times.filter((entry) => entry !== time))}
                >
                  <AppSymbol name="minus.circle.fill" size={20} color={c.dangerForeground} />
                </Pressable>
              }
            />
          ))
        )}
      </ListSection>
      {times.length < MAX_DIGEST_TIMES ? (
        <View style={styles.addRow}>
          <View style={styles.flex}>
            <FormField
              label="Add a time"
              placeholder="12:30"
              mono
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="numbers-and-punctuation"
              value={input}
              onChangeText={(text) => {
                setInput(text);
                setError(null);
              }}
              onSubmitEditing={add}
              error={error}
            />
          </View>
          <Button label="Add" disabled={input.trim().length === 0} onPress={add} style={styles.addButton} />
        </View>
      ) : (
        <AppText textRole="footnote" tone="foregroundMuted">
          {`${MAX_DIGEST_TIMES} digest times is the most Hector sends.`}
        </AppText>
      )}
    </>
  );
}

type Props = NativeStackScreenProps<RootParamList, 'Notifications'>;

export function NotificationsScreen({ navigation }: Props) {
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
        if (current.quietHours !== null) setLastQuiet(current.quietHours);
      },
      (cause: unknown) => setError(errorText(cause)),
    );
  }, []);

  function update(patch: Partial<NotificationSettings>): void {
    setDraft((current) => (current === null ? current : { ...current, ...patch }));
  }

  const dirty = draft !== null && saved !== null && !sameSettings(draft, saved);
  const problem = draft === null ? null : draftProblem(draft);

  useLayoutEffect(() => {
    async function save(): Promise<void> {
      if (draft === null) return;
      setSaving(true);
      try {
        const result = await saveUserSettings(api, { notifications: cleanDraft(draft) });
        setSaved(result.notifications);
        setDraft(result.notifications);
        setDetected(false);
        toast.success('Notifications saved');
      } catch (cause) {
        toast.error('Could not save', errorText(cause));
      } finally {
        setSaving(false);
      }
    }
    navigation.setOptions({
      headerRight:
        dirty || detected
          ? () => (
              <Button
                label="Save"
                tone="primary"
                size="compact"
                loading={saving}
                disabled={problem !== null}
                onPress={() => void save()}
              />
            )
          : undefined,
    });
  }, [navigation, dirty, detected, saving, problem, draft]);

  const heartbeatMax = HEARTBEAT_STEPS[HEARTBEAT_STEPS.length - 1] ?? 0;
  const clockProblem = (value: string): string | null => (normalizeClock(value) === null ? 'Use HH:MM' : null);

  return (
    <ScreenScroll>
      <AppText tone="foregroundMuted">
        Hector pushes only what needs you now. Everything else waits for a digest.
      </AppText>
      <PushSection />
      {draft === null ? (
        error === null ? (
          <ActivityIndicator />
        ) : (
          <Notice message={error} />
        )
      ) : (
        <>
          <FormField
            label="Time zone"
            mono
            autoCapitalize="none"
            autoCorrect={false}
            value={draft.timezone}
            onChangeText={(timezone) => update({ timezone })}
            error={isTimezone(draft.timezone) ? null : 'Not an IANA time zone, for example America/Toronto'}
            hint={
              detected
                ? 'Detected from this iPhone. Saved with your next change.'
                : 'Quiet hours, digests and new jobs follow this clock.'
            }
          />
          <ListSection title="Quiet hours">
            <ListRow
              icon="moon"
              label="Hold pushes overnight"
              description="Blockers wait, the rest go to the digest"
              accessory={
                <ThemedSwitch
                  value={draft.quietHours !== null}
                  accessibilityLabel="Quiet hours"
                  onValueChange={(on) => {
                    if (!on && draft.quietHours !== null) setLastQuiet(draft.quietHours);
                    update({ quietHours: on ? lastQuiet : null });
                  }}
                />
              }
            />
          </ListSection>
          {draft.quietHours !== null ? (
            <View style={styles.addRow}>
              <View style={styles.flex}>
                <FormField
                  label="From"
                  mono
                  keyboardType="numbers-and-punctuation"
                  value={draft.quietHours.start}
                  onChangeText={(start) => update({ quietHours: { ...(draft.quietHours ?? DEFAULT_QUIET), start } })}
                  error={clockProblem(draft.quietHours.start)}
                />
              </View>
              <View style={styles.flex}>
                <FormField
                  label="Until"
                  mono
                  keyboardType="numbers-and-punctuation"
                  value={draft.quietHours.end}
                  onChangeText={(end) => update({ quietHours: { ...(draft.quietHours ?? DEFAULT_QUIET), end } })}
                  error={clockProblem(draft.quietHours.end)}
                />
              </View>
            </View>
          ) : null}
          <DigestTimes times={draft.digestTimes} onChange={(digestTimes) => update({ digestTimes })} />
          <ListSection title="Limits">
            <ListRow
              icon="gauge.with.needle"
              label="Daily push budget"
              description="Timely pushes per day"
              accessory={
                <Stepper
                  label="daily push budget"
                  value={String(draft.pushBudget)}
                  canDecrease={draft.pushBudget > 0}
                  canIncrease={draft.pushBudget < MAX_PUSH_BUDGET}
                  onStep={(direction) => update({ pushBudget: draft.pushBudget + direction })}
                />
              }
            />
            <ListRow
              icon="heart.text.square"
              label="Heartbeat"
              description="How often Hector checks in"
              accessory={
                <Stepper
                  label="heartbeat interval"
                  value={heartbeatSummary(draft.heartbeatHours)}
                  canDecrease={draft.heartbeatHours > 0}
                  canIncrease={draft.heartbeatHours < heartbeatMax}
                  onStep={(direction) => update({ heartbeatHours: stepHeartbeat(draft.heartbeatHours, direction) })}
                />
              }
            />
          </ListSection>
          {dirty && saved !== null ? (
            <Button
              label="Discard changes"
              tone="text"
              onPress={() => {
                setDraft(saved);
                setDetected(false);
              }}
            />
          ) : null}
        </>
      )}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  addRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  addButton: { marginTop: 25, minHeight: 54 },
});
