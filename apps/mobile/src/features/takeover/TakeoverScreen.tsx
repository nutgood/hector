import { decideApproval } from '@hector/client/approvals-api';
import {
  closeKind,
  closeText,
  frameBox,
  frameUri,
  liveStatus,
  type Point,
  type Size,
  scrollEvent,
  textEvent,
  toPagePoint,
} from '@hector/client/browser-live';
import { takeoverTitle } from '@hector/client/browser-tools';
import { errorText } from '@hector/client/format';
import type { BrowserInputEvent } from '@hector/protocol';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  type GestureResponderEvent,
  Image,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../app-context';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { fonts, shape, typography, useTheme } from '../../lib/theme';
import type { RootParamList } from '../../navigation';
import { publishDecision } from '../../state/thread-settings';
import { type BrowserLiveState, useBrowserLive } from './use-browser-live';

const TEXT_FLUSH_MS = 60;
const SCROLL_FLUSH_MS = 90;
const TAP_SLOP = 8;

type Send = (event: BrowserInputEvent) => void;
type Props = NativeStackScreenProps<RootParamList, 'Takeover'>;

const KEYS: { label: string; key: 'Enter' | 'Backspace' | 'Tab' | 'Escape' }[] = [
  { label: 'Return', key: 'Enter' },
  { label: 'Delete', key: 'Backspace' },
  { label: 'Tab', key: 'Tab' },
  { label: 'Esc', key: 'Escape' },
];

function useInputQueue(send: Send) {
  const text = useRef('');
  const scroll = useRef<{ dx: number; dy: number; at: Point | null }>({ dx: 0, dy: 0, at: null });
  const textTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flushText = useCallback((): void => {
    clearTimeout(textTimer.current);
    textTimer.current = undefined;
    const event = textEvent(text.current);
    text.current = '';
    if (event !== null) {
      send(event);
    }
  }, [send]);

  const flushScroll = useCallback((): void => {
    clearTimeout(scrollTimer.current);
    scrollTimer.current = undefined;
    const { dx, dy, at } = scroll.current;
    scroll.current = { dx: 0, dy: 0, at: null };
    const event = scrollEvent(dx, dy, at);
    if (event !== null) {
      send(event);
    }
  }, [send]);

  useEffect(
    () => () => {
      clearTimeout(textTimer.current);
      clearTimeout(scrollTimer.current);
    },
    [],
  );

  return {
    event(event: BrowserInputEvent): void {
      flushScroll();
      if (event.type === 'text') {
        text.current += event.text;
        if (textTimer.current === undefined) {
          textTimer.current = setTimeout(flushText, TEXT_FLUSH_MS);
        }
        return;
      }
      flushText();
      send(event);
    },
    scroll(dx: number, dy: number, at: Point | null): void {
      flushText();
      scroll.current = { dx: scroll.current.dx + dx, dy: scroll.current.dy + dy, at: scroll.current.at ?? at };
      if (scrollTimer.current === undefined) {
        scrollTimer.current = setTimeout(flushScroll, SCROLL_FLUSH_MS);
      }
    },
  };
}

type InputQueue = ReturnType<typeof useInputQueue>;
type Drag = { origin: Point; last: Point; moved: boolean };

function closedDetail(state: BrowserLiveState): string {
  const closed = state.closed ?? { code: 1000, reason: 'ended' };
  const kind = closeKind(closed.code, closed.reason);
  if (kind === 'idle') {
    return 'The browser starts when Hector next uses it.';
  }
  if (kind === 'ended') {
    return 'The stream ended.';
  }
  return kind === 'expired' ? 'Sign in again to watch.' : 'The live view closed.';
}

