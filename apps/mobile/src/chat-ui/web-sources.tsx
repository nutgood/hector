import { ordinal } from '@hector/client/format';
import type { Source } from '@hector/client/live-tools';
import { Fragment } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { Pressable, Rule, Text, useTheme } from '../ui';

export function SourceRows({ sources }: { sources: Source[] }) {
  const { c, space } = useTheme();
  return (
    <View>
      {sources.map((source, index) => (
        <Fragment key={source.url}>
          {index > 0 ? <Rule /> : null}
          <Pressable
            onPress={() => void Linking.openURL(source.url).catch(() => undefined)}
            accessibilityRole="link"
            accessibilityLabel={`${source.title}, ${source.host}`}
            hoverStyle={{ backgroundColor: c.wash }}
            hitSlop={0}
            style={[styles.row, { minHeight: 40, paddingHorizontal: space.md, gap: space.md }]}
          >
            <Text variant="meta" tone="ink3">
              {ordinal(index)}
            </Text>
            <Text variant="small" numberOfLines={1} style={styles.title}>
              {source.title}
            </Text>
            <Text variant="meta" tone="ink3" numberOfLines={1} style={styles.host}>
              {source.host}
            </Text>
          </Pressable>
        </Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  title: { flex: 1, minWidth: 0 },
  host: { maxWidth: '40%' },
});
