import { fetchUserSettings } from '@hector/client/approvals-api';
import { errorText } from '@hector/client/format';
import {
  blankJobDraft,
  draftField,
  JOB_KIND_NOTES,
  type JobDraft,
  jobDraftProblems,
  jobDraftRequest,
  schedulePreview,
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
import { jobDetail, presetFor, SCHEDULE_PRESETS, scheduleLine, sortJobs } from '@hector/client/schedule-format';
import type { Job } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { confirmDestructive, showActions } from '../../components/ui/confirm';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormField, ThemedSwitch } from '../../components/ui/Form';
import { HeaderButton } from '../../components/ui/HeaderButton';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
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
              description={`${scheduleLine(job)}\n${jobDetail(job, now)}`}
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
            description={`${scheduleLine(heartbeat)}\n${jobDetail(heartbeat, now)}`}
            accessibilityLabel="Heartbeat, managed in Notifications"
            onPress={() => navigation.navigate('Notifications')}
          />
        </ListSection>
      ) : null}
    </ScreenScroll>
  );
}

const CUSTOM = 'custom';

function PresetChips({ selected, onSelect }: { selected: string; onSelect: (key: string) => void }) {
  const { c } = useTheme();
  const choices = [
    ...SCHEDULE_PRESETS.map((preset) => ({ key: preset.key, label: preset.label })),
    { key: CUSTOM, label: 'Custom' },
  ];
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {choices.map((choice) => {
        const active = choice.key === selected;
        return (
          <Pressable
            key={choice.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(choice.key)}
            style={[
              styles.chip,
              {
                backgroundColor: active ? c.primaryWash : c.groupedCard,
                borderColor: active ? c.primary : 'transparent',
              },
            ]}
          >
            <AppText textRole="footnote" weight="medium" tone={active ? 'primaryText' : 'foreground'}>
              {choice.label}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const NO_ERRORS: FieldErrors = { fields: {}, general: null };

type NewProps = NativeStackScreenProps<RootParamList, 'NewJob'>;

export function NewJobScreen({ navigation }: NewProps) {
  const [timezone, setTimezone] = useState(deviceTimezone());
  const [draft, setDraft] = useState<JobDraft>(() => blankJobDraft(deviceTimezone()));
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

  useLayoutEffect(() => {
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
    navigation.setOptions({
      headerLeft: () => <Button label="Cancel" tone="text" size="compact" onPress={() => navigation.goBack()} />,
      headerRight: () => (
        <Button label="Create" tone="primary" size="compact" loading={busy} onPress={() => void submit()} />
      ),
    });
  }, [navigation, draft, busy]);

  const field = (name: string): string | null => errors.fields[name] ?? null;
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
        <AppText textRole="footnote" tone="foregroundMuted">
          {JOB_KIND_NOTES[draft.kind]}
        </AppText>
      </View>
      <FormField
        label="Title"
        placeholder={draft.kind === 'cron' ? 'Morning brief' : 'Concert tickets'}
        value={draft.title}
        onChangeText={(title) => update({ title })}
        error={field('title')}
      />
      {draft.kind === 'cron' ? (
        <>
          <FormField
            label="Prompt"
            placeholder="Summarise today’s calendar, the weather and anything due."
            multiline
            value={draft.prompt}
            onChangeText={(prompt) => update({ prompt })}
            error={field('prompt')}
          />
          <View style={styles.kind}>
            <AppText
              textRole="footnote"
              weight="medium"
              tone={field('schedule') === null ? 'foregroundMuted' : 'dangerForeground'}
            >
              Schedule
            </AppText>
            <PresetChips
              selected={presetFor(draft.schedule)?.key ?? CUSTOM}
              onSelect={(key) => {
                const chosen = SCHEDULE_PRESETS.find((entry) => entry.key === key);
                if (chosen !== undefined) update({ schedule: chosen.schedule });
              }}
            />
          </View>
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
      ) : (
        <>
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
          <FormField
            label="Check every (minutes)"
            mono
            keyboardType="number-pad"
            value={draft.every}
            onChangeText={(value) => update({ every: value })}
            error={field('everyMinutes')}
            hint={watchPreview(draft)}
          />
        </>
      )}
      {errors.general !== null ? <Notice message={errors.general} /> : null}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  kind: { gap: 8 },
  chips: { gap: 8 },
  chip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 14, height: 34, justifyContent: 'center' },
});
