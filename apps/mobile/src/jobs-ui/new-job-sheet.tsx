import { errorText } from '@hector/client/format';
import { createJob, type FieldErrors, fieldErrors } from '@hector/client/jobs-api';
import {
  describeCron,
  everyText,
  hostOf,
  MIN_WATCH_MINUTES,
  parseEveryMinutes,
  presetFor,
  SCHEDULE_PRESETS,
} from '@hector/client/schedule-format';
import type { Job, JobCreate } from '@hector/protocol';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { Button, Segmented, Sheet, Text, TextField, useTheme } from '../ui';
import { ChoiceRow } from './choice-row';

type Kind = JobCreate['kind'];

const KINDS: { value: Kind; label: string }[] = [
  { value: 'cron', label: 'Scheduled prompt' },
  { value: 'watch', label: 'Page watch' },
];

const KIND_NOTES: Record<Kind, string> = {
  cron: 'Runs a prompt on a schedule and posts the answer to your inbox.',
  watch: 'Checks a page and posts to your inbox when your condition holds.',
};

const CUSTOM = 'custom';
const DEFAULT_SCHEDULE = SCHEDULE_PRESETS[0]?.schedule ?? '0 7 * * 1-5';

const PRESET_CHOICES = [
  ...SCHEDULE_PRESETS.map((preset) => ({ key: preset.key, label: preset.label })),
  { key: CUSTOM, label: 'Custom' },
];

interface Draft {
  kind: Kind;
  title: string;
  prompt: string;
  schedule: string;
  timezone: string;
  url: string;
  condition: string;
  every: string;
}

function blankDraft(timezone: string): Draft {
  return {
    kind: 'cron',
    title: '',
    prompt: '',
    schedule: DEFAULT_SCHEDULE,
    timezone,
    url: '',
    condition: '',
    every: '60',
  };
}

function clientProblems(draft: Draft): Record<string, string> {
  const problems: Record<string, string> = {};
  if (draft.title.trim().length === 0) {
    problems.title = 'Give the job a title';
  }
  if (draft.kind === 'cron') {
    if (draft.prompt.trim().length === 0) {
      problems.prompt = 'Say what Hector should do';
    }
    if (draft.schedule.trim().length === 0) {
      problems.schedule = 'Pick a preset or enter a cron expression';
    }
    return problems;
  }
  if (draft.url.trim().length === 0) {
    problems.url = 'Enter the page to watch';
  }
  if (draft.condition.trim().length === 0) {
    problems.condition = 'Say what Hector should look for';
  }
  const every = parseEveryMinutes(draft.every);
  if (every === null || every < MIN_WATCH_MINUTES) {
    problems.everyMinutes = `At least ${MIN_WATCH_MINUTES} minutes`;
  }
  return problems;
}

function requestFor(draft: Draft): JobCreate {
  if (draft.kind === 'cron') {
    const timezone = draft.timezone.trim();
    return {
      kind: 'cron',
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      schedule: draft.schedule.trim(),
      ...(timezone.length > 0 ? { timezone } : {}),
      silent: false,
      enabled: true,
    };
  }
  return {
    kind: 'watch',
    title: draft.title.trim(),
    url: draft.url.trim(),
    condition: draft.condition.trim(),
    everyMinutes: parseEveryMinutes(draft.every) ?? MIN_WATCH_MINUTES,
    silent: false,
    enabled: true,
  };
}

const NO_ERRORS: FieldErrors = { fields: {}, general: null };

export function NewJobSheet({
  visible,
  timezone,
  onDismiss,
  onCreated,
}: {
  visible: boolean;
  timezone: string;
  onDismiss: () => void;
  onCreated: (job: Job) => void;
}) {
  const { space } = useTheme();
  const [draft, setDraft] = useState<Draft>(() => blankDraft(timezone));
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visible) {
      setDraft(blankDraft(timezone));
      setErrors(NO_ERRORS);
    }
  }, [visible, timezone]);

  function update(patch: Partial<Draft>): void {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const fields = { ...current.fields };
      for (const key of Object.keys(patch)) {
        delete fields[key === 'every' ? 'everyMinutes' : key];
      }
      return { fields, general: null };
    });
  }

  async function submit(): Promise<void> {
    const problems = clientProblems(draft);
    if (Object.keys(problems).length > 0) {
      setErrors({ fields: problems, general: null });
      return;
    }
    setBusy(true);
    try {
      onCreated(await createJob(api, requestFor(draft)));
    } catch (cause) {
      setErrors(fieldErrors(cause, errorText));
    } finally {
      setBusy(false);
    }
  }

  const preset = presetFor(draft.schedule);
  const every = parseEveryMinutes(draft.every);
  const schedulePreview = `${describeCron(draft.schedule)} · ${draft.timezone.trim() || timezone}`;
  const watchPreview =
    every === null
      ? 'Whole minutes, at least 15'
      : `${everyText(every)}${draft.url.trim().length > 0 ? ` · ${hostOf(draft.url.trim())}` : ''}`;
  const field = (name: string): string | null => errors.fields[name] ?? null;

  return (
    <Sheet
      visible={visible}
      onDismiss={onDismiss}
      title="New job"
      footer={
        <>
          <Button label="Cancel" variant="ghost" onPress={onDismiss} />
          <View style={styles.spacer} />
          <Button label="Create job" arrow loading={busy} onPress={() => void submit()} />
        </>
      }
    >
      <View style={{ gap: space.lg, paddingBottom: space.sm }}>
        <View style={{ gap: space.sm }}>
          <Segmented options={KINDS} value={draft.kind} onChange={(kind) => update({ kind })} />
          <Text variant="meta" tone="ink3">
            {KIND_NOTES[draft.kind]}
          </Text>
        </View>
        <TextField
          label="Title"
          placeholder={draft.kind === 'cron' ? 'Morning brief' : 'Concert tickets'}
          value={draft.title}
          onChangeText={(title) => update({ title })}
          error={field('title')}
        />
        {draft.kind === 'cron' ? (
          <>
            <TextField
              label="Prompt"
              placeholder="Summarise today's calendar, the weather and anything due."
              multiline
              value={draft.prompt}
              onChangeText={(prompt) => update({ prompt })}
              error={field('prompt')}
            />
            <View style={{ gap: space.sm }}>
              <Text variant="label" tone={field('schedule') === null ? 'ink2' : 'danger'}>
                Schedule
              </Text>
              <ChoiceRow
                choices={PRESET_CHOICES}
                selected={preset?.key ?? CUSTOM}
                onSelect={(key) => {
                  const chosen = SCHEDULE_PRESETS.find((entry) => entry.key === key);
                  if (chosen !== undefined) {
                    update({ schedule: chosen.schedule });
                  }
                }}
              />
            </View>
            <TextField
              label="Cron expression"
              mono
              autoCapitalize="none"
              autoCorrect={false}
              value={draft.schedule}
              onChangeText={(schedule) => update({ schedule })}
              error={field('schedule')}
              hint={schedulePreview}
            />
            <TextField
              label="Timezone"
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
            <TextField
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
            <TextField
              label="Condition"
              placeholder="Tickets for the Montreal date are on sale"
              multiline
              value={draft.condition}
              onChangeText={(condition) => update({ condition })}
              error={field('condition')}
            />
            <TextField
              label="Check every (minutes)"
              mono
              keyboardType="number-pad"
              value={draft.every}
              onChangeText={(value) => update({ every: value })}
              error={field('everyMinutes')}
              hint={watchPreview}
            />
          </>
        )}
        {errors.general !== null ? (
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {errors.general}
          </Text>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  spacer: { flex: 1 },
});
