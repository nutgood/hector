import type { ReactNode } from 'react';
import { ScrollView, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { shape, useTheme } from '../../lib/theme';
import { AppSymbol, type AppSymbolName } from './AppSymbol';
import { AppText, type TextTone } from './AppText';

export interface CardProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  alert?: boolean;
}

export function Card({ children, style, accessibilityLabel, alert = false }: CardProps) {
  const { c } = useTheme();
  return (
    <View
      accessibilityRole={alert ? 'alert' : undefined}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.card,
        alert ? [styles.request, { backgroundColor: c.cardAlt }] : { backgroundColor: c.card },
        { borderColor: c.border },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function CardEyebrow({ label, trailing }: { label: string; trailing?: ReactNode }) {
  return (
    <View style={styles.eyebrowRow}>
      <AppText textRole="caption" weight="bold" tone="foregroundMuted" style={styles.eyebrow}>
        {label.toUpperCase()}
      </AppText>
      {trailing}
    </View>
  );
}

export interface StatusLineProps {
  icon: AppSymbolName;
  label: string;
  tone: TextTone;
  trailing?: string;
}

export function StatusLine({ icon, label, tone, trailing }: StatusLineProps) {
  const { c } = useTheme();
  return (
    <View style={styles.status}>
      <AppSymbol name={icon} size={14} color={c[tone]} />
      <AppText textRole="footnote" weight="medium" tone={tone} numberOfLines={1} style={styles.shrink}>
        {label}
      </AppText>
      {trailing !== undefined ? (
        <AppText textRole="footnote" tone="foregroundTertiary">
          {trailing}
        </AppText>
      ) : null}
    </View>
  );
}

export function Pill({ label, tone = 'foregroundMuted' }: { label: string; tone?: TextTone }) {
  const { c } = useTheme();
  return (
    <View style={[styles.pill, { backgroundColor: c.groupedCard }]}>
      <AppText textRole="caption" weight="medium" tone={tone} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

export function CodeBox({ value, maxHeight }: { value: string; maxHeight?: number }) {
  const { c } = useTheme();
  const text = (
    <AppText textRole="label" mono selectable>
      {value}
    </AppText>
  );
  if (maxHeight === undefined) {
    return <View style={[styles.code, { backgroundColor: c.subtle, borderColor: c.border }]}>{text}</View>;
  }
  return (
    <ScrollView
      nestedScrollEnabled
      style={[styles.codeFrame, { maxHeight, backgroundColor: c.subtle, borderColor: c.border }]}
      contentContainerStyle={styles.codeContent}
    >
      {text}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: shape.card, borderCurve: 'continuous', padding: 16, gap: 12 },
  request: { borderRadius: 20, gap: 10 },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 20 },
  eyebrow: { letterSpacing: 1.1, flexShrink: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  shrink: { flexShrink: 1 },
  pill: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  code: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  codeFrame: { borderWidth: 1, borderRadius: 12, flexGrow: 0 },
  codeContent: { paddingHorizontal: 12, paddingVertical: 10 },
});
