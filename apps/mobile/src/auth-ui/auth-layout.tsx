import type { ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ButtonFillContext, Rule, Text, useIsWide, useTheme, Wordmark } from '../ui';

const CONTENT_WIDTH = 1200;
const COLUMN_WIDTH = 560;

export function webHost(): string {
  return Platform.OS === 'web' && typeof location !== 'undefined' ? location.hostname : 'hector';
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'hector';
  }
}

export interface AuthLayoutProps {
  children: ReactNode;
  host: string;
  status?: string;
}

export function AuthLayout({ children, host, status = 'invite only' }: AuthLayoutProps) {
  const { c, space } = useTheme();
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const gutter = wide ? Math.max(space.xxxl, (width - CONTENT_WIDTH) / 2) : space.xl;

  return (
    <View style={[styles.flex, { backgroundColor: c.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.scroll,
          {
            paddingHorizontal: gutter,
            paddingTop: wide ? Math.round(height * 0.16) : space.xxxl,
            paddingBottom: space.xxxl,
            justifyContent: wide ? 'flex-start' : 'center',
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ width: '100%', maxWidth: COLUMN_WIDTH, gap: space.xxxl }}>
          <Wordmark size={28} />
          <View style={{ gap: space.xl }}>{children}</View>
        </View>
      </ScrollView>
      <Rule />
      <View style={[styles.footer, { paddingHorizontal: gutter, height: wide ? 56 : 48, gap: space.lg }]}>
        <Text variant="meta" tone="ink3" numberOfLines={1} style={styles.flex}>
          <Text variant="meta" tone="accent">
            hector
          </Text>
          {`@${host}:~$ ${status}`}
        </Text>
        {wide ? (
          <Text variant="meta" tone="ink3">
            passkeys · webauthn
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function Hero({ text }: { text: string }) {
  const wide = useIsWide();
  return (
    <Text variant={wide ? 'hero' : 'display'} accessibilityRole="header">
      {text}
    </Text>
  );
}

export function Lede({ text }: { text: string }) {
  const { space } = useTheme();
  return (
    <Text variant="body" tone="ink2" style={{ fontSize: 17, lineHeight: 27, maxWidth: 480, marginTop: -space.xs }}>
      {text}
    </Text>
  );
}

export function Actions({ children }: { children: ReactNode }) {
  const { space } = useTheme();
  const wide = useIsWide();
  return (
    <ButtonFillContext.Provider value={!wide}>
      <View style={[wide ? styles.actions : styles.stack, { gap: space.md, marginTop: space.md }]}>{children}</View>
    </ButtonFillContext.Provider>
  );
}

export function ErrorLine({ message }: { message: string | null }) {
  if (message === null) {
    return null;
  }
  return (
    <Text variant="meta" tone="danger" accessibilityRole="alert">
      {message}
    </Text>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 1 },
  footer: { flexDirection: 'row', alignItems: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  stack: { alignItems: 'stretch' },
});
