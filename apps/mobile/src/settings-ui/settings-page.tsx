import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenHeader, Text, useIsWide, useTheme } from '../ui';

const COLUMN_WIDTH = 640;
const OVERHANG_MAX = 320;

function pageGutter(wide: boolean, space: { xxxl: number; lg: number }): number {
  return wide ? space.xxxl : space.lg;
}

export function useColumnOverhang(): number {
  const { space, layout } = useTheme();
  const wide = useIsWide();
  const { width } = useWindowDimensions();
  if (!wide) {
    return 0;
  }
  const pane = width - layout.sidebarWidth - 2 * pageGutter(wide, space);
  return Math.max(0, Math.min((pane - COLUMN_WIDTH) / 2, OVERHANG_MAX));
}

export interface SettingsPageProps {
  title: string;
  lede?: string;
  notice?: string;
  action?: ReactNode;
  backLabel?: string;
  onBack?: () => void;
  eyebrow?: ReactNode;
  headerRight?: ReactNode;
  phoneHeader?: ReactNode;
  children: ReactNode;
}

export function SettingsPage({
  title,
  lede,
  notice,
  action,
  backLabel,
  onBack,
  eyebrow,
  headerRight,
  phoneHeader,
  children,
}: SettingsPageProps) {
  const { c, space } = useTheme();
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const gutter = pageGutter(wide, space);

  return (
    <View style={[styles.flex, { backgroundColor: c.bg, paddingTop: wide ? 0 : insets.top }]}>
      {wide ? null : phoneHeader !== undefined ? (
        phoneHeader
      ) : (
        <ScreenHeader
          back
          onBack={onBack}
          right={headerRight}
          left={
            <Text variant="mono" tone="ink3" style={styles.flex}>
              {backLabel ?? ''}
            </Text>
          }
        />
      )}
      <ScrollView
        style={styles.flex}
        contentContainerStyle={{
          paddingHorizontal: gutter,
          paddingTop: wide ? space.huge : space.xxl,
          paddingBottom: space.huge + insets.bottom,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ width: '100%', maxWidth: COLUMN_WIDTH, alignSelf: 'center' }}>
          <View style={{ gap: space.md, marginBottom: space.xxxl }}>
            {eyebrow}
            <Text variant={wide ? 'display' : 'title'} accessibilityRole="header">
              {title}
            </Text>
            {lede !== undefined ? (
              <Text variant="body" tone="ink2">
                {lede}
              </Text>
            ) : null}
            {notice !== undefined ? (
              <Text variant="meta" tone="ink2">
                {notice}
              </Text>
            ) : null}
            {action !== undefined ? <View style={{ marginTop: space.md }}>{action}</View> : null}
          </View>
          <View style={{ gap: space.xxxl }}>{children}</View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
});
