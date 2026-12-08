import { fetchUserSettings, saveUserSettings } from '@hector/client/approvals-api';
import {
  addDigestTime,
  deviceTimezone,
  HEARTBEAT_STEPS,
  isTimezone,
  MAX_PUSH_BUDGET,
  normalizeClock,
} from '@hector/client/notification-format';
import type { NotificationSettings, NotificationSettingsInput } from '@hector/protocol';
import { PlusIcon, XIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, notifyError, notifySuccess } from '~/lib/notify';
import { disablePush, enablePush, type PushState, pushState } from '~/push';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '../ui/select';
import { Spinner } from '../ui/spinner';
import { Switch } from '../ui/switch';
import { CommitInput, SettingsNumber } from './controls';
import {
  SettingsLoadingRows,
  SettingsNotice,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  StatusDot,
} from './SettingsLayout';

const DEFAULT_QUIET = { start: '22:00', end: '07:00' };

const PUSH_STATUS: Record<PushState, { label: string; tone: 'success' | 'muted' | 'warning' | 'error' }> = {
  on: { label: 'On for this browser', tone: 'success' },
  off: { label: 'Off for this browser', tone: 'muted' },
  denied: { label: 'Blocked in browser settings', tone: 'error' },
  unconfigured: { label: 'Not configured on this server', tone: 'warning' },
  unsupported: { label: 'Not supported in this browser', tone: 'warning' },
};

const PUSH_NOTES: Partial<Record<PushState, string>> = {
  denied: 'Notifications are blocked for this site. Allow them in the browser’s site settings, then come back.',
  unconfigured: 'Web Push needs VAPID keys on the server. Ask your admin to set them.',
  unsupported:
    'This browser can’t receive push notifications. Install Hector to the home screen or use another browser.',
};

function heartbeatLabel(hours: number): string {
  if (hours === 0) return 'Off';
  return hours === 1 ? 'Every hour' : `Every ${hours} hours`;
}

function PushSection() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    pushState(api).then(setState, () => setState('unsupported'));
  }, []);
  const change = async (enable: boolean) => {
    setBusy(true);
    try {
      const next = enable ? await enablePush(api) : await disablePush(api);
      setState(next);
      if (next === 'on') notifySuccess('Notifications on', 'This browser will get pushes from Hector.');
    } catch (cause) {
      notifyError('Could not change notifications', cause);
    } finally {
      setBusy(false);
    }
  };
  const status = state === null ? null : PUSH_STATUS[state];
  const note = state === null ? undefined : PUSH_NOTES[state];
  return (
    <SettingsSection title="This browser">
      <SettingsRow
        title="Push notifications"
        description="Hector pushes only what needs you now. Everything else waits for a digest."
        status={status === null ? 'Checking…' : <StatusDot tone={status.tone} label={status.label} />}
        control={
          state === 'on' ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void change(false)}>
              {busy ? <Spinner size="sm" /> : null}
              Turn off
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={busy || state === null || state === 'unsupported' || state === 'unconfigured'}
              onClick={() => void change(true)}
            >
              {busy ? <Spinner size="sm" /> : null}
              Enable web push
            </Button>
          )
        }
      >
        {note === undefined ? null : <SettingsNotice tone="warning">{note}</SettingsNotice>}
      </SettingsRow>
    </SettingsSection>
  );
}

function TimeInput({ value, label, onCommit }: { value: string; label: string; onCommit: (value: string) => void }) {
  return (
    <Input
      type="time"
      aria-label={label}
      value={value}
      className="w-34 tabular-nums"
      onChange={(event) => {
        const next = normalizeClock(event.currentTarget.value);
        if (next !== null && next !== value) onCommit(next);
      }}
    />
  );
}

function DigestTimes({ times, onChange }: { times: string[]; onChange: (times: string[]) => void }) {
  const [adding, setAdding] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    const result = addDigestTime(times, adding);
    setError(result.error);
    if (result.error === null) {
      onChange(result.times);
      setAdding('');
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {times.length === 0 ? (
          <span className="text-xs text-muted-foreground">No digests. Non-urgent items wait in the inbox.</span>
        ) : null}
        {times.map((time) => (
          <span
            key={time}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border/70 bg-background ps-2.5 pe-1 font-mono text-xs tabular-nums dark:bg-input/32"
          >
            {time}
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={`Remove ${time}`}
              onClick={() => onChange(times.filter((entry) => entry !== time))}
            >
              <XIcon />
            </Button>
          </span>
        ))}
        <form
          className="inline-flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <Input
            type="time"
            aria-label="New digest time"
            value={adding}
            size="sm"
            className="w-32 tabular-nums"
            onChange={(event) => setAdding(event.currentTarget.value)}
          />
          <Button type="submit" size="xs" variant="ghost" disabled={adding.length === 0}>
            <PlusIcon />
            Add
          </Button>
        </form>
      </div>
      {error === null ? null : <p className="text-xs text-destructive-foreground">{error}</p>}
    </div>
  );
}

