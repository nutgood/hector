import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { animatedViewStyle } from './pressable';
import { Text } from './text';
import { useTheme } from './theme-provider';

export interface ToastProps {
  message: string;
}

export function Toast({ message }: ToastProps) {
  const { c, space } = useTheme();
  return (
    <View
      accessibilityRole="alert"
      style={{ backgroundColor: c.ink, paddingVertical: space.md, paddingHorizontal: space.lg }}
    >
      <Text variant="mono" numberOfLines={1} style={{ color: c.onInk, fontSize: 13, lineHeight: 18 }}>
        {message}
      </Text>
    </View>
  );
}

const ToastContext = createContext<((message: string) => void) | null>(null);

const VISIBLE_MS = 2400;

export function ToastProvider({ children }: { children?: ReactNode }) {
  const { space } = useTheme();
  const insets = useSafeAreaInsets();
  const [message, setMessage] = useState<string | null>(null);
  const anim = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const nativeDriver = Platform.OS !== 'web';

  const show = useCallback(
    (next: string): void => {
      setMessage(next);
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
      }
      Animated.timing(anim, {
        toValue: 1,
        duration: 160,
        easing: Easing.out(Easing.quad),
        useNativeDriver: nativeDriver,
      }).start();
      timer.current = setTimeout(() => {
        Animated.timing(anim, {
          toValue: 0,
          duration: 160,
          easing: Easing.in(Easing.quad),
          useNativeDriver: nativeDriver,
        }).start(() => setMessage(null));
      }, VISIBLE_MS);
    },
    [anim, nativeDriver],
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
        <View
          pointerEvents="none"
          style={[styles.host, { left: space.lg, bottom: insets.bottom + space.lg, right: space.lg }]}
        >
          <Animated.View
            style={animatedViewStyle({
              opacity: anim,
              transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
            })}
          >
            <Toast message={message} />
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
  host: { position: 'absolute', alignItems: 'flex-start' },
});
