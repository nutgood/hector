import { Children, Fragment, isValidElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { shape, useTheme } from '../../lib/theme';
import { AppText } from './AppText';

export interface ListSectionProps {
  title?: string;
  trailing?: ReactNode;
  footer?: string;
  children: ReactNode;
}

export function ListSection({ title, trailing, footer, children }: ListSectionProps) {
  const { c } = useTheme();
  const rows = Children.toArray(children).filter(isValidElement);
  return (
    <View style={styles.section}>
      {title !== undefined ? (
        <View style={styles.header}>
          <AppText
            textRole="footnote"
            weight="medium"
            tone="foregroundMuted"
            style={styles.title}
            accessibilityRole="header"
          >
            {title}
          </AppText>
          {trailing}
        </View>
      ) : null}
      <View style={[styles.group, { backgroundColor: c.groupedCard }]}>
        {rows.map((row, index) => (
          <Fragment key={row.key ?? index}>
            {index > 0 ? <View style={[styles.separator, { backgroundColor: c.separator }]} /> : null}
            {row}
          </Fragment>
        ))}
      </View>
      {footer !== undefined ? (
        <AppText textRole="footnote" tone="foregroundMuted" style={styles.footer}>
          {footer}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 8,
  },
  title: { flexShrink: 1 },
  group: { borderRadius: shape.group, borderCurve: 'continuous', overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  footer: { paddingHorizontal: 16 },
});
