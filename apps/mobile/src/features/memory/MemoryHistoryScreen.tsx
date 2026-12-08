import { dateTime, errorText, relativeAge } from '@hector/client/format';
import { getMemoryVersion, listMemoryVersions, restoreMemoryVersion } from '@hector/client/memory-api';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { api } from '../../app-context';
import { AppText } from '../../components/ui/AppText';
import { Button } from '../../components/ui/Button';
import { Pill } from '../../components/ui/Card';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { ScreenScroll } from '../../components/ui/ScreenScroll';
import { toast } from '../../components/ui/Toast';
import { shape, useTheme } from '../../lib/theme';
import { useResource } from '../../lib/use-resource';
import type { RootParamList } from '../../navigation';
import { Markdown } from '../threads/Markdown';

type Props = NativeStackScreenProps<RootParamList, 'MemoryHistory'>;

export function MemoryHistoryScreen({ navigation, route }: Props) {
  const { scope, path, version: currentVersion } = route.params;
  const { c } = useTheme();
  const versions = useResource(() => listMemoryVersions(api, scope, path), `${scope}/${path}`);
  const [selected, setSelected] = useState<number | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const list = versions.data ?? [];
  const chosen = list.find((entry) => entry.version === selected) ?? list[0];
  const chosenVersion = chosen?.version;
  const now = new Date();

  useEffect(() => {
    if (chosenVersion === undefined) return;
    let live = true;
    setContent(null);
    getMemoryVersion(api, scope, path, chosenVersion).then(
      (text) => {
        if (live) setContent(text);
      },
      (cause: unknown) => {
        if (live) setContent(`_${errorText(cause)}_`);
      },
    );
    return () => {
      live = false;
    };
  }, [scope, path, chosenVersion]);

  async function restore(): Promise<void> {
    if (chosen === undefined) return;
    setRestoring(true);
    try {
      const restored = await restoreMemoryVersion(api, scope, path, chosen.version);
      toast.success(`Restored version ${chosen.version}`, `Saved as version ${restored.version}`);
      navigation.goBack();
    } catch (cause) {
      toast.error('Could not restore the version', errorText(cause));
    } finally {
      setRestoring(false);
    }
  }

  const isCurrent = chosen?.version === currentVersion;
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight:
        chosen === undefined
          ? undefined
          : () => (
              <Button
                label={isCurrent ? 'Current' : `Restore v${chosen.version}`}
                tone="primary"
                size="compact"
                loading={restoring}
                disabled={isCurrent || content === null}
                onPress={() => void restore()}
              />
            ),
    });
  });

  return (
    <ScreenScroll>
      <AppText textRole="footnote" tone="foregroundMuted" mono>
        {`${scope}/${path}`}
      </AppText>
      {versions.error !== null ? <Notice message={versions.error} /> : null}
      {versions.data === null && versions.error === null ? <ActivityIndicator style={styles.loading} /> : null}
      {list.length > 0 ? (
        <ListSection title="Versions">
          {list.map((entry) => (
            <ListRow
              key={entry.version}
              icon={entry.via === 'agent' ? 'sparkles' : 'person'}
              label={`v${entry.version} · ${entry.via === 'agent' ? 'Hector' : entry.authorName}`}
              description={`${relativeAge(entry.createdAt, now)} · ${dateTime(entry.createdAt)}`}
              selected={entry.version === chosen?.version}
              accessory={
                entry.version === currentVersion ? <Pill label="Current" tone="successForeground" /> : undefined
              }
              onPress={() => setSelected(entry.version)}
            />
          ))}
        </ListSection>
      ) : null}
      {chosen !== undefined ? (
        <View style={[styles.preview, { backgroundColor: c.card, borderColor: c.border }]}>
          {content === null ? <ActivityIndicator /> : <Markdown value={content} />}
        </View>
      ) : null}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: 32 },
  preview: { borderWidth: 1, borderRadius: shape.card, borderCurve: 'continuous', padding: 16 },
});
