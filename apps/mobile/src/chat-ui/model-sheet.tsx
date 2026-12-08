import type { Model } from '@hector/protocol';
import { Check } from 'lucide-react-native';
import { View } from 'react-native';
import { Index, IndexRow, Sheet, Text, useTheme } from '../ui';

export interface ModelSheetProps {
  visible: boolean;
  onDismiss: () => void;
  models: Model[];
  selected: string | null;
  onSelect: (model: string | null) => void;
}

function groupByProvider(models: Model[]): { provider: string; models: Model[] }[] {
  const groups = new Map<string, Model[]>();
  for (const model of models) {
    groups.set(model.providerName, [...(groups.get(model.providerName) ?? []), model]);
  }
  return [...groups].map(([provider, entries]) => ({ provider, models: entries }));
}

function Selected({ on }: { on: boolean }) {
  const { c } = useTheme();
  return on ? <Check size={16} color={c.accent} strokeWidth={2} accessibilityLabel="Selected" /> : null;
}

export function ModelSheet({ visible, onDismiss, models, selected, onSelect }: ModelSheetProps) {
  const { space } = useTheme();
  const inset = space.xl;
  return (
    <Sheet visible={visible} onDismiss={onDismiss} title="Model" flush>
      <View style={{ paddingTop: space.lg, paddingBottom: space.sm }}>
        <Index inset={inset} rules="between">
          <IndexRow
            title="Default chain"
            monoTitle
            description="Your fallback order from settings"
            selected={selected === null}
            trailing={<Selected on={selected === null} />}
            onPress={() => onSelect(null)}
          />
        </Index>
      </View>
      {groupByProvider(models).map((group) => (
        <View key={group.provider} style={{ paddingTop: space.lg }}>
          <Text
            variant="label"
            tone="ink3"
            style={{ paddingHorizontal: inset, paddingBottom: space.sm }}
            accessibilityRole="header"
          >
            {group.provider}
          </Text>
          <Index inset={inset}>
            {group.models.map((model) => (
              <IndexRow
                key={model.id}
                title={model.modelId}
                monoTitle
                titleTone="ink"
                selected={selected === model.id}
                trailing={<Selected on={selected === model.id} />}
                onPress={() => onSelect(model.id)}
              />
            ))}
          </Index>
        </View>
      ))}
      <View style={{ height: space.xl }} />
    </Sheet>
  );
}
