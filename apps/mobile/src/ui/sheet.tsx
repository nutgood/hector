import { type ReactNode, useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Pressable as RNPressable,
  Text as RNText,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { animatedViewStyle } from './pressable';
import { useIsWide, useTheme } from './theme-provider';

export interface SheetProps {
  visible: boolean;
  onDismiss: () => void;
  title?: string;
  children: ReactNode;
}

export function Sheet({ visible, onDismiss, title, children }: SheetProps) {
  const { c, type, space, radius, shadow, scheme } = useTheme();
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const anim = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: visible ? 1 : 0,
      duration: visible ? 280 : 170,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
      useNativeDriver: false,
    }).start();
  }, [visible, anim]);

  const slideDistance = Math.round(height * 0.45);
  const panelStyle = animatedViewStyle({
    opacity: anim.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
    transform: [
      {
        translateY: anim.interpolate({
          inputRange: [0, 1],
          outputRange: [wide ? 10 : slideDistance, 0],
        }),
      },
      { scale: anim.interpolate({ inputRange: [0, 1], outputRange: [wide ? 0.97 : 1, 1] }) },
    ],
  });
  const panelRadius = {
    borderTopLeftRadius: radius.xxl,
    borderTopRightRadius: radius.xxl,
    borderBottomLeftRadius: wide ? radius.xxl : 0,
    borderBottomRightRadius: wide ? radius.xxl : 0,
  };

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onDismiss}>
      <View style={styles.host} pointerEvents="box-none">
        <RNPressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onDismiss}
          style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }, animatedViewStyle({ opacity: anim })]}
        />
        <View
          pointerEvents="box-none"
          style={{
            flex: 1,
            justifyContent: wide ? 'center' : 'flex-end',
            alignItems: 'center',
            padding: wide ? space.xxl : 0,
          }}
        >
          <Animated.View
            style={[
              {
                width: '100%',
                maxWidth: wide ? 480 : undefined,
                maxHeight: Math.round(height * 0.85),
                backgroundColor: c.elevated,
                borderWidth: scheme === 'dark' ? 1 : 0,
                borderColor: c.border,
                ...panelRadius,
                ...(scheme === 'light' ? shadow(2) : null),
              },
              panelStyle,
            ]}
          >
            <ScrollView
              contentContainerStyle={{
                padding: space.xxl,
                paddingBottom: wide ? space.xxl : insets.bottom + space.xxl,
                gap: space.lg,
              }}
              bounces={false}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {!wide ? (
                <View
                  style={{
                    alignSelf: 'center',
                    width: 36,
                    height: 4,
                    borderRadius: radius.pill,
                    backgroundColor: c.borderStrong,
                    marginBottom: space.xs,
                  }}
                />
              ) : null}
              {title !== undefined ? <RNText style={[type.heading, { color: c.text }]}>{title}</RNText> : null}
              {children}
            </ScrollView>
          </Animated.View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
  },
});
