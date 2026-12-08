import { groupThreads, threadTime } from '@hector/client/format';
import type { Thread } from '@hector/protocol';
import { View } from 'react-native';
import { Index, IndexRow, Text, useTheme } from '../ui';

export interface ThreadIndexProps {
  threads: Thread[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  inset: number;
}

export function ThreadIndex({ threads, selectedId, onSelect, inset }: ThreadIndexProps) {
  const { space, layout } = useTheme();
  const now = new Date();
  return (
    <View style={{ gap: space.xl }}>
      {groupThreads(threads, now).map((group) => (
        <View key={group.key}>
          <Text
            variant="label"
            tone="ink3"
            accessibilityRole="header"
            style={{ paddingHorizontal: inset, paddingBottom: space.sm }}
          >
            {group.label}
          </Text>
          <Index inset={inset}>
            {group.threads.map((thread) => (
              <IndexRow
                key={thread.id}
                title={thread.title}
                meta={threadTime(thread.updatedAt, now)}
                metaWidth={layout.timeColumnWidth}
                selected={thread.id === selectedId}
                dense
                onPress={() => onSelect(thread.id)}
              />
            ))}
          </Index>
        </View>
      ))}
    </View>
  );
}
