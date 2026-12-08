import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import {
  addDigestTime,
  cleanDraft,
  deviceTimezone,
  draftProblem,
  HEARTBEAT_STEPS,
  isTimezone,
  MAX_DIGEST_TIMES,
  MAX_PUSH_BUDGET,
  sameSettings,
  startingTimezone,
} from '@hector/client/notification-format';
import type { NotificationSettings } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { api } from '../../app-context';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { FormField, ThemedSwitch } from '../../components/ui/Form';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { NumberField } from '../../components/ui/NumberField';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { TimeRow } from '../../components/ui/TimeRow';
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
  unconfigured: 'Everything still reaches your inbox and digests.',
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
  const footer =
    state === 'unconfigured'
      ? note
      : `${note === undefined ? '' : `${note} `}Pushes carry no content. They say “Needs you” or “New in your inbox”; details load once you open Hector.`;
  return (
    <ListSection title="This iPhone" footer={footer}>
      <ListRow
        icon="bell.badge"
        label="Push notifications"
        description={state === null ? 'Checking…' : PUSH_STATUS[state]}
        accessory={
          busy ? (
            <ActivityIndicator />
          ) : state === 'unconfigured' ? undefined : (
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

const DIGEST_CANDIDATES = ['12:00', '08:00', '18:00', '20:00', '07:00', '10:00', '14:00', '16:00', '21:00'];

function freeDigestTime(times: string[]): string {
  return DIGEST_CANDIDATES.find((time) => !times.includes(time)) ?? '09:30';
}

function DigestTimes({
  times,
  openKey,
  onOpen,
  onChange,
}: {
  times: string[];
  openKey: string | null;
  onOpen: (key: string | null) => void;
  onChange: (times: string[]) => void;
}) {
  const { c } = useTheme();

  function replace(previous: string, next: string): void {
    if (next === previous || times.includes(next)) return;
    onChange(times.map((time) => (time === previous ? next : time)).sort());
    onOpen(`digest-${next}`);
  }

  function add(): void {
    const result = addDigestTime(times, freeDigestTime(times));
    if (result.error !== null) return;
    const added = result.times.find((time) => !times.includes(time));
    onChange(result.times);
    onOpen(added === undefined ? null : `digest-${added}`);
  }

  return (
    <ListSection
      title="Digests"
      footer={
        times.length >= MAX_DIGEST_TIMES
          ? `${MAX_DIGEST_TIMES} digest times is the most Hector sends.`
          : 'One list of unread items, sent at these times when there’s anything new.'
      }
    >
      {times.length === 0 ? (
        <ListRow label="No digest times" description="Items that don’t push wait quietly in the inbox." />
      ) : null}
      {times.map((time) => {
        const key = `digest-${time}`;
        return (
          <TimeRow
            key={key}
            icon="clock"
            label="Digest"
            value={time}
            open={openKey === key}
            onToggle={() => onOpen(openKey === key ? null : key)}
            onChange={(next) => replace(time, next)}
            trailing={
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove the ${time} digest`}
                onPress={() => {
                  onChange(times.filter((entry) => entry !== time));
                  if (openKey === key) onOpen(null);
                }}
                style={({ pressed }) => [styles.remove, { opacity: pressed ? 0.5 : 1 }]}
              >
                <AppSymbol name="minus.circle.fill" size={20} color={c.dangerForeground} />
              </Pressable>
            }
          />
        );
      })}
      {times.length < MAX_DIGEST_TIMES ? (
        <ListRow icon="plus.circle" label="Add a digest time" chevron={false} onPress={add} />
      ) : null}
    </ListSection>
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
  const [openTime, setOpenTime] = useState<string | null>(null);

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

  const toggleTime = (key: string): void => setOpenTime((current) => (current === key ? null : key));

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
          <ListSection title="Quiet hours" footer="Blockers wait, the rest go to the digest.">
            <ListRow
              icon="moon"
              label="Hold pushes overnight"
              accessory={
                <ThemedSwitch
                  value={draft.quietHours !== null}
                  accessibilityLabel="Quiet hours"
                  onValueChange={(on) => {
                    if (!on && draft.quietHours !== null) setLastQuiet(draft.quietHours);
                    setOpenTime(null);
                    update({ quietHours: on ? lastQuiet : null });
                  }}
                />
              }
            />
            {draft.quietHours !== null ? (
              <TimeRow
                label="From"
                value={draft.quietHours.start}
                open={openTime === 'quiet-start'}
                onToggle={() => toggleTime('quiet-start')}
                onChange={(start) => update({ quietHours: { ...(draft.quietHours ?? DEFAULT_QUIET), start } })}
              />
            ) : null}
            {draft.quietHours !== null ? (
              <TimeRow
                label="Until"
                value={draft.quietHours.end}
                open={openTime === 'quiet-end'}
                onToggle={() => toggleTime('quiet-end')}
                onChange={(end) => update({ quietHours: { ...(draft.quietHours ?? DEFAULT_QUIET), end } })}
              />
            ) : null}
          </ListSection>
          <DigestTimes
            times={draft.digestTimes}
            openKey={openTime}
            onOpen={setOpenTime}
            onChange={(digestTimes) => update({ digestTimes })}
          />
          <ListSection title="Limits">
            <ListRow
              icon="gauge.with.needle"
              label="Daily push budget"
              description="Timely pushes per day"
              accessory={
                <NumberField
                  label="Daily push budget"
                  value={draft.pushBudget}
                  min={0}
                  max={MAX_PUSH_BUDGET}
                  onValueChange={(pushBudget) => update({ pushBudget })}
                />
              }
            />
            <ListRow
              icon="heart.text.square"
              label="Heartbeat"
              description="How often Hector checks in"
              accessory={
                <NumberField
                  label="Heartbeat"
                  value={draft.heartbeatHours}
                  values={HEARTBEAT_STEPS}
                  formatValue={(hours) => (hours === 0 ? 'Off' : `${hours} h`)}
                  onValueChange={(heartbeatHours) => update({ heartbeatHours })}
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
  remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: 6 },
});
