import { fetchUserSettings } from '@hector/client/approvals-api';
import { errorText, ordinal } from '@hector/client/format';
import { deleteJob, listJobs, patchJob, runJobNow } from '@hector/client/jobs-api';
import { deviceTimezone } from '@hector/client/notification-format';
import { jobDetail, scheduleLine, sortJobs } from '@hector/client/schedule-format';
import type { Job } from '@hector/protocol';
import { useFocusEffect, useRouter } from 'expo-router';
import { MoreHorizontal, Play, Trash2 } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { SettingsPage } from '../settings-ui/settings-page';
import {
  Button,
  Ellipsis,
  EmptyState,
  IconButton,
  Index,
  IndexRow,
  Menu,
  Section,
  Sheet,
  Switch,
  Text,
  useMenuAnchor,
  useTheme,
  useToast,
} from '../ui';
import { NewJobSheet } from './new-job-sheet';

function JobActions({
  job,
  onToggle,
  onRun,
  onDelete,
}: {
  job: Job;
  onToggle: (enabled: boolean) => void;
  onRun: () => void;
  onDelete: () => void;
}) {
  const { space } = useTheme();
  const [open, setOpen] = useState(false);
  const { ref, anchor, measure } = useMenuAnchor();
  return (
    <View style={[styles.row, { gap: space.sm, marginRight: -space.sm }]}>
      <Switch value={job.enabled} onValueChange={onToggle} accessibilityLabel={`Enable ${job.title}`} />
      <View ref={ref} collapsable={false}>
        <IconButton
          icon={MoreHorizontal}
          accessibilityLabel={`More for ${job.title}`}
          onPress={() => measure(() => setOpen(true))}
        />
      </View>
      <Menu
        visible={open}
        onDismiss={() => setOpen(false)}
        title={job.title}
        anchor={anchor}
        actions={[
          { label: 'Run now', icon: Play, onPress: onRun },
          { label: 'Delete', icon: Trash2, tone: 'danger', onPress: onDelete },
        ]}
      />
    </View>
  );
}

export function JobsScreen() {
  const { space } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [timezone, setTimezone] = useState(deviceTimezone());
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState<Job | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = new Date();

  const reload = useCallback(async (): Promise<void> => {
    try {
      setJobs(sortJobs(await listJobs(api)));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
      fetchUserSettings(api).then(
        (settings) => setTimezone(settings.notifications.timezone),
        () => undefined,
      );
    }, [reload]),
  );

  function replace(job: Job): void {
    setJobs((current) => (current === null ? current : current.map((entry) => (entry.id === job.id ? job : entry))));
  }

  async function toggle(job: Job, enabled: boolean): Promise<void> {
    replace({ ...job, enabled });
    setError(null);
    try {
      replace(await patchJob(api, job.id, { enabled }));
      toast(`${enabled ? 'enabled' : 'paused'} · ${job.title}`);
    } catch (cause) {
      replace(job);
      setError(errorText(cause));
    }
  }

  async function run(job: Job): Promise<void> {
    setError(null);
    try {
      await runJobNow(api, job.id);
      toast(`queued · ${job.title}`);
      await reload();
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function remove(job: Job): Promise<void> {
    setDeleting(true);
    try {
      await deleteJob(api, job.id);
      setConfirming(null);
      toast(`deleted · ${job.title}`);
      await reload();
    } catch (cause) {
      setConfirming(null);
      setError(errorText(cause));
    } finally {
      setDeleting(false);
    }
  }

  const heartbeat = jobs?.find((job) => job.kind === 'heartbeat') ?? null;
  const scheduled = jobs?.filter((job) => job.kind !== 'heartbeat') ?? [];

  return (
    <SettingsPage
      title="Jobs"
      lede="Scheduled prompts and page watches. Each run posts its result to your inbox."
      backLabel="settings"
      action={<Button label="New job" arrow onPress={() => setCreating(true)} />}
    >
      {error !== null ? (
        <Text variant="meta" tone="danger" accessibilityRole="alert" style={{ marginTop: -space.lg }}>
          {error}
        </Text>
      ) : null}
      {jobs === null ? (
        error === null ? (
          <Ellipsis variant="meta" />
        ) : null
      ) : (
        <>
          <Section ordinal="01" label="Scheduled">
            {scheduled.length === 0 ? (
              <EmptyState
                label="No jobs"
                title="Nothing scheduled."
                body="Ask Hector for a morning brief on weekdays, or watch a page until tickets go on sale."
              />
            ) : (
              <Index>
                {scheduled.map((job, index) => (
                  <IndexRow
                    key={job.id}
                    id={ordinal(index)}
                    title={job.title}
                    titleTone={job.enabled ? 'ink' : 'ink2'}
                    description={scheduleLine(job)}
                    monoDescription
                    detail={jobDetail(job, now)}
                    trailing={
                      <JobActions
                        job={job}
                        onToggle={(enabled) => void toggle(job, enabled)}
                        onRun={() => void run(job)}
                        onDelete={() => setConfirming(job)}
                      />
                    }
                  />
                ))}
              </Index>
            )}
          </Section>
          {heartbeat !== null ? (
            <Section ordinal="02" label="Heartbeat">
              <Index>
                <IndexRow
                  id="01"
                  title={heartbeat.title}
                  titleTone={heartbeat.enabled ? 'ink' : 'ink2'}
                  description={scheduleLine(heartbeat)}
                  monoDescription
                  detail={jobDetail(heartbeat, now)}
                  meta="→"
                  onPress={() => router.push('/settings/notifications')}
                  accessibilityLabel="Heartbeat, managed in Notifications"
                />
              </Index>
            </Section>
          ) : null}
        </>
      )}

      <NewJobSheet
        visible={creating}
        timezone={timezone}
        onDismiss={() => setCreating(false)}
        onCreated={(job) => {
          setCreating(false);
          toast(`created · ${job.title}`);
          void reload();
        }}
      />
      <Sheet
        visible={confirming !== null}
        onDismiss={() => setConfirming(null)}
        title="Delete job"
        footer={
          <>
            <Button label="Cancel" variant="ghost" onPress={() => setConfirming(null)} />
            <Button
              label="Delete job"
              variant="danger"
              loading={deleting}
              onPress={() => {
                if (confirming !== null) {
                  void remove(confirming);
                }
              }}
            />
          </>
        }
      >
        <Text variant="body" tone="ink2">
          {`${confirming?.title ?? 'This job'} stops running. Items it already posted stay in your inbox.`}
        </Text>
      </Sheet>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
