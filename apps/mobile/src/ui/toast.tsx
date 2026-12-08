import { Check } from 'lucide-react-native';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Text as RNText, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { animatedViewStyle } from './pressable';
import { useTheme } from './theme-provider';

const ToastContext = createContext<((message: string) => void) | null>(null);

export function ToastProvider({ children }: { children?: ReactNode }) {
  const { c, type, space, radius, shadow, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const [message, setMessage] = useState<string | null>(null);
  const anim = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback(
    (next: string): void => {
      setMessage(next);
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
      }
      Animated.timing(anim, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: false,
      }).start();
      timer.current = setTimeout(() => {
        Animated.timing(anim, {
          toValue: 0,
          duration: 220,
          easing: Easing.in(Easing.quad),
          useNativeDriver: false,
        }).start(() => setMessage(null));
      }, 2200);
    },
    [anim],
  );

  useEffect(
    () => () => {
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
      }
    },
    [],
  );

  return (
    <ToastContext.Provider value={show}>
      {children}
      {message !== null ? (
        <View pointerEvents="none" style={[styles.host, { paddingBottom: insets.bottom + space.xxl }]}>
          <Animated.View
            style={[
              {
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.sm,
                maxWidth: '86%',
                backgroundColor: c.elevated,
                borderRadius: radius.pill,
                borderWidth: scheme === 'dark' ? 1 : 0,
                borderColor: c.border,
                paddingVertical: space.md,
                paddingHorizontal: space.xl,
                ...(scheme === 'light' ? shadow(2) : null),
              },
              animatedViewStyle({
                opacity: anim,
                transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
              }),
            ]}
          >
            <Check size={16} color={c.success} strokeWidth={1.75} />
            <RNText style={[type.label, { color: c.text }]} numberOfLines={1}>
              {message}
            </RNText>
          </Animated.View>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): (message: string) => void {
  const show = useContext(ToastContext);
  if (show === null) {
    throw new Error('useToast must be used inside a ToastProvider');
  }
  return show;
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
});
