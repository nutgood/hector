import { ScrollView, StyleSheet, View } from 'react-native';
import { AppText } from '../../components/ui/AppText';
import { shape, useTheme } from '../../lib/theme';
import { T3_CODE_LICENSE, T3_CODE_NOTICE } from './t3code-license';

export function LicensesScreen() {
  const { c } = useTheme();
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      <AppText textRole="footnote" tone="foregroundMuted">
        {T3_CODE_NOTICE}
      </AppText>
      <View style={[styles.card, { backgroundColor: c.groupedCard }]}>
        <AppText textRole="caption" mono selectable tone="foreground">
          {T3_CODE_LICENSE}
        </AppText>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 14 },
  card: { borderRadius: shape.group, padding: 16 },
});