export function NotificationsSettings() {
  const settings = useResource(() => fetchUserSettings(api), []);
  const current = settings.data?.notifications ?? null;
  const [lastQuiet, setLastQuiet] = useState(DEFAULT_QUIET);
  const browserZone = deviceTimezone();

  const save = (patch: NotificationSettingsInput, done?: string) =>
    void attempt('Could not save notifications', async () => {
      settings.setData(await saveUserSettings(api, { notifications: patch }));
      if (done !== undefined) notifySuccess(done);
    });

  const setQuiet = (quiet: NotificationSettings['quietHours']) => {
    if (quiet !== null) setLastQuiet(quiet);
    save({ quietHours: quiet });
  };

  return (
    <SettingsPageContainer>
      <PushSection />
      {current === null ? (
        <SettingsLoadingRows rows={4} />
      ) : (
        <>
          <SettingsSection title="Schedule">
            <SettingsRow
              title="Time zone"
              description="Quiet hours, digests and the heartbeat follow it."
              control={
                <CommitInput
                  label="Time zone"
                  value={current.timezone}
                  className="font-mono sm:w-52"
                  onCommit={(timezone) => {
                    if (isTimezone(timezone)) save({ timezone }, 'Time zone saved');
                    else notifyError('Unknown time zone', `${timezone} is not an IANA time zone, like Europe/Paris.`);
                  }}
                />
              }
            >
              {current.timezone !== browserZone ? (
                <SettingsNotice
                  action={
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => save({ timezone: browserZone }, 'Time zone saved')}
                    >
                      Use {browserZone}
                    </Button>
                  }
                >
                  This browser is in {browserZone}.
                </SettingsNotice>
              ) : null}
            </SettingsRow>
            <SettingsRow
              title="Quiet hours"
              description="Pushes wait overnight. Blockers go out when quiet hours end, the rest go to the digest."
              control={
                <>
                  {current.quietHours === null ? null : (
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <TimeInput
                        label="Quiet hours start"
                        value={current.quietHours.start}
                        onCommit={(start) => setQuiet({ start, end: current.quietHours?.end ?? DEFAULT_QUIET.end })}
                      />
                      to
                      <TimeInput
                        label="Quiet hours end"
                        value={current.quietHours.end}
                        onCommit={(end) => setQuiet({ start: current.quietHours?.start ?? DEFAULT_QUIET.start, end })}
                      />
                    </span>
                  )}
                  <Switch
                    aria-label="Quiet hours"
                    checked={current.quietHours !== null}
                    onCheckedChange={(on) => setQuiet(on ? lastQuiet : null)}
                  />
                </>
              }
            />
            <SettingsRow title="Digest times" description="A short list of what came in since the last digest.">
              <DigestTimes times={current.digestTimes} onChange={(digestTimes) => save({ digestTimes })} />
            </SettingsRow>
          </SettingsSection>
          <SettingsSection title="Limits">
            <SettingsRow
              title="Daily push budget"
              description="Timely pushes per day. Blockers always come through."
              control={
                <SettingsNumber
                  label="Daily push budget"
                  value={current.pushBudget}
                  min={0}
                  max={MAX_PUSH_BUDGET}
                  onCommit={(pushBudget) => save({ pushBudget })}
                />
              }
            />
            <SettingsRow
              title="Heartbeat"
              description="How often Hector checks in on its own to look for things worth telling you."
              control={
                <Select
                  value={String(current.heartbeatHours)}
                  onValueChange={(value) => save({ heartbeatHours: Number(value) })}
                >
                  <SelectTrigger size="sm" className="w-full sm:w-40" aria-label="Heartbeat">
                    <SelectValue>{heartbeatLabel(current.heartbeatHours)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {[...new Set([...HEARTBEAT_STEPS, current.heartbeatHours])]
                      .sort((a, b) => a - b)
                      .map((hours) => (
                        <SelectItem hideIndicator key={hours} value={String(hours)}>
                          {heartbeatLabel(hours)}
                        </SelectItem>
                      ))}
                  </SelectPopup>
                </Select>
              }
            />
          </SettingsSection>
        </>
      )}
    </SettingsPageContainer>
  );
}
