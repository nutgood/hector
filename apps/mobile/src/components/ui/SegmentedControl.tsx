import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useDerivedValue, useReducedMotion, withTiming } from 'react-native-reanimated';
import { useTheme } from '../../lib/theme';
import { AppText } from './AppText';

export interface SegmentOption<Value extends string> {
  value: Value;
  label: string;
  accessibilityLabel?: string;
}

export interface SegmentedControlProps<Value extends string> {
  options: SegmentOption<Value>[];
  selected: Value;
  onSelect: (value: Value) => void;
}

const HEIGHT = 36;
const INSET = 3;

export function SegmentedControl<Value extends string>({ options, selected, onSelect }: SegmentedControlProps<Value>) {
  const { c, scheme } = useTheme();
  const [width, setWidth] = useState(0);
  const reduceMotion = useReducedMotion();
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === selected),
  );
  const segment = options.length === 0 ? 0 : Math.max(0, width - INSET * 2) / options.length;
  const position = useDerivedValue(() => withTiming(index, { duration: reduceMotion ? 0 : 160 }));
  const thumb = useAnimatedStyle(() => ({ width: segment, transform: [{ translateX: position.value * segment }] }));
  const dark = scheme === 'dark';
  return (
    <View
      accessibilityRole="tablist"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.track, { backgroundColor: dark ? 'rgba(245, 245, 245, 0.07)' : 'rgba(39, 39, 42, 0.06)' }]}
    >
      {width > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumb,
            { backgroundColor: dark ? 'rgba(245, 245, 245, 0.14)' : c.card, shadowOpacity: dark ? 0 : 0.08 },
            thumb,
          ]}
        />
      ) : null}
      {options.map((option) => {
        const active = option.value === selected;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (!active) {
                void Haptics.selectionAsync();
                onSelect(option.value);
              }
            }}
            style={styles.segment}
          >
            <AppText
              textRole="footnote"
              weight={active ? 'bold' : 'medium'}
              tone={active ? 'foreground' : 'foregroundMuted'}
              numberOfLines={1}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', height: HEIGHT, borderRadius: HEIGHT / 2, padding: INSET },
  thumb: {
    position: 'absolute',
    top: INSET,
    bottom: INSET,
    left: INSET,
    borderRadius: (HEIGHT - INSET * 2) / 2,
    shadowColor: '#000000',
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  segment: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
});