function FrameSurface({
  state,
  queue,
  watching,
  onReconnect,
}: {
  state: BrowserLiveState;
  queue: InputQueue;
  watching: boolean;
  onReconnect: () => void;
}) {
  const { c } = useTheme();
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const latest = useRef({ size, frame: state.frame, queue });
  latest.current = { size, frame: state.frame, queue };
  const drag = useRef<Drag | null>(null);
  const touchOrigin = useRef<Point>({ x: 0, y: 0 });

  const pagePoint = useCallback((point: Point): Point | null => {
    const { size: view, frame } = latest.current;
    return frame === null ? null : toPagePoint(point, view, frame, 1, { x: 0, y: 0 });
  }, []);

  function onResponderGrant(event: GestureResponderEvent): void {
    const { locationX, locationY, pageX, pageY } = event.nativeEvent;
    touchOrigin.current = { x: pageX - locationX, y: pageY - locationY };
    const point = { x: locationX, y: locationY };
    drag.current = { origin: point, last: point, moved: false };
  }

  function onResponderMove(event: GestureResponderEvent): void {
    const current = drag.current;
    const { size: view, frame, queue: input } = latest.current;
    if (current === null || frame === null) {
      return;
    }
    const point = {
      x: event.nativeEvent.pageX - touchOrigin.current.x,
      y: event.nativeEvent.pageY - touchOrigin.current.y,
    };
    if (!current.moved && Math.hypot(point.x - current.origin.x, point.y - current.origin.y) < TAP_SLOP) {
      return;
    }
    const scale = frameBox(view, frame).scale || 1;
    input.scroll(-(point.x - current.last.x) / scale, -(point.y - current.last.y) / scale, pagePoint(current.origin));
    drag.current = { ...current, last: point, moved: true };
  }

  function onResponderRelease(): void {
    const current = drag.current;
    drag.current = null;
    if (current === null || current.moved) {
      return;
    }
    const point = pagePoint(current.origin);
    if (point !== null) {
      void Haptics.selectionAsync();
      latest.current.queue.event({ type: 'click', x: point.x, y: point.y });
    }
  }

  const box = state.frame === null ? null : frameBox(size, state.frame);
  const closed = state.closed;
  return (
    <View
      accessibilityLabel="Live browser view"
      onLayout={(event) => setSize({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}
      onStartShouldSetResponder={() => latest.current.frame !== null}
      onResponderGrant={onResponderGrant}
      onResponderMove={onResponderMove}
      onResponderRelease={onResponderRelease}
      style={[styles.surface, { backgroundColor: c.groupedCard, borderColor: c.border }]}
    >
      {state.frame !== null && box !== null ? (
        <Image
          source={{ uri: frameUri(state.frame) }}
          fadeDuration={0}
          resizeMode="stretch"
          pointerEvents="none"
          style={[styles.frame, { left: box.x, top: box.y, width: box.width, height: box.height }]}
        />
      ) : null}
      {state.phase === 'connecting' ? (
        <View style={styles.overlay}>
          <ActivityIndicator color={c.foregroundMuted} />
          <AppText textRole="footnote" tone="foregroundMuted">
            Connecting
          </AppText>
        </View>
      ) : null}
      {state.phase === 'closed' ? (
        <View style={[styles.overlay, { backgroundColor: c.backdrop }]}>
          <View style={[styles.message, { backgroundColor: c.card, borderColor: c.border }]}>
            <AppText weight="medium">
              {closed === null ? 'Ended' : closeText(closed.code, closed.reason, watching)}
            </AppText>
            <AppText textRole="footnote" tone="foregroundMuted" style={styles.center}>
              {closedDetail(state)}
            </AppText>
            {closed === null || closeKind(closed.code, closed.reason) !== 'expired' ? (
              <Button label="Reconnect" size="compact" icon="arrow.clockwise" onPress={onReconnect} />
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function KeyboardBar({ queue, disabled }: { queue: InputQueue; disabled: boolean }) {
  const { c } = useTheme();
  const [value, setValue] = useState('');
  const submit = (): void => {
    const event = textEvent(value);
    if (event !== null && !disabled) {
      queue.event(event);
      setValue('');
    }
  };
  return (
    <View style={styles.keyboard}>
      <View style={[styles.typeRow, { backgroundColor: c.input, borderColor: c.inputBorder }]}>
        <TextInput
          value={value}
          onChangeText={setValue}
          onSubmitEditing={submit}
          placeholder="Type into the page"
          placeholderTextColor={c.placeholder}
          selectionColor={c.primary}
          autoCapitalize="none"
          autoCorrect={false}
          submitBehavior="submit"
          returnKeyType="send"
          accessibilityLabel="Text to type into the page"
          style={[styles.typeInput, { color: c.foreground }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send text"
          disabled={disabled || value.length === 0}
          onPress={submit}
          style={[styles.typeSend, { backgroundColor: value.length > 0 && !disabled ? c.primary : c.sendDisabled }]}
        >
          <AppSymbol
            name="tabler.arrow-up"
            size={16}
            color={value.length > 0 && !disabled ? c.primaryForeground : c.foregroundMuted}
          />
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.keys}>
        {KEYS.map((item) => (
          <Pressable
            key={item.key}
            accessibilityRole="button"
            accessibilityLabel={`Press ${item.label}`}
            disabled={disabled}
            onPress={() => queue.event({ type: 'key', key: item.key })}
            style={({ pressed }) => [
              styles.key,
              { backgroundColor: c.groupedCard, opacity: pressed || disabled ? 0.5 : 1 },
            ]}
          >
            <AppText textRole="footnote" weight="medium">
              {item.label}
            </AppText>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

export function TakeoverScreen({ navigation, route }: Props) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { runnerId, runnerName, approvalId, reason, host } = route.params;
  const live = useBrowserLive(runnerId);
  const queue = useInputQueue(live.send);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const watching = approvalId === undefined;
  const state = live.state;
  const title = watching ? 'Live view' : takeoverTitle(reason ?? null, host ?? null);
  const status =
    state.phase === 'live'
      ? liveStatus({ runnerName, frame: state.frame, fps: state.fps })
      : state.phase === 'connecting'
        ? `connecting · ${runnerName}`
        : `${state.closed === null ? 'ended' : closeText(state.closed.code, state.closed.reason, watching)} · ${runnerName}`;
  const dot =
    state.phase === 'live' ? c.successForeground : state.phase === 'connecting' ? c.primary : c.foregroundTertiary;

  async function finish(decision: 'approve' | 'deny'): Promise<void> {
    if (approvalId === undefined) {
      navigation.goBack();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      publishDecision(await decideApproval(api, approvalId, decision));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      navigation.goBack();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.flex, { backgroundColor: c.screen, paddingTop: insets.top }]}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close live view"
          onPress={() => navigation.goBack()}
          hitSlop={8}
          style={[styles.close, { backgroundColor: c.groupedCard }]}
        >
          <AppSymbol name="xmark" size={15} color={c.foreground} weight="semibold" />
        </Pressable>
        <View style={styles.headerText}>
          <AppText weight="bold" numberOfLines={1}>
            {title}
          </AppText>
          <AppText textRole="caption" tone="foregroundMuted" numberOfLines={1}>
            {state.frame?.url ?? 'Waiting for the first frame'}
          </AppText>
        </View>
      </View>
      <View style={styles.stage}>
        <FrameSurface state={state} queue={queue} watching={watching} onReconnect={live.reconnect} />
      </View>
      <View style={styles.status}>
        <View style={[styles.dot, { backgroundColor: dot }]} />
        <AppText
          textRole="caption"
          tone="foregroundMuted"
          numberOfLines={1}
          style={styles.flex}
          accessibilityLiveRegion="polite"
        >
          {status}
        </AppText>
        <AppText textRole="caption" tone="foregroundTertiary">
          Tap to click · drag to scroll
        </AppText>
      </View>
      <KeyboardBar queue={queue} disabled={state.phase !== 'live'} />
      {error !== null ? (
        <View style={styles.error}>
          <Notice message={error} />
        </View>
      ) : null}
      <View style={[styles.actions, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        {watching ? (
          <Button label="Close" fullWidth onPress={() => navigation.goBack()} style={styles.flex} />
        ) : (
          <>
            <Button label="Cancel" fullWidth disabled={busy} onPress={() => void finish('deny')} style={styles.flex} />
            <Button
              label="Done"
              tone="primary"
              icon="checkmark"
              fullWidth
              loading={busy}
              onPress={() => void finish('approve')}
              style={styles.flex}
            />
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, minWidth: 0 },
  stage: { flex: 1, paddingHorizontal: 12 },
  surface: { flex: 1, borderWidth: 1, borderRadius: shape.card, overflow: 'hidden' },
  frame: { position: 'absolute' },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  message: { borderWidth: 1, borderRadius: shape.card, padding: 18, gap: 8, alignItems: 'center', maxWidth: 280 },
  center: { textAlign: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingTop: 10 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  keyboard: { paddingHorizontal: 12, paddingTop: 10, gap: 8 },
  typeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 22,
    paddingLeft: 14,
    paddingRight: 5,
    height: 44,
  },
  typeInput: { flex: 1, ...typography.body, fontFamily: fonts.regular },
  typeSend: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  keys: { gap: 8 },
  key: { borderRadius: 999, paddingHorizontal: 14, height: 32, justifyContent: 'center' },
  error: { paddingHorizontal: 12, paddingTop: 8 },
  actions: { flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingTop: 12 },
});
