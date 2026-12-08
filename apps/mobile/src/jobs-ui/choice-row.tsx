import { Text as RNText, StyleSheet, View } from 'react-native';
import { fonts, Pressable, useTheme } from '../ui';

export interface Choice {
  key: string;
  label: string;
}

const cellText = { fontFamily: fonts.mono, fontSize: 13, lineHeight: 18 };

export function ChoiceRow({
  choices,
  selected,
  onSelect,
}: {
  choices: Choice[];
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  const { c, space, layout, border } = useTheme();
  return (
    <View style={[styles.wrap, { gap: space.sm }]}>
      {choices.map((choice) => {
        const active = choice.key === selected;
        return (
          <Pressable
            key={choice.key}
            onPress={() => onSelect(choice.key)}
            accessibilityRole="radio"
            accessibilityLabel={choice.label}
            accessibilityState={{ selected: active }}
            hoverStyle={active ? undefined : { backgroundColor: c.wash }}
            style={{
              minHeight: layout.controlHeightSm,
              paddingHorizontal: space.md,
              justifyContent: 'center',
              borderWidth: border.hairline,
              borderColor: active ? c.ink : c.line,
              backgroundColor: active ? c.ink : 'transparent',
            }}
          >
            <RNText style={[cellText, { color: active ? c.onInk : c.ink2 }]} numberOfLines={1}>
              {choice.label}
            </RNText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
});
