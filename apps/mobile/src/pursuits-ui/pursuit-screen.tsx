import { dateTime, errorText, modelLabel, ordinal } from '@hector/client/format';
import {
  canStop,
  durationText,
  elapsedMs,
  noticedLine,
  runnerName,
  statusWord,
  stepsText,
  usageDetail,
} from '@hector/client/pursuit-format';
import { fetchPursuit } from '@hector/client/pursuits-api';
import type { Pursuit, PursuitDetail } from '@hector/protocol';
import { useRouter } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { useAppData } from '../chat-ui/app-data';
import { SettingsPage } from '../settings-ui/settings-page';
import { Button, Ellipsis, Index, IndexRow, Pressable, Section, Text, useIsWide, useTheme } from '../ui';
import { PursuitStatus } from './pursuit-marks';
import { PursuitRow } from './pursuit-row';
import { useStopPursuit } from './use-stop-pursuit';

const POLL_MS = 10_000;
const LABEL_WIDTH = 104;

function Breadcrumb({ status, onPursuits }: { status: string; onPursuits: () => void }) {
  const { c, space } = useTheme();
  return (
    <View style={[styles.row, { gap: space.sm }]}>
      <Pressable onPress={onPursuits} accessibilityRole="link" hoverStyle={{ backgroundColor: c.wash }}>
        <Text variant="meta" tone="ink2">
          pursuits
        </Text>
      </Pressable>
      <Text variant="meta" tone="ink3">
        /
      </Text>
      <Text variant="meta" tone="ink3">
        {status}
      </Text>
    </View>
  );
}

function Fact({
  label,
  value,
  tone,
  children,
}: {
  label: string;
  value?: string;
  tone?: 'ink' | 'danger';
  children?: ReactNode;
}) {
  const { space } = useTheme();
  return (
    <View style={[styles.fact, { gap: space.md, paddingVertical: space.md }]}>
      <Text variant="meta" tone="ink3" style={{ width: LABEL_WIDTH, lineHeight: 21 }}>
        {label}
      </Text>
      <View style={styles.flex}>
        {children ?? (
          <Text variant="mono" tone={tone ?? 'ink'}>
            {value ?? ''}
          </Text>
        )}
      </View>
    </View>
  );
}

function timing(pursuit: Pursuit, now: Date): { label: string; value: string }[] {
  const rows = [{ label: 'Queued', value: dateTime(pursuit.createdAt) }];
  if (pursuit.startedAt !== null) {
    rows.push({ label: 'Started', value: dateTime(pursuit.startedAt) });
  }
  if (pursuit.finishedAt !== null) {
    rows.push({ label: 'Finished', value: dateTime(pursuit.finishedAt) });
  }
  const elapsed = elapsedMs(pursuit, now);
  if (elapsed !== null) {
    rows.push({ label: pursuit.finishedAt === null ? 'Running for' : 'Took', value: durationText(elapsed) });
  }
  return rows;
}

function deliverableHint(pursuit: Pursuit): string {
  if (pursuit.status === 'queued' || pursuit.status === 'running') {
    return 'Hector posts the result to your inbox when this ends, even if you stop it.';
  }
  return 'Nothing was posted to your inbox for this one.';
}

