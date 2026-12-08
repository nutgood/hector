import { errorText, modelLabel, threadTime } from '@hector/client/format';
import {
  compactNumber,
  statusTone,
  statusWord,
  stepsText,
  tokensText,
  totalTokens,
  usageTotals,
} from '@hector/client/pursuit-format';
import { fetchAdminSettings, listAdminPursuits, saveAdminSettings } from '@hector/client/pursuits-api';
import type { AdminPursuit, AdminSettings, Model, UpdateAdminSettingsRequest } from '@hector/protocol';
import { useRouter } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { api } from '../app-context';
import { useAppData } from '../chat-ui/app-data';
import { Stepper } from '../notifications/stepper';
import { SettingsPage, useColumnOverhang } from '../settings-ui/settings-page';
import {
  Ellipsis,
  EmptyState,
  Index,
  IndexRow,
  Pressable,
  Section,
  StatusDot,
  Switch,
  Text,
  useIsWide,
  useTheme,
  useToast,
} from '../ui';

type PursuitLimitsPatch = Pick<UpdateAdminSettingsRequest, 'pursuitsPaused' | 'maxSteps' | 'maxMinutes'>;

const LIMIT_STEP = 5;
const STEPS_RANGE = { min: 5, max: 200 };
const MINUTES_RANGE = { min: 5, max: 240 };
const COLUMNS = { date: 52, member: 84, status: 84, steps: 48, tokens: 72 };

function modelText(model: string | null, models: Model[]): string {
  return model === null ? 'no model yet' : modelLabel(model, models).model;
}

function UsageHeader() {
  const { space } = useTheme();
  const cell = (label: string, width?: number, right = false) => (
    <Text
      variant="label"
      tone="ink3"
      style={[width === undefined ? styles.flex : { width }, right && styles.right]}
      numberOfLines={1}
    >
      {label}
    </Text>
  );
  return (
    <View style={[styles.row, { gap: space.md, paddingBottom: space.sm }]}>
      {cell('Date', COLUMNS.date)}
      {cell('Member', COLUMNS.member)}
      {cell('Pursuit')}
      {cell('Status', COLUMNS.status)}
      {cell('Steps', COLUMNS.steps, true)}
      {cell('Tokens', COLUMNS.tokens, true)}
    </View>
  );
}

