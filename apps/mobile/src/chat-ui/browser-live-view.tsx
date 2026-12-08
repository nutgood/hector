import type { BrowserInputEvent } from '@hector/protocol';
import { X } from 'lucide-react-native';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  type GestureResponderEvent,
  Image,
  type LayoutChangeEvent,
  Modal,
  Platform,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  closeKind,
  closeText,
  frameUri,
  keyEvent,
  letterbox,
  liveStatus,
  type Point,
  type Size,
  scrollEvent,
  textEvent,
  toPagePoint,
} from '../browser-live';
import { Button, Ellipsis, IconButton, Pressable, Rule, Text, useIsWide, useTheme } from '../ui';
import { palettes } from '../ui/theme';
import { takeoverTitle } from './browser-tools';
import { type BrowserLiveState, useBrowserLive } from './use-browser-live';

const TEXT_FLUSH_MS = 60;
const SCROLL_FLUSH_MS = 90;
const TAP_SLOP = 8;
const WIDE_MAX_WIDTH = 1240;
const WIDE_MARGIN = 48;
const FRAME_BG = '#000000';
const PLACEHOLDER_FRAME = { w: 16, h: 10 };
const onFrame = palettes.dark;

export interface LiveTakeover {
  approvalId: string;
  reason: string | null;
  host: string | null;
}

type Send = (event: BrowserInputEvent) => void;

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

function wheelPixels(event: WheelEvent, pageHeight: number): { dx: number; dy: number } {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pageHeight : 1;
  return { dx: event.deltaX * unit, dy: event.deltaY * unit };
}

function isHTMLElement(node: unknown): node is HTMLElement {
  return typeof HTMLElement !== 'undefined' && node instanceof HTMLElement;
}

interface FrameSurfaceProps {
  state: BrowserLiveState;
  queue: InputQueue;
  watching: boolean;
  onReconnect: () => void;
  wide: boolean;
  caption?: ReactNode;
}

const CAPTION_SPACE = 52;

