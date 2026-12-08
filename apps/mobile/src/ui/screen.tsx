import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ScrollView, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './icon-button';
import { Text } from './text';
import { useTheme } from './theme-provider';

export interface ScreenProps {
  children: ReactNode;
  title?: string;
  back?: boolean;
  onBack?: () => void;
  right?: ReactNode;
  scroll?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
}

export function Screen({ children, title, back = false, onBack, right, scroll = false, contentStyle }: ScreenProps) {
  const { c, space, layout } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const showHeader = title !== undefined || right !== undefined || back;

  const body = scroll ? (
    <ScrollView
      contentContainerStyle={[{ flexGrow: 1 }, contentStyle]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flex, contentStyle]}>{children}</View>
  );

  return (
    <View style={[styles.flex, { backgroundColor: c.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      {showHeader ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.md,
            minHeight: layout.rowMinHeight,
            paddingHorizontal: space.lg,
          }}
        >
          <View style={[styles.slot, { gap: space.md }]}>
            {back ? (
              <IconButton icon={ArrowLeft} onPress={onBack ?? (() => router.back())} accessibilityLabel="Back" />
            ) : null}
          </View>
          {title !== undefined ? (
            <Text variant="heading" numberOfLines={1} style={{ flex: 1, textAlign: 'center' }}>
              {title}
            </Text>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          <View style={[styles.slot, { justifyContent: 'flex-end' }]}>{right}</View>
        </View>
      ) : null}
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  slot: {
    minWidth: 36,
    flexDirection: 'row',
    alignItems: 'center',
  },
});
