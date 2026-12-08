import { StyleSheet, View } from 'react-native';
import { shape, useTheme } from '../../lib/theme';
import { AppSymbol } from './AppSymbol';
import { AppText } from './AppText';

export interface NoticeProps {
  message: string;
  tone?: 'danger' | 'warning';
}

export function Notice({ message, tone = 'danger' }: NoticeProps) {
  const { c } = useTheme();
  const danger = tone === 'danger';
  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.root,
        {
          backgroundColor: danger ? c.danger : c.warning,
          borderColor: danger ? c.dangerBorder : c.warningBorder,
        },
      ]}
    >
      <AppSymbol
        name={danger ? 'exclamationmark.circle' : 'exclamationmark.triangle'}
        size={16}
        color={danger ? c.dangerForeground : c.warningForeground}
      />
      <AppText textRole="footnote" tone={danger ? 'dangerForeground' : 'warningForeground'} style={styles.text}>
        {message}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: shape.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  text: { flex: 1, minWidth: 0 },
});
