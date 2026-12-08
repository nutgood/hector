import { modelLabel } from '@hector/client/format';
import type { Model } from '@hector/protocol';
import type { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../../components/ui/AppText';
import { showActions } from '../../components/ui/confirm';
import { ListRow } from '../../components/ui/ListRow';
import { useTheme } from '../../lib/theme';

export const CHAIN_MAX = 5;

function moved(items: string[], index: number, delta: number): string[] {
  const item = items[index];
  const other = items[index + delta];
  if (item === undefined || other === undefined) return items;
  const next = [...items];
  next[index] = other;
  next[index + delta] = item;
  return next;
}

function Position({ index }: { index: number }) {
  const { c } = useTheme();
  return (
    <View style={[styles.position, { backgroundColor: index === 0 ? c.primaryWash : c.screen }]}>
      <AppText textRole="caption" weight="bold" tone={index === 0 ? 'primaryText' : 'foregroundMuted'}>
        {index + 1}
      </AppText>
    </View>
  );
}

export function modelChainRows(
  chain: string[],
  models: Model[],
  onChange: (next: string[], message: string) => void,
): ReactElement[] {
  return chain.map((entry, index) => {
    const label = modelLabel(entry, models);
    return (
      <ListRow
        key={entry}
        leading={<Position index={index} />}
        label={label.model}
        mono
        description={
          index === 0 ? `${label.provider ?? 'Unknown provider'} · tried first` : (label.provider ?? 'Unknown provider')
        }
        chevron={false}
        accessibilityLabel={`${index + 1}. ${label.model}, ${label.provider ?? 'unknown provider'}`}
        onPress={() =>
          showActions(label.model, [
            ...(index > 0
              ? [{ label: 'Move up', onPress: () => onChange(moved(chain, index, -1), 'Fallback order saved') }]
              : []),
            ...(index < chain.length - 1
              ? [{ label: 'Move down', onPress: () => onChange(moved(chain, index, 1), 'Fallback order saved') }]
              : []),
            ...(chain.length > 1
              ? [
                  {
                    label: 'Remove',
                    destructive: true,
                    onPress: () =>
                      onChange(
                        chain.filter((item) => item !== entry),
                        `Removed ${label.model}`,
                      ),
                  },
                ]
              : []),
          ])
        }
      />
    );
  });
}

const styles = StyleSheet.create({
  position: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
});