export function PursuitScreen({ id }: { id: string }) {
  const { space } = useTheme();
  const wide = useIsWide();
  const router = useRouter();
  const { models, runners, reloadPursuits } = useAppData();
  const [detail, setDetail] = useState<PursuitDetail | null>(null);
  const [parent, setParent] = useState<Pursuit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = new Date();

  const load = useCallback(async (): Promise<void> => {
    try {
      setDetail(await fetchPursuit(api, id));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, [id]);

  const live = detail?.pursuit.status === 'running' || detail?.pursuit.status === 'queued';

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!live) {
      return;
    }
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [live, load]);

  const parentId = detail?.pursuit.parentId ?? null;
  useEffect(() => {
    if (parentId === null) {
      setParent(null);
      return;
    }
    fetchPursuit(api, parentId).then(
      (found) => setParent(found.pursuit),
      () => setParent(null),
    );
  }, [parentId]);

  const stopper = useStopPursuit((stopped) => {
    setDetail((current) => (current === null ? current : { ...current, pursuit: stopped }));
    reloadPursuits().catch(() => undefined);
  });

  const back = () => (router.canGoBack() ? router.back() : router.replace('/pursuits'));
  const toList = () => router.navigate('/pursuits');
  const pursuit = detail?.pursuit ?? null;
  const threadId = pursuit?.threadId ?? null;
  const finished = pursuit !== null && !live;

  const actions =
    pursuit === null ? undefined : (
      <View style={[styles.wrap, { gap: space.md }]}>
        {threadId !== null ? (
          <Button
            label="Open thread"
            arrow
            variant={finished ? 'secondary' : 'primary'}
            onPress={() => router.push(`/threads/${threadId}`)}
          />
        ) : null}
        {detail?.deliverable !== null && detail?.deliverable !== undefined ? (
          <Button label="Open result" arrow onPress={() => router.push(`/inbox/${detail.deliverable?.id ?? ''}`)} />
        ) : null}
        {canStop(pursuit) ? (
          <Button
            label="Stop"
            variant="danger"
            loading={stopper.stoppingId === pursuit.id}
            onPress={() => stopper.request(pursuit)}
          />
        ) : null}
      </View>
    );

  const model = pursuit?.model === null || pursuit?.model === undefined ? null : modelLabel(pursuit.model, models);
  const visibleError = error ?? stopper.error;

  return (
    <SettingsPage
      title={pursuit?.title ?? (error === null ? ' ' : 'Not found')}
      eyebrow={<Breadcrumb status={pursuit === null ? 'pursuit' : statusWord(pursuit)} onPursuits={toList} />}
      backLabel="pursuits"
      onBack={back}
      action={actions}
    >
      {visibleError !== null ? (
        <Text variant="meta" tone="danger" accessibilityRole="alert" style={{ marginTop: -space.lg }}>
          {visibleError}
        </Text>
      ) : null}
      {pursuit === null || detail === null ? (
        error === null ? (
          <Ellipsis variant="meta" />
        ) : null
      ) : (
        <>
          <Section ordinal="01" label="Goal">
            <Text variant="body">{pursuit.goal}</Text>
            <Text variant="body" tone="ink2">
              {noticedLine(pursuit.why)}
            </Text>
          </Section>

          <Section ordinal="02" label="Usage">
            <Index>
              <Fact label="Status">
                <View style={styles.statusCell}>
                  <PursuitStatus pursuit={pursuit} />
                </View>
              </Fact>
              <Fact label="Steps" value={stepsText(pursuit.steps)} />
              <Fact label="Tokens" value={usageDetail(pursuit.usage)} />
              <Fact label="Model">
                <Text variant="mono">
                  {model === null ? (pursuit.status === 'queued' ? 'not started' : 'none') : model.model}
                  {model?.provider !== null && model?.provider !== undefined ? (
                    <Text variant="mono" tone="ink3">{`${wide ? ' · ' : '\n'}${model.provider}`}</Text>
                  ) : null}
                </Text>
              </Fact>
              <Fact
                label="Runner"
                value={
                  runnerName(pursuit.runnerId, runners) ?? (pursuit.status === 'queued' ? 'not started' : 'sandbox')
                }
              />
              {timing(pursuit, now).map((row) => (
                <Fact key={row.label} label={row.label} value={row.value} />
              ))}
              {pursuit.error !== null ? <Fact label="Error" value={pursuit.error} tone="danger" /> : null}
            </Index>
          </Section>

          <Section ordinal="03" label="Deliverable">
            {detail.deliverable === null ? (
              <Text variant="body" tone="ink2">
                {deliverableHint(pursuit)}
              </Text>
            ) : (
              <Index>
                <IndexRow
                  title={detail.deliverable.title}
                  description={`inbox · ${dateTime(detail.deliverable.createdAt)}${detail.deliverable.readAt === null ? ' · unread' : ''}`}
                  monoDescription
                  meta="Open →"
                  onPress={() => router.push(`/inbox/${detail.deliverable?.id ?? ''}`)}
                />
              </Index>
            )}
          </Section>

          <Section ordinal="04" label="Follow-ups">
            {parent === null && detail.children.length === 0 ? (
              <Text variant="body" tone="ink2">
                None. Hector can queue a follow-up from inside a Pursuit when it finds a lead worth chasing.
              </Text>
            ) : (
              <>
                {parent !== null ? (
                  <Index>
                    <IndexRow
                      title={parent.title}
                      description="started from"
                      monoDescription
                      meta="→"
                      onPress={() => router.push(`/pursuits/${parent.id}`)}
                    />
                  </Index>
                ) : null}
                {detail.children.length > 0 ? (
                  <Index>
                    {detail.children.map((child, index) => (
                      <PursuitRow
                        key={child.id}
                        pursuit={child}
                        ordinal={ordinal(index)}
                        now={now}
                        runners={runners}
                        onOpen={() => router.push(`/pursuits/${child.id}`)}
                      />
                    ))}
                  </Index>
                ) : null}
              </>
            )}
          </Section>
        </>
      )}
      {stopper.sheet}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  wrap: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  fact: { flexDirection: 'row', alignItems: 'flex-start' },
  flex: { flex: 1, minWidth: 0 },
  statusCell: { minHeight: 21, justifyContent: 'center' },
});
