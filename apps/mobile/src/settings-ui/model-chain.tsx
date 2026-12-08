import { modelLabel, ordinal } from '@hector/client/format';
import type { Model } from '@hector/protocol';
import { ArrowDown, ArrowUp, X } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton, Index, IndexRow, Sheet, Text, useTheme } from '../ui';

export const CHAIN_MAX = 5;

function moved(items: string[], index: number, delta: number): string[] {
  const target = index + delta;
  const item = items[index];
  const other = items[target];
  if (item === undefined || other === undefined) {
    return items;
  }
  const next = [...items];
  next[index] = other;
  next[target] = item;
  return next;
}

function ChainControls({
  index,
  count,
  onMove,
  onRemove,
}: {
  index: number;
  count: number;
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  return (
    <View style={styles.controls}>
      <IconButton icon={ArrowUp} accessibilityLabel="Move up" disabled={index === 0} onPress={() => onMove(-1)} />
      <IconButton
        icon={ArrowDown}
        accessibilityLabel="Move down"
        disabled={index === count - 1}
        onPress={() => onMove(1)}
      />
      <IconButton icon={X} accessibilityLabel="Remove" disabled={count === 1} onPress={onRemove} />
    </View>
  );
}

function AddModelSheet({
  visible,
  onDismiss,
  models,
  onAdd,
}: {
  visible: boolean;
  onDismiss: () => void;
  models: Model[];
  onAdd: (id: string) => void;
}) {
  const { space } = useTheme();
  return (
    <Sheet visible={visible} onDismiss={onDismiss} title="Add model" flush>
      <View style={{ paddingVertical: space.lg }}>
        {models.length === 0 ? (
          <Text variant="body" tone="ink2" style={{ paddingHorizontal: space.xl }}>
            Every available model is already in the chain.
          </Text>
        ) : (
          <Index inset={space.xl}>
            {models.map((model) => (
              <IndexRow
                key={model.id}
                title={model.modelId}
                monoTitle
                description={model.providerName.toLowerCase()}
                monoDescription
                trailing={
                  <Text variant="mono" tone="ink3">
                    +
                  </Text>
                }
                onPress={() => onAdd(model.id)}
              />
            ))}
          </Index>
        )}
      </View>
    </Sheet>
  );
}

export function ChainEditor({
  chain,
  models,
  error,
  onSave,
}: {
  chain: string[];
  models: Model[];
  error: string | null;
  onSave: (next: string[], message: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const available = models.filter((model) => !chain.includes(model.id));
  const full = chain.length >= CHAIN_MAX;

  return (
    <>
      <View>
        <Index>
          {chain.map((entry, index) => {
            const label = modelLabel(entry, models);
            return (
              <IndexRow
                key={entry}
                id={ordinal(index)}
                title={label.model}
                monoTitle
                description={label.provider ?? 'unknown provider'}
                monoDescription
                trailing={
                  <ChainControls
                    index={index}
                    count={chain.length}
                    onMove={(delta) => onSave(moved(chain, index, delta), 'saved · fallback order')}
                    onRemove={() =>
                      onSave(
                        chain.filter((item) => item !== entry),
                        `removed · ${label.model}`,
                      )
                    }
                  />
                }
              />
            );
          })}
        </Index>
        {error !== null ? (
          <Text variant="meta" tone="danger" style={styles.error}>
            {error}
          </Text>
        ) : null}
      </View>
      <Button
        label={full ? `Chain is full · ${CHAIN_MAX} max` : 'Add model'}
        variant="secondary"
        arrow={!full}
        disabled={full || available.length === 0}
        onPress={() => setAdding(true)}
      />
      <AddModelSheet
        visible={adding}
        onDismiss={() => setAdding(false)}
        models={available}
        onAdd={(id) => {
          setAdding(false);
          onSave([...chain, id], `added · ${modelLabel(id, models).model}`);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', alignItems: 'center', marginRight: -8 },
  error: { marginTop: 12 },
});
