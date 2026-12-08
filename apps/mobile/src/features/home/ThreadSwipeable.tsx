import * as Haptics from 'expo-haptics';
import { type ReactNode, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated, { Extrapolation, interpolate, type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { AppSymbol, type AppSymbolName } from '../../components/ui/AppSymbol';
import { AppText } from '../../components/ui/AppText';
import { useTheme } from '../../lib/theme';

const ACTION_WIDTH = 58;
const CIRCLE = 36;

export interface SwipeAction {
  label: string;
  accessibilityLabel: string;
  icon: AppSymbolName;
  tone: 'secondary' | 'danger';
  onPress: () => void;
}

function ActionButton({
  action,
  index,
  count,
  progress,
  close,
}: {
  action: SwipeAction;
  index: number;
  count: number;
  progress: SharedValue<number>;
  close: () => void;
}) {
  const { c } = useTheme();
  const reveal = useAnimatedStyle(() => {
    const start = (count - 1 - index) / count;
    return {
      opacity: interpolate(progress.value, [start * 0.6, start * 0.6 + 0.4], [0, 1], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(progress.value, [0, 1], [0.7, 1], Extrapolation.CLAMP) }],
    };
  });
  const danger = action.tone === 'danger';
  return (
    <Animated.View style={[styles.action, reveal]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.accessibilityLabel}
        onPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          close();
          action.onPress();
        }}
        style={({ pressed }) => [styles.actionPress, { opacity: pressed ? 0.6 : 1 }]}
      >
        <View style={[styles.circle, { backgroundColor: danger ? c.stop : c.groupedCard }]}>
          <AppSymbol name={action.icon} size={15} color={danger ? '#ffffff' : c.foreground} weight="semibold" />
        </View>
        <AppText
          textRole="micro"
          weight="medium"
          tone={danger ? 'dangerForeground' : 'foregroundMuted'}
          numberOfLines={1}
        >
          {action.label}
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

export interface ThreadSwipeableProps {
  actions: SwipeAction[];
  children: ReactNode;
  enabled?: boolean;
}

export function ThreadSwipeable({ actions, children, enabled = true }: ThreadSwipeableProps) {
  const { c } = useTheme();
  const ref = useRef<SwipeableMethods | null>(null);
  const close = () => ref.current?.close();
  return (
    <ReanimatedSwipeable
      ref={ref}
      enabled={enabled}
      friction={1.6}
      rightThreshold={ACTION_WIDTH / 2}
      overshootRight={false}
      dragOffsetFromRight={12}
      childrenContainerStyle={{ backgroundColor: c.screen }}
      onSwipeableWillOpen={() => void Haptics.selectionAsync()}
      renderRightActions={(progress) => (
        <View style={[styles.actions, { width: ACTION_WIDTH * actions.length + 8 }]}>
          {actions.map((action, index) => (
            <ActionButton
              key={action.label}
              action={action}
              index={index}
              count={actions.length}
              progress={progress}
              close={close}
            />
          ))}
        </View>
      )}
    >
      {children}
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center', paddingRight: 8 },
  action: { width: ACTION_WIDTH, alignItems: 'center', justifyContent: 'center' },
  actionPress: { alignItems: 'center', gap: 4 },
  circle: { width: CIRCLE, height: CIRCLE, borderRadius: CIRCLE / 2, alignItems: 'center', justifyContent: 'center' },
});
