import { useRouter } from 'expo-router';
import { ArrowLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ScrollView, type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './icon-button';
import { Rule } from './rule';
import { Text } from './text';
import { useTheme } from './theme-provider';

export interface ScreenHeaderProps {
  title?: string;
  monoTitle?: boolean;
  back?: boolean;
  onBack?: () => void;
  left?: ReactNode;
  right?: ReactNode;
}

export function ScreenHeader({ title, monoTitle = false, back = false, onBack, left, right }: ScreenHeaderProps) {
  const { space, layout } = useTheme();
  const router = useRouter();

  function goBack(): void {
    if (onBack !== undefined) {
      onBack();
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/threads');
    }
  }

  return (
    <View>
      <View
        style={[
          styles.header,
          {
            gap: space.sm,
            height: layout.headerHeight,
            paddingLeft: back ? space.sm : space.lg,
            paddingRight: space.sm,
          },
        ]}
      >
        {back ? <IconButton icon={ArrowLeft} onPress={goBack} accessibilityLabel="Back" /> : null}
        {left !== undefined && title === undefined ? <View style={[styles.flex, styles.header]}>{left}</View> : left}
        {title !== undefined ? (
          <Text variant={monoTitle ? 'monoStrong' : 'heading'} numberOfLines={1} style={styles.flex}>
            {title}
          </Text>
        ) : left === undefined ? (
          <View style={styles.flex} />
        ) : null}
        {right}
      </View>
      <Rule />
    </View>
  );
}

export interface ScreenProps extends ScreenHeaderProps {
  children: ReactNode;
  header?: boolean;
  scroll?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
}

export function Screen({ children, header, scroll = false, contentStyle, ...headerProps }: ScreenProps) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const showHeader =
    header ?? (headerProps.title !== undefined || headerProps.right !== undefined || headerProps.back === true);

  return (
    <View style={[styles.flex, { backgroundColor: c.bg, paddingTop: insets.top }]}>
      {showHeader ? <ScreenHeader {...headerProps} /> : null}
      {scroll ? (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[{ flexGrow: 1, paddingBottom: insets.bottom }, contentStyle]}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.flex, { paddingBottom: insets.bottom }, contentStyle]}>{children}</View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center' },
});
