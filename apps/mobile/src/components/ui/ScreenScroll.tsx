import type { ReactNode } from 'react';
import { RefreshControl, type StyleProp, StyleSheet, type ViewStyle } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

export interface ScreenScrollProps {
  children: ReactNode;
  bottomInset?: number;
  onRefresh?: () => void;
  refreshing?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
}

export function ScreenScroll({
  children,
  bottomInset = 32,
  onRefresh,
  refreshing = false,
  contentStyle,
}: ScreenScrollProps) {
  return (
    <KeyboardAwareScrollView
      bottomOffset={24}
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.content, { paddingBottom: bottomInset }, contentStyle]}
      refreshControl={
        onRefresh === undefined ? undefined : <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
      }
    >
      {children}
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingTop: 12, gap: 22 },
});
