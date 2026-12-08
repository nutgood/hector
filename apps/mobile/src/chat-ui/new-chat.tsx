import { greeting, ordinal } from '@hector/client/format';
import { View } from 'react-native';
import { Index, IndexRow, Text, useIsWide, useTheme } from '../ui';

export const SUGGESTIONS = [
  'Plan dinners for the week',
  'Draft a note to the school about Friday',
  'Summarize a document I attach',
  'Make a packing list for a weekend away',
];

export interface NewChatProps {
  name: string | null;
  onSuggest: (text: string) => void;
}

export function NewChat({ name, onSuggest }: NewChatProps) {
  const { space } = useTheme();
  const wide = useIsWide();
  return (
    <View style={{ gap: space.xxl }}>
      <View style={{ gap: space.md }}>
        <Text variant="label" tone="ink3">
          New chat
        </Text>
        <Text variant={wide ? 'display' : 'title'} accessibilityRole="header">
          {greeting(new Date(), name)}
        </Text>
        <Text variant="body" tone="ink2">
          What do you need?
        </Text>
      </View>
      <Index>
        {SUGGESTIONS.map((text, index) => (
          <IndexRow
            key={text}
            id={ordinal(index)}
            title={text}
            titleTone="ink"
            trailing={
              <Text variant="mono" tone="ink3">
                →
              </Text>
            }
            onPress={() => onSuggest(text)}
          />
        ))}
      </Index>
    </View>
  );
}
