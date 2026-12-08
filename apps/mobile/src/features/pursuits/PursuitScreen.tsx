import { dateTime, modelLabel } from '@hector/client/format';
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
import type { Pursuit } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Fragment, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { FactRow } from '../../components/ui/Form';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { useTheme } from '../../lib/theme';
import { useResource } from '../../lib/use-resource';
import type { RootParamList } from '../../navigation';
import { useAppData } from '../../state/app-data';
import { PursuitGlyph, PursuitRow, requestStop, statusTitle } from './pursuit-ui';

const POLL_MS = 10_000;

function timing(pursuit: Pursuit, now: Date): { label: string; value: string }[] {
  const rows = [{ label: 'Queued', value: dateTime(pursuit.createdAt) }];
  if (pursuit.startedAt !== null) rows.push({ label: 'Started', value: dateTime(pursuit.startedAt) });
  if (pursuit.finishedAt !== null) rows.push({ label: 'Finished', value: dateTime(pursuit.finishedAt) });
  const elapsed = elapsedMs(pursuit, now);
  if (elapsed !== null) {
    rows.push({ label: pursuit.finishedAt === null ? 'Running for' : 'Took', value: durationText(elapsed) });
  }
  return rows;
}

function deliverableHint(pursuit: Pursuit): string {
  return pursuit.status === 'queued' || pursuit.status === 'running'
    ? 'Hector posts the result to your inbox when this ends, even if you stop it.'
    : 'Nothing was posted to your inbox for this one.';
}

type Props = NativeStackScreenProps<RootParamList, 'Pursuit'>;

export function PursuitScreen({ navigation, route }: Props) {
  const { pursuitId } = route.params;
  const { c } = useTheme();
  const { runners, models, reloadPursuits } = useAppData();
  const detail = useResource(() => fetchPursuit(api, pursuitId), pursuitId);
  const [parent, setParent] = useState<Pursuit | null>(null);
  const pursuit = detail.data?.pursuit ?? null;
  const now = new Date();

  const live = pursuit?.status === 'running' || pursuit?.status === 'queued';
  const { reload } = detail;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [live, reload]);

  const parentId = pursuit?.parentId ?? null;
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

  if (pursuit === null || detail.data === null) {
    return (
      <ScreenScroll>
        {detail.error === null ? <ActivityIndicator style={styles.loading} /> : <Notice message={detail.error} />}
      </ScreenScroll>
    );
  }

  const { deliverable, children } = detail.data;
  const model = pursuit.model === null ? null : modelLabel(pursuit.model, models);
  const stopped = () => {
    void reload();
    reloadPursuits().catch(() => undefined);
  };

  return (
    <ScreenScroll onRefresh={detail.refresh} refreshing={detail.refreshing}>
      <View style={styles.header}>
        <View style={styles.statusLine}>
          <PursuitGlyph pursuit={pursuit} size={14} />
          <AppText textRole="label" tone="foregroundMuted">
            {pursuit.depth > 0 ? `${statusTitle(statusWord(pursuit))} · Follow-up` : statusTitle(statusWord(pursuit))}
          </AppText>
        </View>
        <AppText textRole="title" weight="bold" accessibilityRole="header">
          {pursuit.title}
        </AppText>
        <AppText>{pursuit.goal}</AppText>
        <AppText textRole="footnote" tone="foregroundMuted">
          {noticedLine(pursuit.why)}
        </AppText>
      </View>
      {deliverable !== null || pursuit.threadId !== null || canStop(pursuit) ? (
        <View style={styles.actions}>
          {deliverable !== null ? (
            <Button
              label="Open result"
              size="compact"
              tone="primary"
              icon="tray"
              onPress={() => navigation.navigate('InboxItem', { itemId: deliverable.id })}
            />
          ) : null}
          {pursuit.threadId !== null ? (
            <Button
              label="Open thread"
              size="compact"
              icon="bubble.left.and.text.bubble.right"
              onPress={() => {
                if (pursuit.threadId !== null) navigation.navigate('Thread', { threadId: pursuit.threadId });
              }}
            />
          ) : null}
          {canStop(pursuit) ? (
            <Button
              label="Stop"
              size="compact"
              tone="danger"
              icon="stop.fill"
              onPress={() => requestStop(pursuit, stopped)}
            />
          ) : null}
        </View>
      ) : null}
      <ListSection title="Usage">
        <FactRow label="Steps">{stepsText(pursuit.steps)}</FactRow>
        <FactRow label="Tokens">{usageDetail(pursuit.usage)}</FactRow>
        <FactRow label="Model" mono={model !== null}>
          {model === null
            ? pursuit.status === 'queued'
              ? 'Not started'
              : 'None'
            : model.provider === null
              ? model.model
              : `${model.model} · ${model.provider}`}
        </FactRow>
        <FactRow label="Runner">
          {runnerName(pursuit.runnerId, runners) ?? (pursuit.status === 'queued' ? 'Not started' : 'sandbox')}
        </FactRow>
        {timing(pursuit, now).map((row) => (
          <FactRow key={row.label} label={row.label}>
            {row.value}
          </FactRow>
        ))}
        {pursuit.error !== null ? (
          <FactRow label="Error">
            <AppText textRole="footnote" tone="dangerForeground" selectable>
              {pursuit.error}
            </AppText>
          </FactRow>
        ) : null}
      </ListSection>
      <ListSection title="Deliverable">
        {deliverable === null ? (
          <ListRow label="No result yet" description={deliverableHint(pursuit)} />
        ) : (
          <ListRow
            icon="tray"
            label={deliverable.title}
            description={`Inbox · ${dateTime(deliverable.createdAt)}${deliverable.readAt === null ? ' · unread' : ''}`}
            onPress={() => navigation.navigate('InboxItem', { itemId: deliverable.id })}
          />
        )}
      </ListSection>
      <View style={styles.followUps}>
        <View style={styles.followHeader}>
          <AppText textRole="footnote" weight="medium" tone="foregroundMuted" accessibilityRole="header">
            Follow-ups
          </AppText>
          {children.length > 0 ? (
            <AppText textRole="footnote" tone="foregroundTertiary">
              {children.length}
            </AppText>
          ) : null}
        </View>
        {parent === null && children.length === 0 ? (
          <ListSection>
            <ListRow
              label="None"
              description="Hector can queue a follow-up from inside a pursuit when it finds a lead worth chasing."
            />
          </ListSection>
        ) : null}
        {parent !== null ? (
          <ListSection>
            <ListRow
              icon="arrow.turn.left.up"
              label={parent.title}
              description="Started from this pursuit"
              onPress={() => navigation.push('Pursuit', { pursuitId: parent.id })}
            />
          </ListSection>
        ) : null}
        {children.length > 0 ? (
          <View style={[styles.children, { backgroundColor: c.groupedCard }]}>
            {children.map((child, index) => (
              <Fragment key={child.id}>
                {index > 0 ? <View style={[styles.divider, { backgroundColor: c.separator }]} /> : null}
                <PursuitRow
                  pursuit={child}
                  now={now}
                  runners={runners}
                  onPress={() => navigation.push('Pursuit', { pursuitId: child.id })}
                  onStopped={stopped}
                />
              </Fragment>
            ))}
          </View>
        ) : null}
      </View>
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: 48 },
  header: { gap: 8 },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actions: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginTop: -6 },
  followUps: { gap: 8 },
  followHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8 },
  children: { borderRadius: 24, borderCurve: 'continuous', overflow: 'hidden' },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 48 },
});
