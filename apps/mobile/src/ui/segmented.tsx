import type { LucideIcon } from 'lucide-react-native';
import { Text as RNText, type StyleProp, View, type ViewStyle } from 'react-native';
import { Pressable } from './pressable';
import { fonts } from './theme';
import { useTheme } from './theme-provider';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}

const SEGMENT_HEIGHT = 30;

export function Segmented<T extends string>({ options, value, onChange, style }: SegmentedProps<T>) {
  const { c, type, space, radius, shadow, scheme } = useTheme();
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'stretch',
          backgroundColor: c.sunken,
          borderRadius: radius.md,
          padding: space.xs,
          gap: space.xxs,
        },
        style,
      ]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        const Icon = option.icon;
        const color = selected ? c.text : c.textMuted;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            style={[
              {
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: space.xs,
                borderRadius: radius.sm,
                paddingHorizontal: space.lg,
                minHeight: SEGMENT_HEIGHT,
              },
              selected && { backgroundColor: c.surface, ...(scheme === 'light' ? shadow(1) : null) },
            ]}
          >
            {Icon !== undefined ? <Icon size={15} color={color} strokeWidth={1.75} /> : null}
            <RNText style={[type.label, { color, fontFamily: fonts.semibold }]} numberOfLines={1}>
              {option.label}
            </RNText>
          </Pressable>
        );
      })}
    </View>
  );
}