function FrameSurface({ state, queue, watching, onReconnect, wide, caption }: FrameSurfaceProps) {
  const { c, space, border } = useTheme();
  const [area, setArea] = useState<Size>({ width: 0, height: 0 });
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [focused, setFocused] = useState(false);
  const nodeRef = useRef<ViewInstance>(null);
  const latest = useRef({ size, frame: state.frame, queue });
  latest.current = { size, frame: state.frame, queue };
  const gesture = useRef<{ x: number; y: number; pageX: number; pageY: number; moved: boolean } | null>(null);
  const interactive = state.phase === 'live' && state.frame !== null;

  useEffect(() => {
    const node: unknown = nodeRef.current;
    if (Platform.OS !== 'web' || !isHTMLElement(node)) {
      return;
    }
    node.tabIndex = 0;
    const local = (event: MouseEvent): Point => {
      const rect = node.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const onClick = (event: MouseEvent): void => {
      const { size: view, frame, queue: input } = latest.current;
      if (frame === null) {
        return;
      }
      node.focus();
      const point = toPagePoint(local(event), view, frame);
      if (point !== null) {
        input.event({ type: 'click', x: point.x, y: point.y });
      }
    };
    const onWheel = (event: WheelEvent): void => {
      const { size: view, frame, queue: input } = latest.current;
      if (frame === null) {
        return;
      }
      event.preventDefault();
      const { dx, dy } = wheelPixels(event, frame.h);
      input.scroll(dx, dy, toPagePoint(local(event), view, frame));
    };
    const onKey = (event: KeyboardEvent): void => {
      if (latest.current.frame === null) {
        return;
      }
      const input = keyEvent(event.key, event.ctrlKey || event.metaKey || event.altKey);
      if (input !== null) {
        event.preventDefault();
        latest.current.queue.event(input);
      }
    };
    const onFocus = (): void => setFocused(true);
    const onBlur = (): void => setFocused(false);
    node.addEventListener('click', onClick);
    node.addEventListener('wheel', onWheel, { passive: false });
    node.addEventListener('keydown', onKey);
    node.addEventListener('focus', onFocus);
    node.addEventListener('blur', onBlur);
    return () => {
      node.removeEventListener('click', onClick);
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('keydown', onKey);
      node.removeEventListener('focus', onFocus);
      node.removeEventListener('blur', onBlur);
    };
  }, []);

  const nativeTouch =
    Platform.OS === 'web'
      ? {}
      : {
          onStartShouldSetResponder: () => latest.current.frame !== null,
          onResponderGrant: (event: GestureResponderEvent) => {
            const { locationX, locationY, pageX, pageY } = event.nativeEvent;
            gesture.current = { x: locationX, y: locationY, pageX, pageY, moved: false };
          },
          onResponderMove: (event: GestureResponderEvent) => {
            const start = gesture.current;
            const { size: view, frame, queue: input } = latest.current;
            if (start === null || frame === null) {
              return;
            }
            const dx = event.nativeEvent.pageX - start.pageX;
            const dy = event.nativeEvent.pageY - start.pageY;
            if (!start.moved && Math.hypot(dx, dy) < TAP_SLOP) {
              return;
            }
            const scale = letterbox(view, frame).scale || 1;
            input.scroll(-dx / scale, -dy / scale, toPagePoint(start, view, frame));
            gesture.current = { ...start, pageX: event.nativeEvent.pageX, pageY: event.nativeEvent.pageY, moved: true };
          },
          onResponderRelease: () => {
            const start = gesture.current;
            gesture.current = null;
            const { size: view, frame, queue: input } = latest.current;
            if (start === null || start.moved || frame === null) {
              return;
            }
            const point = toPagePoint(start, view, frame);
            if (point !== null) {
              input.event({ type: 'click', x: point.x, y: point.y });
            }
          },
        };

  const box = state.frame === null ? null : letterbox(size, state.frame);
  const edge = border.hairline * 2;
  const fit = letterbox(
    { width: area.width - edge, height: area.height - edge - (caption === undefined ? 0 : CAPTION_SPACE) },
    state.frame ?? PLACEHOLDER_FRAME,
  );
  return (
    <View
      onLayout={(event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        setArea({ width, height });
      }}
      style={[styles.area, { justifyContent: wide ? 'center' : 'flex-start' }]}
    >
      <View style={{ width: fit.width + edge, gap: space.md }}>
        <View style={{ borderWidth: border.hairline, borderColor: c.line }}>
          <View
            ref={nodeRef}
            accessibilityLabel="Live browser view"
            onLayout={(event: LayoutChangeEvent) => {
              const { width, height } = event.nativeEvent.layout;
              setSize({ width, height });
            }}
            style={[
              styles.surface,
              { width: fit.width, height: fit.height, backgroundColor: FRAME_BG },
              Platform.OS === 'web' ? webFrame(interactive, focused ? c.accent : null, border.hairline) : null,
            ]}
            {...nativeTouch}
          >
            {state.frame !== null && box !== null ? (
              <Image
                source={{ uri: frameUri(state.frame) }}
                fadeDuration={0}
                resizeMode="stretch"
                pointerEvents="none"
                accessibilityIgnoresInvertColors
                style={[styles.frame, { left: box.x, top: box.y, width: box.width, height: box.height }]}
              />
            ) : null}
            {state.phase !== 'live' ? (
              <View pointerEvents="box-none" style={[styles.overlay, { gap: space.md, padding: space.xl }]}>
                <FrameMessage
                  state={state}
                  watching={watching}
                  onReconnect={onReconnect}
                  dimmed={state.frame !== null}
                />
              </View>
            ) : null}
          </View>
        </View>
        {caption}
      </View>
    </View>
  );
}

function webFrame(interactive: boolean, ring: string | null, width: number) {
  return {
    cursor: interactive ? 'crosshair' : 'default',
    outlineStyle: 'solid',
    outlineWidth: ring === null ? 0 : width,
    outlineColor: ring ?? FRAME_BG,
  } as const;
}

function FrameMessage({
  state,
  watching,
  onReconnect,
  dimmed,
}: {
  state: BrowserLiveState;
  watching: boolean;
  onReconnect: () => void;
  dimmed: boolean;
}) {
  const { space, border } = useTheme();
  if (state.phase === 'connecting') {
    return (
      <View style={[styles.message, dimmed && { backgroundColor: 'rgba(0,0,0,0.72)', padding: space.md }]}>
        <Text variant="mono" style={{ color: onFrame.ink }}>
          connecting
          <Ellipsis variant="mono" color={onFrame.ink} />
        </Text>
      </View>
    );
  }
  const closed = state.closed ?? { code: 1000, reason: 'ended' };
  const kind = closeKind(closed.code, closed.reason);
  const detail =
    kind === 'idle'
      ? 'The browser starts when Hector next uses it.'
      : kind === 'ended'
        ? 'The stream ended.'
        : kind === 'expired'
          ? 'Sign in again to watch.'
          : 'The live view closed.';
  return (
    <View style={[styles.message, { gap: space.sm, backgroundColor: 'rgba(0,0,0,0.72)', padding: space.md }]}>
      <Text variant="mono" style={{ color: onFrame.ink }}>
        {closeText(closed.code, closed.reason, watching)}
      </Text>
      <Text variant="meta" style={{ color: onFrame.ink2 }}>
        {detail}
      </Text>
      {kind !== 'expired' ? (
        <Pressable
          onPress={onReconnect}
          accessibilityRole="button"
          accessibilityLabel="Reconnect"
          hoverStyle={{ borderColor: onFrame.ink2 }}
          style={[
            styles.reconnect,
            { borderWidth: border.hairline, borderColor: onFrame.lineStrong, paddingHorizontal: space.md },
          ]}
        >
          <Text variant="meta" style={{ color: onFrame.ink }}>
            Reconnect
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function StatusLine({
  state,
  runnerName,
  watching,
}: {
  state: BrowserLiveState;
  runnerName: string;
  watching: boolean;
}) {
  const { c, space } = useTheme();
  const closed = state.closed;
  const tone =
    state.phase === 'live'
      ? c.success
      : state.phase === 'connecting'
        ? c.accent
        : closed !== null && closeKind(closed.code, closed.reason) === 'failed'
          ? c.danger
          : c.ink3;
  const label =
    state.phase === 'live'
      ? liveStatus({ runnerName, frame: state.frame, fps: state.fps })
      : state.phase === 'connecting'
        ? `connecting · ${runnerName}`
        : `${closed === null ? 'ended' : closeText(closed.code, closed.reason, watching)} · ${runnerName}`;
  return (
    <View style={[styles.row, styles.shrink, { gap: space.sm }]}>
      <View style={[styles.dot, { backgroundColor: tone }]} />
      <Text variant="meta" tone="ink2" numberOfLines={1} style={styles.shrink} accessibilityLiveRegion="polite">
        {label}
      </Text>
      {state.inputError !== null ? (
        <Text variant="meta" tone="danger" numberOfLines={1}>
          {`input · ${state.inputError.replace(/_/g, ' ')}`}
        </Text>
      ) : null}
    </View>
  );
}

function UrlBar({ url }: { url: string | null }) {
  const { c, space, border } = useTheme();
  return (
    <View
      style={[
        styles.row,
        {
          height: 34,
          gap: space.sm,
          paddingHorizontal: space.md,
          backgroundColor: c.sunken,
          borderWidth: border.hairline,
          borderColor: c.line,
        },
      ]}
    >
      <Text variant="micro" tone="ink3">
        URL
      </Text>
      <Text variant="meta" tone={url === null ? 'ink3' : 'ink2'} numberOfLines={1} selectable style={styles.shrink}>
        {url ?? 'waiting for the first frame'}
      </Text>
    </View>
  );
}

const PHONE_KEYS: { label: string; a11y: string; key: 'Enter' | 'Backspace' | 'Tab' | 'Escape' }[] = [
  { label: 'Enter', a11y: 'Enter', key: 'Enter' },
  { label: 'Bksp', a11y: 'Backspace', key: 'Backspace' },
  { label: 'Tab', a11y: 'Tab', key: 'Tab' },
  { label: 'Esc', a11y: 'Escape', key: 'Escape' },
];

function KeyboardRow({ queue, disabled }: { queue: InputQueue; disabled: boolean }) {
  const { c, space, border, type, layout } = useTheme();
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const submit = (): void => {
    const event = textEvent(value);
    if (event !== null && !disabled) {
      queue.event(event);
      setValue('');
    }
  };
  return (
    <View style={{ gap: space.sm }}>
      <View style={[styles.row, { gap: space.sm }]}>
        <View
          style={[
            styles.row,
            styles.shrink,
            styles.grow,
            {
              height: layout.controlHeight,
              paddingHorizontal: space.md,
              backgroundColor: c.surface,
              borderWidth: border.hairline,
              borderColor: focused ? c.ink : c.line,
            },
          ]}
        >
          <TextInput
            value={value}
            onChangeText={setValue}
            onSubmitEditing={submit}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="Type into the page"
            placeholderTextColor={c.ink3}
            autoCapitalize="none"
            autoCorrect={false}
            submitBehavior="submit"
            returnKeyType="send"
            accessibilityLabel="Text to type into the page"
            style={[type.mono, styles.grow, { color: c.ink, height: layout.controlHeight - 2, outlineWidth: 0 }]}
          />
        </View>
        <Button label="Send" arrow disabled={disabled || value.length === 0} onPress={submit} />
      </View>
      <View style={[styles.row, { borderWidth: border.hairline, borderColor: c.line }]}>
        {PHONE_KEYS.map((item, index) => (
          <View key={item.key} style={[styles.grow, styles.row]}>
            {index > 0 ? <View style={[styles.keyRule, { backgroundColor: c.line }]} /> : null}
            <Pressable
              onPress={() => queue.event({ type: 'key', key: item.key })}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`Press ${item.a11y}`}
              hoverStyle={{ backgroundColor: c.wash }}
              style={[styles.key, styles.grow]}
            >
              <Text variant="meta" tone={disabled ? 'ink3' : 'ink'}>
                {item.label}
              </Text>
            </Pressable>
          </View>
        ))}
      </View>
    </View>
  );
}

export interface LivePanelProps {
  state: BrowserLiveState;
  send: Send;
  onReconnect: () => void;
  runnerName: string;
  takeover: LiveTakeover | null;
  busy: boolean;
  onDone: () => void;
  onCancel: () => void;
  onClose: () => void;
}

export function LivePanel({
  state,
  send,
  onReconnect,
  runnerName,
  takeover,
  busy,
  onDone,
  onCancel,
  onClose,
}: LivePanelProps) {
  const { c, space, layout } = useTheme();
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const queue = useInputQueue(send);
  const watching = takeover === null;
  const disabled = state.phase !== 'live';
  const title = takeover === null ? 'Live view' : `Take over · ${takeoverTitle(takeover.reason, takeover.host)}`;
  const gutter = wide ? space.xl : space.lg;

  let actions: ReactNode;
  if (takeover === null) {
    actions = (
      <Button
        label="Close"
        variant="secondary"
        size={wide ? 'sm' : 'md'}
        fill={!wide}
        style={wide ? styles.action : styles.grow}
        onPress={onClose}
      />
    );
  } else {
    actions = (
      <>
        <Button
          label="Cancel"
          variant="secondary"
          size={wide ? 'sm' : 'md'}
          disabled={busy}
          fill={!wide}
          style={wide ? styles.action : styles.grow}
          onPress={onCancel}
        />
        <Button
          label="Done"
          arrow
          size={wide ? 'sm' : 'md'}
          loading={busy}
          disabled={busy}
          fill={!wide}
          style={wide ? styles.actionWide : styles.grow}
          onPress={onDone}
        />
      </>
    );
  }

  return (
    <View style={[styles.flex, { backgroundColor: c.bg, paddingTop: wide ? 0 : insets.top }]}>
      <View style={[styles.row, { height: layout.rowMinHeight, paddingLeft: gutter, paddingRight: space.md }]}>
        <Text variant="monoStrong" numberOfLines={1} style={styles.flex}>
          {title}
        </Text>
        <IconButton icon={X} onPress={onClose} accessibilityLabel="Close live view" />
      </View>
      <Rule />
      <View style={{ paddingHorizontal: gutter, paddingVertical: space.md }}>
        <UrlBar url={state.frame?.url ?? null} />
      </View>
      <View style={[styles.flex, { paddingHorizontal: gutter, paddingBottom: wide ? space.md : 0 }]}>
        <FrameSurface
          state={state}
          queue={queue}
          watching={watching}
          onReconnect={onReconnect}
          wide={wide}
          caption={
            wide ? undefined : (
              <View style={{ gap: space.xs }}>
                <StatusLine state={state} runnerName={runnerName} watching={watching} />
                <Text variant="meta" tone="ink3">
                  tap to click · drag to scroll · type below
                </Text>
              </View>
            )
          }
        />
      </View>
      {wide ? null : (
        <View style={{ paddingHorizontal: gutter, paddingTop: space.md }}>
          <KeyboardRow queue={queue} disabled={disabled} />
        </View>
      )}
      {wide ? null : <View style={{ height: space.md }} />}
      <Rule />
      <View
        style={[
          styles.row,
          {
            gap: space.md,
            paddingHorizontal: gutter,
            paddingTop: space.md,
            paddingBottom: space.md + (wide ? 0 : insets.bottom),
          },
        ]}
      >
        {wide ? (
          <View style={[styles.row, styles.flex, { gap: space.xl }]}>
            <StatusLine state={state} runnerName={runnerName} watching={watching} />
            <View style={styles.flex} />
            <Text variant="meta" tone="ink3" numberOfLines={1} style={styles.hint}>
              click to use the page · keys go to it while focused
            </Text>
          </View>
        ) : null}
        {actions}
      </View>
    </View>
  );
}

export interface BrowserLiveViewProps {
  visible: boolean;
  runner: { id: string; name: string } | null;
  takeover: LiveTakeover | null;
  busy?: boolean;
  onDone: () => void;
  onCancel: () => void;
  onClose: () => void;
}

export function BrowserLiveView({
  visible,
  runner,
  takeover,
  busy = false,
  onDone,
  onCancel,
  onClose,
}: BrowserLiveViewProps) {
  const { c, border } = useTheme();
  const wide = useIsWide();
  const window = useWindowDimensions();
  const live = useBrowserLive(visible && runner !== null ? runner.id : null);
  const width = Math.min(WIDE_MAX_WIDTH, window.width - WIDE_MARGIN * 2);
  const height = Math.min(Math.round(width * 0.72), window.height - WIDE_MARGIN * 2);
  return (
    <Modal visible={visible} transparent={wide} animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.host, wide && { backgroundColor: c.scrim }]}>
        <View
          accessibilityViewIsModal
          style={
            wide
              ? { width, height, borderWidth: border.hairline, borderColor: c.lineStrong, backgroundColor: c.bg }
              : styles.full
          }
        >
          <LivePanel
            state={live.state}
            send={live.send}
            onReconnect={live.reconnect}
            runnerName={runner?.name ?? 'runner'}
            takeover={takeover}
            busy={busy}
            onDone={onDone}
            onCancel={onCancel}
            onClose={onClose}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  grow: { flexGrow: 1, flexBasis: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  row: { flexDirection: 'row', alignItems: 'center' },
  host: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  full: { flex: 1, alignSelf: 'stretch' },
  area: { flex: 1, alignItems: 'center', overflow: 'hidden' },
  surface: { overflow: 'hidden' },
  frame: { position: 'absolute' },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  message: { alignItems: 'center' },
  reconnect: { height: 30, justifyContent: 'center', marginTop: 4 },
  dot: { width: 6, height: 6 },
  hint: { flexShrink: 1, minWidth: 0 },
  key: { height: 40, alignItems: 'center', justifyContent: 'center' },
  keyRule: { width: 1, alignSelf: 'stretch' },
  action: { minWidth: 112 },
  actionWide: { minWidth: 136 },
});
