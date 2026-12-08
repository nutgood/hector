import { fetchUserSettings } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import {
  blankJobDraft,
  cronOfTimeSchedule,
  draftField,
  HOURLY_SCHEDULE,
  JOB_KIND_NOTES,
  type JobDraft,
  jobDraftProblems,
  jobDraftRequest,
  REPEAT_CHOICES,
  type ScheduleMode,
  scheduleModeOf,
  schedulePreview,
  timeScheduleOf,
  watchPreview,
} from '@hector/client/job-draft';
import {
  createJob,
  deleteJob,
  type FieldErrors,
  fieldErrors,
  listJobs,
  patchJob,
  runJobNow,
} from '@hector/client/jobs-api';
import { deviceTimezone } from '@hector/client/notification-format';
import {
  describeCron,
  everyText,
  jobSummary,
  MIN_WATCH_MINUTES,
  parseEveryMinutes,
  sortJobs,
} from '@hector/client/schedule-format';
import type { Job } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { confirmDestructive, showActions } from '../../components/ui/confirm';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormField, ThemedSwitch } from '../../components/ui/Form';
import { HeaderButton } from '../../components/ui/HeaderButton';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { NumberField } from '../../components/ui/NumberField';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { useSheetHeader } from '../../components/ui/SheetHeader';
import { TimeRow } from '../../components/ui/TimeRow';
import { toast } from '../../components/ui/Toast';
import { useTheme } from '../../lib/theme';
import { useResource } from '../../lib/use-resource';
import type { RootParamList } from '../../navigation';

type ListProps = NativeStackScreenProps<RootParamList, 'Jobs'>;

export function JobsScreen({ navigation }: ListProps) {
  const jobs = useResource(async () => sortJobs(await listJobs(api)));
  const now = new Date();

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <HeaderButton icon="plus" accessibilityLabel="New job" onPress={() => navigation.navigate('NewJob')} />
      ),
    });
  }, [navigation]);

  function replace(job: Job): void {
    jobs.setData((jobs.data ?? []).map((entry) => (entry.id === job.id ? job : entry)));
  }

  async function toggle(job: Job, enabled: boolean): Promise<void> {
    replace({ ...job, enabled });
    try {
      replace(await patchJob(api, job.id, { enabled }));
      toast.success(`${enabled ? 'Enabled' : 'Paused'} ${job.title}`);
    } catch (cause) {
      replace(job);
      toast.error('Could not change the job', errorText(cause));
    }
  }

  function actions(job: Job): void {
    showActions(job.title, [
      {
        label: 'Run now',
        onPress: () => {
          runJobNow(api, job.id).then(
            () => {
              toast.success('Queued', job.title);
              void jobs.reload();
            },
            (cause: unknown) => toast.error('Could not run the job', errorText(cause)),
          );
        },
      },
      {
        label: 'Delete',
        destructive: true,
        onPress: () =>
          confirmDestructive({
            title: `Delete ${job.title}?`,
            message: 'It stops running. Items it already posted stay in your inbox.',
            confirmLabel: 'Delete job',
            onConfirm: () => {
              deleteJob(api, job.id).then(
                () => {
                  toast.success('Deleted', job.title);
                  void jobs.reload();
                },
                (cause: unknown) => toast.error('Could not delete the job', errorText(cause)),
              );
            },
          }),
      },
    ]);
  }

  const heartbeat = jobs.data?.find((job) => job.kind === 'heartbeat') ?? null;
  const scheduled = jobs.data?.filter((job) => job.kind !== 'heartbeat') ?? [];
  return (
    <ScreenScroll onRefresh={jobs.refresh} refreshing={jobs.refreshing}>
      <AppText tone="foregroundMuted">
        Scheduled prompts and page watches. Each run posts its result to your inbox.
      </AppText>
      {jobs.error !== null ? <Notice message={jobs.error} /> : null}
      {jobs.data === null && jobs.error === null ? <ActivityIndicator /> : null}
      {jobs.data !== null && scheduled.length === 0 ? (
        <EmptyState
          icon="calendar.badge.clock"
          title="Nothing scheduled"
          detail="Ask Hector for a morning brief on weekdays, or watch a page until tickets go on sale."
          action={<Button label="New job" tone="primary" icon="plus" onPress={() => navigation.navigate('NewJob')} />}
        />
      ) : null}
      {scheduled.length > 0 ? (
        <ListSection title="Scheduled" footer="Tap a job to run it now or delete it.">
          {scheduled.map((job) => (
            <ListRow
              key={job.id}
              icon={job.kind === 'watch' ? 'eye' : 'clock'}
              label={job.title}
              description={jobSummary(job, now)}
              chevron={false}
              onPress={() => actions(job)}
              control={
                <ThemedSwitch
                  value={job.enabled}
                  onValueChange={(enabled) => void toggle(job, enabled)}
                  accessibilityLabel={`Enable ${job.title}`}
                />
              }
            />
          ))}
        </ListSection>
      ) : null}
      {heartbeat !== null ? (
        <ListSection title="Heartbeat">
          <ListRow
            icon="heart.text.square"
            label={heartbeat.title}
            description={jobSummary(heartbeat, now)}
            accessibilityLabel="Heartbeat, managed in Notifications"
            onPress={() => navigation.navigate('Notifications')}
          />
        </ListSection>
      ) : null}
    </ScreenScroll>
  );
}

