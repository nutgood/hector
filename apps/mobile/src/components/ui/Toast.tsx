import * as Haptics from 'expo-haptics';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../lib/theme';
import { createStore, useStore } from '../../state/store';
import { AppSymbol } from './AppSymbol';
import { AppText } from './AppText';
import { GlassSurface } from './GlassSurface';

type ToastTone = 'success' | 'error';

interface ToastEntry {
  id: number;
  tone: ToastTone;
  title: string;
  detail?: string;
}

const VISIBLE_MS = 2600;
const toasts = createStore<ToastEntry[]>([]);
let nextId = 0;

function dismiss(id: number): void {
  toasts.set(toasts.get().filter((entry) => entry.id !== id));
}

function show(tone: ToastTone, title: string, detail?: string): void {
  nextId += 1;
  const entry: ToastEntry = { id: nextId, tone, title, ...(detail === undefined ? {} : { detail }) };
  toasts.set([...toasts.get().slice(-1), entry]);
  void Haptics.notificationAsync(
    tone === 'success' ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error,
  );
}

export const toast = {
  success: (title: string, detail?: string) => show('success', title, detail),
  error: (title: string, detail?: string) => show('error', title, detail),
};

function ToastView({ entry }: { entry: ToastEntry }) {
  const { c } = useTheme();
  useEffect(() => {
    const timer = setTimeout(() => dismiss(entry.id), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [entry.id]);
  const error = entry.tone === 'error';
  return (
    <Animated.View entering={FadeInUp.duration(220)} exiting={FadeOutUp.duration(180)} layout={LinearTransition}>
      <GlassSurface radius={22} style={styles.toast}>
        <View accessibilityRole="alert" style={styles.row}>
          <AppSymbol
            name={error ? 'exclamationmark.circle.fill' : 'checkmark.circle.fill'}
            size={18}
            color={error ? c.dangerForeground : c.successForeground}
          />
          <View style={styles.text}>
            <AppText textRole="footnote" weight="medium" numberOfLines={1}>
              {entry.title}
            </AppText>
            {entry.detail !== undefined ? (
              <AppText textRole="label" tone="foregroundMuted" numberOfLines={2}>
                {entry.detail}
              </AppText>
            ) : null}
          </View>
        </View>
      </GlassSurface>
    </Animated.View>
  );
}

export function ToastHost() {
  const entries = useStore(toasts);
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="none" style={[styles.host, { top: insets.top + 6 }]}>
      {entries.map((entry) => (
        <ToastView key={entry.id} entry={entry} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 16, right: 16, alignItems: 'center', gap: 8 },
  toast: { maxWidth: 420, alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 11 },
  text: { flexShrink: 1, minWidth: 0 },
});
