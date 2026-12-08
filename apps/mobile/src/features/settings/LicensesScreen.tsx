import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSymbol } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { shape, useTheme } from '../../lib/theme';
import { T3_CODE_LICENSE, T3_CODE_NOTICE, T3_CODE_SOURCE_URL } from './t3code-license';

// The notice is hard-wrapped at 80 columns; joining each paragraph lets it wrap to the phone's width instead.
function reflowed(text: string): string {
  return text.replace(/(?<!\n)\n(?!\n)/g, ' ');
}

export function LicensesScreen() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 18) + 18 }]}
    >
      <View style={styles.header}>
        <AppText textRole="largeTitle" weight="bold" accessibilityRole="header">
          T3 Code · MIT
        </AppText>
        <AppText tone="foregroundMuted">{T3_CODE_NOTICE}</AppText>
        <Pressable
          accessibilityRole="link"
          accessibilityHint="Opens the project website"
          onPress={() => void Linking.openURL(T3_CODE_SOURCE_URL).catch(() => undefined)}
          style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}
        >
          <AppText weight="medium" tone="primaryText">
            Project source
          </AppText>
          <AppSymbol name="arrow.up.right" size={16} color={c.primaryText} weight="semibold" />
        </Pressable>
      </View>
      <View style={[styles.card, { backgroundColor: c.groupedCard }]}>
        <AppText mono selectable style={styles.license}>
          {reflowed(T3_CODE_LICENSE)}
        </AppText>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingTop: 16, gap: 20 },
  header: { gap: 8, paddingHorizontal: 4 },
  link: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' },
  card: { borderRadius: shape.group, borderCurve: 'continuous', padding: 16, overflow: 'hidden' },
  license: { fontSize: 16, lineHeight: 24 },
});