const CHECK_MINUTES = [15, 30, 45, 60, 120, 180, 360, 720, 1440];

function checkLabel(minutes: number): string {
  const text = everyText(minutes);
  return `${text[0]?.toUpperCase() ?? ''}${text.slice(1)}`;
}

const NO_ERRORS: FieldErrors = { fields: {}, general: null };
const DEFAULT_TIME = '07:00';
const WEEKDAYS = REPEAT_CHOICES.find((choice) => choice.key === 'weekdays') ?? REPEAT_CHOICES[0];

type NewProps = NativeStackScreenProps<RootParamList, 'NewJob'>;

export function NewJobScreen({ navigation }: NewProps) {
  const { c } = useTheme();
  const [timezone, setTimezone] = useState(deviceTimezone());
  const [draft, setDraft] = useState<JobDraft>(() => blankJobDraft(deviceTimezone()));
  const [mode, setMode] = useState<ScheduleMode>(() => scheduleModeOf(draft.schedule));
  const [timeOpen, setTimeOpen] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchUserSettings(api).then(
      (settings) => {
        setTimezone(settings.notifications.timezone);
        setDraft((current) => ({ ...current, timezone: settings.notifications.timezone }));
      },
      () => undefined,
    );
  }, []);

  function update(patch: Partial<JobDraft>): void {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const fields = { ...current.fields };
      for (const key of Object.keys(patch)) {
        delete fields[draftField(key as keyof JobDraft)];
      }
      return { fields, general: null };
    });
  }

  async function submit(): Promise<void> {
    const problems = jobDraftProblems(draft);
    if (Object.keys(problems).length > 0) {
      setErrors({ fields: problems, general: null });
      return;
    }
    setBusy(true);
    try {
      const job = await createJob(api, jobDraftRequest(draft));
      toast.success('Job created', job.title);
      navigation.goBack();
    } catch (cause) {
      setErrors(fieldErrors(cause, errorText));
      setBusy(false);
    }
  }

  useSheetHeader(navigation, {
    dismissLabel: 'Cancel',
    onDismiss: () => navigation.goBack(),
    confirm: { label: 'Create job', loading: busy, onPress: () => void submit() },
  });

  function changeMode(next: ScheduleMode): void {
    setMode(next);
    setTimeOpen(false);
    if (next === 'time' && timeScheduleOf(draft.schedule) === null && WEEKDAYS !== undefined) {
      update({ schedule: cronOfTimeSchedule(DEFAULT_TIME, WEEKDAYS) });
    } else if (next === 'hourly') {
      update({ schedule: HOURLY_SCHEDULE });
    }
  }

  const timed = timeScheduleOf(draft.schedule);
  const repeat = timed?.repeat ?? WEEKDAYS;
  const time = timed?.time ?? DEFAULT_TIME;
  const zone = draft.timezone.trim() || timezone;

  function chooseRepeat(): void {
    showActions(
      'Repeat',
      REPEAT_CHOICES.map((choice) => ({
        label: choice.label,
        onPress: () => update({ schedule: cronOfTimeSchedule(time, choice) }),
      })),
      repeat === undefined ? undefined : `Now: ${repeat.label}`,
    );
  }

  const field = (name: string): string | null => errors.fields[name] ?? null;
  const every = parseEveryMinutes(draft.every) ?? MIN_WATCH_MINUTES;
  return (
    <ScreenScroll>
      <View style={styles.kind}>
        <SegmentedControl
          options={[
            { value: 'cron', label: 'Scheduled prompt' },
            { value: 'watch', label: 'Page watch' },
          ]}
          selected={draft.kind}
          onSelect={(kind) => update({ kind })}
        />
        <AppText textRole="footnote" tone="foregroundMuted" style={styles.note}>
          {JOB_KIND_NOTES[draft.kind]}
        </AppText>
      </View>
      {draft.kind === 'cron' ? (
        <>
          <ListSection
            title="Schedule"
            footer={
              mode === 'custom'
                ? 'Five-field cron, read in the time zone below.'
                : `${describeCron(draft.schedule)}, ${zone} time.`
            }
          >
            <View style={styles.modeRow}>
              <SegmentedControl
                options={[
                  { value: 'time', label: 'At a time' },
                  { value: 'hourly', label: 'Hourly' },
                  { value: 'custom', label: 'Custom' },
                ]}
                selected={mode}
                onSelect={changeMode}
              />
            </View>
            {mode === 'time' ? (
              <TimeRow
                label="Time"
                value={time}
                open={timeOpen}
                onToggle={() => setTimeOpen((open) => !open)}
                onChange={(next) => repeat !== undefined && update({ schedule: cronOfTimeSchedule(next, repeat) })}
              />
            ) : null}
            {mode === 'time' ? (
              <ListRow
                label="Repeat"
                detail={repeat?.label ?? ''}
                chevron={false}
                accessibilityLabel={`Repeat, ${repeat?.label ?? ''}`}
                accessory={<AppSymbol name="chevron.down" size={13} color={c.chevron} weight="semibold" />}
                onPress={chooseRepeat}
              />
            ) : null}
          </ListSection>
          {mode === 'custom' ? (
            <>
              <FormField
                label="Cron expression"
                mono
                autoCapitalize="none"
                autoCorrect={false}
                value={draft.schedule}
                onChangeText={(schedule) => update({ schedule })}
                error={field('schedule')}
                hint={schedulePreview(draft, timezone)}
              />
              <FormField
                label="Time zone"
                mono
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={timezone}
                value={draft.timezone}
                onChangeText={(value) => update({ timezone: value })}
                error={field('timezone')}
                hint="IANA name, from your notification settings"
              />
            </>
          ) : field('schedule') !== null ? (
            <Notice message={field('schedule') ?? ''} />
          ) : null}
          <FormField
            label="Title"
            placeholder="Morning brief"
            value={draft.title}
            onChangeText={(title) => update({ title })}
            error={field('title')}
          />
          <FormField
            label="Prompt"
            placeholder="Summarise today’s calendar, the weather and anything due."
            multiline
            value={draft.prompt}
            onChangeText={(prompt) => update({ prompt })}
            error={field('prompt')}
          />
        </>
      ) : (
        <>
          <ListSection title="Schedule" footer={watchPreview(draft)}>
            <ListRow
              label="Check"
              accessory={
                <NumberField
                  label="How often to check"
                  value={every}
                  values={CHECK_MINUTES}
                  formatValue={checkLabel}
                  onValueChange={(minutes) => update({ every: String(minutes) })}
                />
              }
            />
          </ListSection>
          {field('everyMinutes') !== null ? <Notice message={field('everyMinutes') ?? ''} /> : null}
          <FormField
            label="Title"
            placeholder="Concert tickets"
            value={draft.title}
            onChangeText={(title) => update({ title })}
            error={field('title')}
          />
          <FormField
            label="Page URL"
            placeholder="https://tickets.example.com/tour"
            mono
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            value={draft.url}
            onChangeText={(url) => update({ url })}
            error={field('url')}
          />
          <FormField
            label="Condition"
            placeholder="Tickets for the Montreal date are on sale"
            multiline
            value={draft.condition}
            onChangeText={(condition) => update({ condition })}
            error={field('condition')}
          />
        </>
      )}
      {errors.general !== null ? <Notice message={errors.general} /> : null}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  kind: { gap: 8 },
  note: { paddingHorizontal: 8 },
  modeRow: { paddingHorizontal: 12, paddingVertical: 12 },
});
