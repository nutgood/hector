import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../lib/theme';
import { AppSymbol, type AppSymbolName } from './AppSymbol';
import { AppText } from './AppText';

export interface EmptyStateProps {
  title: string;
  detail: string;
  icon?: AppSymbolName;
  action?: ReactNode;
}

export function EmptyState({ title, detail, icon, action }: EmptyStateProps) {
  const { c } = useTheme();
  return (
    <View style={styles.root}>
      {icon !== undefined ? (
        <View style={[styles.icon, { backgroundColor: c.groupedCard }]}>
          <AppSymbol name={icon} size={26} color={c.foregroundMuted} />
        </View>
      ) : null}
      <AppText textRole="title" weight="bold" style={styles.center}>
        {title}
      </AppText>
      <AppText tone="foregroundMuted" style={[styles.center, styles.detail]}>
        {detail}
      </AppText>
      {action !== undefined ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'center', paddingHorizontal: 32, paddingVertical: 32 },
  icon: { width: 56, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  center: { textAlign: 'center' },
  detail: { marginTop: 8 },
  action: { marginTop: 20 },
});
