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
import { createJob, type FieldErrors, fieldErrors } from '@hector/client/jobs-api';
import { presetFor, SCHEDULE_PRESETS } from '@hector/client/schedule-format';
import type { Job } from '@hector/protocol';
import { type ReactNode, useId, useState } from 'react';
import { api } from '~/api';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '../ui/select';
import { Spinner } from '../ui/spinner';
import { Textarea } from '../ui/textarea';
import { Toggle, ToggleGroup } from '../ui/toggle-group';

const NO_ERRORS: FieldErrors = { fields: {}, general: null };
const CUSTOM = 'custom';

function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="flex items-baseline justify-between gap-3" htmlFor={htmlFor}>
        <span>{label}</span>
      </Label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : hint ? (
        <p id={`${htmlFor}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function describedBy(id: string, error: string | null, hint: boolean): string | undefined {
  if (error !== null) return `${id}-error`;
  return hint ? `${id}-hint` : undefined;
}

function NewJobForm({
  timezone,
  onCreated,
  saving,
  onSavingChange,
}: {
  timezone: string;
  onCreated: (job: Job) => void;
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<JobDraft>(() => blankJobDraft(timezone));
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);

  const update = (patch: Partial<JobDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const fields = { ...current.fields };
      for (const key of Object.keys(patch) as (keyof JobDraft)[]) {
        delete fields[draftField(key)];
      }
      return { fields, general: null };
    });
  };

  const submit = async (): Promise<void> => {
    const problems = jobDraftProblems(draft);
    if (Object.keys(problems).length > 0) {
      setErrors({ fields: problems, general: null });
      return;
    }
    onSavingChange(true);
    try {
      onCreated(await createJob(api, jobDraftRequest(draft)));
    } catch (cause) {
      setErrors(fieldErrors(cause, errorText));
    } finally {
      onSavingChange(false);
    }
  };

  const field = (name: string): string | null => errors.fields[name] ?? null;
  const preset = presetFor(draft.schedule);
  const fieldId = (name: string) => `${id}-${name}`;

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>New job</DialogTitle>
        <DialogDescription>
          Run a prompt on a schedule, or watch a page for a change. Each run posts its result to your inbox.
        </DialogDescription>
      </DialogHeader>

      <DialogPanel>
        <fieldset disabled={saving} className="min-w-0 space-y-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Kind</Label>
              <ToggleGroup
                aria-label="Job kind"
                value={[draft.kind]}
                onValueChange={(next) => {
                  if (next[0] === 'cron' || next[0] === 'watch') update({ kind: next[0] });
                }}
              >
                <Toggle value="cron">Scheduled prompt</Toggle>
                <Toggle value="watch">Page watch</Toggle>
              </ToggleGroup>
            </div>
            <p className="text-xs text-muted-foreground">{JOB_KIND_NOTES[draft.kind]}</p>
          </div>

          <Field label="Title" htmlFor={fieldId('title')} error={field('title')}>
            <Input
              id={fieldId('title')}
              nativeInput
              autoFocus
              placeholder={draft.kind === 'cron' ? 'Morning brief' : 'Concert tickets'}
              value={draft.title}
              aria-invalid={field('title') !== null}
              aria-describedby={describedBy(fieldId('title'), field('title'), false)}
              onChange={(event) => update({ title: event.currentTarget.value })}
            />
          </Field>

          {draft.kind === 'cron' ? (
            <>
              <Field label="Prompt" htmlFor={fieldId('prompt')} error={field('prompt')}>
                <Textarea
                  id={fieldId('prompt')}
                  rows={3}
                  placeholder="Summarise today's calendar, the weather and anything due."
                  value={draft.prompt}
                  aria-invalid={field('prompt') !== null}
                  aria-describedby={describedBy(fieldId('prompt'), field('prompt'), false)}
                  onChange={(event) => update({ prompt: event.currentTarget.value })}
                />
              </Field>
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label>Schedule</Label>
                  <Select
                    value={preset?.key ?? CUSTOM}
                    onValueChange={(next) => {
                      const chosen = SCHEDULE_PRESETS.find((entry) => entry.key === next);
                      if (chosen !== undefined) update({ schedule: chosen.schedule });
                    }}
                  >
                    <SelectTrigger size="sm" aria-label="Schedule preset" className="w-44 min-w-0">
                      <SelectValue>{preset?.label ?? 'Custom'}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {SCHEDULE_PRESETS.map((entry) => (
                        <SelectItem key={entry.key} value={entry.key}>
                          {entry.label}
                        </SelectItem>
                      ))}
                      <SelectItem value={CUSTOM}>Custom</SelectItem>
                    </SelectPopup>
                  </Select>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field
                    label="Cron expression"
                    htmlFor={fieldId('schedule')}
                    error={field('schedule')}
                    hint={schedulePreview(draft, timezone)}
                  >
                    <Input
                      id={fieldId('schedule')}
                      nativeInput
                      className="font-mono"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={draft.schedule}
                      aria-invalid={field('schedule') !== null}
                      aria-describedby={describedBy(fieldId('schedule'), field('schedule'), true)}
                      onChange={(event) => update({ schedule: event.currentTarget.value })}
                    />
                  </Field>
                  <Field
                    label="Timezone"
                    htmlFor={fieldId('timezone')}
                    error={field('timezone')}
                    hint="IANA name, from your notification settings"
                  >
                    <Input
                      id={fieldId('timezone')}
                      nativeInput
                      className="font-mono"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      placeholder={timezone}
                      value={draft.timezone}
                      aria-invalid={field('timezone') !== null}
                      aria-describedby={describedBy(fieldId('timezone'), field('timezone'), true)}
                      onChange={(event) => update({ timezone: event.currentTarget.value })}
                    />
                  </Field>
                </div>
              </div>
            </>
          ) : (
            <>
              <Field label="Page URL" htmlFor={fieldId('url')} error={field('url')}>
                <Input
                  id={fieldId('url')}
                  nativeInput
                  type="url"
                  inputMode="url"
                  className="font-mono"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="https://tickets.example.com/tour"
                  value={draft.url}
                  aria-invalid={field('url') !== null}
                  aria-describedby={describedBy(fieldId('url'), field('url'), false)}
                  onChange={(event) => update({ url: event.currentTarget.value })}
                />
              </Field>
              <Field label="Condition" htmlFor={fieldId('condition')} error={field('condition')}>
                <Textarea
                  id={fieldId('condition')}
                  rows={2}
                  placeholder="Tickets for the Montreal date are on sale"
                  value={draft.condition}
                  aria-invalid={field('condition') !== null}
                  aria-describedby={describedBy(fieldId('condition'), field('condition'), false)}
                  onChange={(event) => update({ condition: event.currentTarget.value })}
                />
              </Field>
              <Field
                label="Check every"
                htmlFor={fieldId('every')}
                error={field('everyMinutes')}
                hint={watchPreview(draft)}
              >
                <div className="flex items-center gap-2">
                  <Input
                    id={fieldId('every')}
                    nativeInput
                    inputMode="numeric"
                    className="w-24 font-mono"
                    value={draft.every}
                    aria-invalid={field('everyMinutes') !== null}
                    aria-describedby={describedBy(fieldId('every'), field('everyMinutes'), true)}
                    onChange={(event) => update({ every: event.currentTarget.value })}
                  />
                  <span className="text-xs text-muted-foreground">minutes</span>
                </div>
              </Field>
            </>
          )}
          {errors.general !== null ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {errors.general}
            </p>
          ) : null}
        </fieldset>
      </DialogPanel>

      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" size="sm" disabled={saving} />}>
          Cancel
        </DialogClose>
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? <Spinner /> : null}
          Create job
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NewJobDialog({
  open,
  session,
  timezone,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  session: number;
  timezone: string;
  onOpenChange: (open: boolean) => void;
  onCreated: (job: Job) => void;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(next) => {
        if (!next && saving) return;
        onOpenChange(next);
      }}
    >
      <DialogPopup className="max-w-xl">
        <NewJobForm
          key={session}
          timezone={timezone}
          saving={saving}
          onSavingChange={setSaving}
          onCreated={onCreated}
        />
      </DialogPopup>
    </Dialog>
  );
}