function UsageRowShell({
  title,
  onOpen,
  style,
  children,
}: {
  title: string;
  onOpen?: () => void;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { c } = useTheme();
  if (onOpen === undefined) {
    return <View style={style}>{children}</View>;
  }
  return (
    <Pressable
      onPress={onOpen}
      hoverStyle={{ backgroundColor: c.wash }}
      accessibilityRole="button"
      accessibilityLabel={title}
      hitSlop={0}
      style={style}
    >
      {children}
    </Pressable>
  );
}

function UsageRow({
  pursuit,
  models,
  now,
  onOpen,
}: {
  pursuit: AdminPursuit;
  models: Model[];
  now: Date;
  onOpen?: () => void;
}) {
  const { space, layout } = useTheme();
  const wide = useIsWide();
  const date = threadTime(pursuit.createdAt, now);
  const model = modelText(pursuit.model, models);
  const status = <StatusDot label={statusWord(pursuit)} tone={statusTone(pursuit)} />;
  if (!wide) {
    return (
      <UsageRowShell
        title={pursuit.title}
        onOpen={onOpen}
        style={[styles.top, { gap: space.md, paddingVertical: space.lg, minHeight: layout.rowMinHeight }]}
      >
        <View style={[styles.flex, { gap: space.xs }]}>
          <Text variant="body" numberOfLines={2}>
            {pursuit.title}
          </Text>
          {status}
          <Text variant="meta" tone="ink3" numberOfLines={1}>
            {`${pursuit.displayName} · ${stepsText(pursuit.steps)} · ${tokensText(pursuit.usage)} · ${model}`}
          </Text>
        </View>
        <Text variant="meta" tone="ink3" style={styles.phoneDate}>
          {date}
        </Text>
      </UsageRowShell>
    );
  }
  return (
    <UsageRowShell
      title={pursuit.title}
      onOpen={onOpen}
      style={[styles.row, { gap: space.md, paddingVertical: space.md, minHeight: layout.rowMinHeight }]}
    >
      <Text variant="meta" tone="ink3" style={{ width: COLUMNS.date }} numberOfLines={1}>
        {date}
      </Text>
      <Text variant="meta" tone="ink2" style={{ width: COLUMNS.member }} numberOfLines={1}>
        {pursuit.displayName}
      </Text>
      <View style={[styles.flex, { gap: space.xxs }]}>
        <Text variant="body" numberOfLines={2} style={styles.title}>
          {pursuit.title}
        </Text>
        <Text variant="meta" tone="ink3" numberOfLines={1}>
          {model}
        </Text>
      </View>
      <View style={{ width: COLUMNS.status }}>{status}</View>
      <Text variant="meta" style={[styles.right, { width: COLUMNS.steps }]} numberOfLines={1}>
        {String(pursuit.steps)}
      </Text>
      <Text variant="meta" style={[styles.right, { width: COLUMNS.tokens }]} numberOfLines={1}>
        {compactNumber(totalTokens(pursuit.usage))}
      </Text>
    </UsageRowShell>
  );
}

export function PursuitsAdminScreen() {
  const toast = useToast();
  const wide = useIsWide();
  const router = useRouter();
  const { me, models } = useAppData();
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [pursuits, setPursuits] = useState<AdminPursuit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logError, setLogError] = useState<string | null>(null);
  const latest = useRef(0);
  const overhang = useColumnOverhang();
  const now = new Date();

  useEffect(() => {
    fetchAdminSettings(api).then(setSettings, (cause: unknown) => setError(errorText(cause)));
    listAdminPursuits(api).then(setPursuits, (cause: unknown) => setLogError(errorText(cause)));
  }, []);

  async function save(patch: PursuitLimitsPatch, message: string): Promise<void> {
    if (settings === null) {
      return;
    }
    const previous = settings;
    const request = latest.current + 1;
    latest.current = request;
    setSettings({ ...settings, ...patch });
    setError(null);
    try {
      const saved = await saveAdminSettings(api, patch);
      if (latest.current === request) {
        setSettings(saved);
        toast(message);
      }
    } catch (cause) {
      if (latest.current === request) {
        setSettings(previous);
        setError(errorText(cause));
      }
    }
  }

  return (
    <SettingsPage
      title="Pursuits"
      eyebrow={
        <Text variant="meta" tone="ink3">
          administration
        </Text>
      }
      lede="Limits for every member's Pursuits, and what each one used."
      backLabel="settings"
    >
      {settings === null ? (
        error === null ? (
          <Ellipsis variant="meta" />
        ) : (
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {error}
          </Text>
        )
      ) : (
        <>
          <Section ordinal="01" label="Kill switch">
            <Index>
              <IndexRow
                title="Pause all Pursuits"
                description="Stops running Pursuits and starts no new ones"
                trailing={
                  <Switch
                    value={settings.pursuitsPaused}
                    onValueChange={(pursuitsPaused) =>
                      void save({ pursuitsPaused }, pursuitsPaused ? 'paused · all pursuits' : 'resumed · pursuits')
                    }
                    accessibilityLabel="Pause all Pursuits"
                  />
                }
              />
            </Index>
            {settings.pursuitsPaused ? (
              <StatusDot label="paused · nothing new starts until you resume" tone="danger" />
            ) : (
              <Text variant="meta" tone="ink2">
                Stopped Pursuits still post what they found. Queued ones wait and run once you resume.
              </Text>
            )}
            {error !== null ? (
              <Text variant="meta" tone="danger" accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
          </Section>

          <Section ordinal="02" label="Limits">
            <Index>
              <IndexRow
                title="Max steps"
                description="Tool steps per Pursuit"
                trailing={
                  <Stepper
                    label="max steps"
                    value={`${settings.maxSteps} steps`}
                    canDecrease={settings.maxSteps > STEPS_RANGE.min}
                    canIncrease={settings.maxSteps < STEPS_RANGE.max}
                    onStep={(direction) => {
                      const maxSteps = settings.maxSteps + direction * LIMIT_STEP;
                      void save({ maxSteps }, `saved · ${maxSteps} steps`);
                    }}
                  />
                }
              />
              <IndexRow
                title="Max minutes"
                description="Wall-clock time per Pursuit"
                trailing={
                  <Stepper
                    label="max minutes"
                    value={`${settings.maxMinutes} min`}
                    canDecrease={settings.maxMinutes > MINUTES_RANGE.min}
                    canIncrease={settings.maxMinutes < MINUTES_RANGE.max}
                    onStep={(direction) => {
                      const maxMinutes = settings.maxMinutes + direction * LIMIT_STEP;
                      void save({ maxMinutes }, `saved · ${maxMinutes} min`);
                    }}
                  />
                }
              />
            </Index>
            <Text variant="meta" tone="ink2">
              Hitting a limit ends the run; Hector gets one last step to write up what it has.
            </Text>
          </Section>
        </>
      )}

      <Section ordinal="03" label="Usage">
        {logError !== null ? (
          <Text variant="meta" tone="danger" accessibilityRole="alert">
            {logError}
          </Text>
        ) : pursuits === null ? (
          <Ellipsis variant="meta" />
        ) : pursuits.length === 0 ? (
          <EmptyState
            label="Usage"
            title="No Pursuits yet."
            body="Every member's Pursuits show up here with what they used."
          />
        ) : (
          <>
            <Text variant="meta" tone="ink2">
              {`${usageTotals(pursuits)} · newest 100`}
            </Text>
            <View style={{ marginRight: -overhang }}>
              {wide ? <UsageHeader /> : null}
              <Index>
                {pursuits.map((pursuit) => (
                  <UsageRow
                    key={pursuit.id}
                    pursuit={pursuit}
                    models={models}
                    now={now}
                    onOpen={pursuit.userId === me?.id ? () => router.push(`/pursuits/${pursuit.id}`) : undefined}
                  />
                ))}
              </Index>
            </View>
          </>
        )}
      </Section>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  right: { textAlign: 'right' },
  top: { flexDirection: 'row', alignItems: 'flex-start' },
  title: { fontSize: 15, lineHeight: 22 },
  phoneDate: { lineHeight: 25 },
});
