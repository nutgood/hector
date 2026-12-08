import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../lib/theme';
import { AppText } from './AppText';

export function HectorMark({ size = 11 }: { size?: number }) {
  const { c } = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: 1.5, backgroundColor: c.primary }}
    />
  );
}

export function BrandTitle() {
  return (
    <View style={styles.row} accessibilityRole="header" accessibilityLabel="Hector">
      <HectorMark size={11} />
      <AppText textRole="headline" weight="medium" style={styles.word}>
        hector
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  word: { letterSpacing: -0.3 },
});
