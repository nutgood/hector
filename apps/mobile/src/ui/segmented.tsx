import type { LucideIcon } from 'lucide-react-native';
import { Fragment } from 'react';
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

const cellText = { fontFamily: fonts.mono, fontSize: 13, lineHeight: 18 };

export function Segmented<T extends string>({ options, value, onChange, style }: SegmentedProps<T>) {
  const { c, space, layout, border } = useTheme();
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'stretch',
          borderWidth: border.hairline,
          borderColor: c.line,
        },
        style,
      ]}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        const Icon = option.icon;
        const color = selected ? c.onInk : c.ink2;
        return (
          <Fragment key={option.value}>
            {index > 0 ? <View style={{ width: border.hairline, backgroundColor: c.line }} /> : null}
            <Pressable
              onPress={() => onChange(option.value)}
              accessibilityRole="tab"
              accessibilityLabel={option.label}
              accessibilityState={{ selected }}
              hoverStyle={selected ? undefined : { backgroundColor: c.wash }}
              style={{
                flexGrow: 1,
                flexBasis: 'auto',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: space.xs,
                minHeight: layout.controlHeightSm - 2 * border.hairline,
                paddingHorizontal: space.md,
                backgroundColor: selected ? c.ink : 'transparent',
              }}
            >
              {Icon !== undefined ? <Icon size={14} color={color} strokeWidth={1.5} /> : null}
              <RNText style={[cellText, { color }]} numberOfLines={1}>
                {option.label}
              </RNText>
            </Pressable>
          </Fragment>
        );
      })}
    </View>
  );
}
