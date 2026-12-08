import { X } from 'lucide-react-native';
import { type ReactNode, useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable as RNPressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './icon-button';
import { animatedViewStyle } from './pressable';
import { Rule } from './rule';
import { Text } from './text';
import { useIsWide, useTheme } from './theme-provider';

export interface SheetProps {
  visible: boolean;
  onDismiss: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  flush?: boolean;
}

const WIDE_WIDTH = 520;

export function Sheet({ visible, onDismiss, title, children, footer, flush = false }: SheetProps) {
  const { c, space, border, layout } = useTheme();
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      anim.setValue(0);
      Animated.timing(anim, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }
  }, [visible, anim]);

  const panelMotion = animatedViewStyle({
    opacity: wide ? anim : 1,
    transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [wide ? 8 : 48, 0] }) }],
  });
  const bottomPad = wide ? 0 : insets.bottom;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onDismiss} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.host}>
        <Animated.View style={[StyleSheet.absoluteFill, animatedViewStyle({ opacity: anim })]}>
          <RNPressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onDismiss}
            style={[StyleSheet.absoluteFill, styles.scrim, { backgroundColor: c.scrim }]}
          />
        </Animated.View>
        <View
          pointerEvents="box-none"
          style={[styles.frame, { justifyContent: wide ? 'center' : 'flex-end', padding: wide ? space.xxl : 0 }]}
        >
          <Animated.View
            accessibilityViewIsModal
            style={[
              {
                width: '100%',
                maxWidth: wide ? WIDE_WIDTH : undefined,
                maxHeight: Math.round(height * (wide ? 0.86 : 0.9)),
                backgroundColor: c.bg,
                borderColor: c.lineStrong,
                borderWidth: wide ? border.hairline : 0,
                borderTopWidth: border.hairline,
              },
              panelMotion,
            ]}
          >
            <View
              style={[styles.header, { height: layout.rowMinHeight, paddingLeft: space.xl, paddingRight: space.md }]}
            >
              <Text variant="monoStrong" numberOfLines={1} style={styles.title}>
                {title}
              </Text>
              <IconButton icon={X} onPress={onDismiss} accessibilityLabel="Close" />
            </View>
            <Rule />
            <ScrollView
              style={styles.shrink}
              contentContainerStyle={
                flush
                  ? { paddingBottom: footer === undefined ? bottomPad : 0 }
                  : {
                      padding: space.xl,
                      paddingBottom: footer === undefined ? space.xl + bottomPad : space.xl,
                      gap: space.xl,
                    }
              }
              bounces={false}
              keyboardShouldPersistTaps="handled"
            >
              {children}
            </ScrollView>
            {footer !== undefined ? (
              <>
                <Rule />
                <View
                  style={[
                    styles.footer,
                    {
                      gap: space.md,
                      paddingHorizontal: space.xl,
                      paddingTop: space.lg,
                      paddingBottom: space.lg + bottomPad,
                    },
                  ]}
                >
                  {footer}
                </View>
              </>
            ) : null}
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },
  scrim: { outlineWidth: 0 },
  frame: { flex: 1, alignItems: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  title: { flex: 1 },
  shrink: { flexShrink: 1 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
});
