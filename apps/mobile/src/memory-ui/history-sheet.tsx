import { dateTime, errorText } from '@hector/client/format';
import { getMemoryVersion, listMemoryVersions, restoreMemoryVersion } from '@hector/client/memory-api';
import type { MemoryFile, MemoryVersionEntry } from '@hector/protocol';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { Markdown } from '../chat-ui/markdown';
import { Badge, Button, Ellipsis, Index, IndexRow, Pressable, Rule, Sheet, Text, useTheme } from '../ui';

export interface HistorySheetProps {
  visible: boolean;
  file: MemoryFile;
  onDismiss: () => void;
  onRestored: (file: MemoryFile, from: number) => void;
}

function versionMeta(entry: MemoryVersionEntry): string {
  return `${entry.via} · ${dateTime(entry.createdAt)}`;
}

export function HistorySheet({ visible, file, onDismiss, onRestored }: HistorySheetProps) {
  const { c, space, border } = useTheme();
  const [versions, setVersions] = useState<MemoryVersionEntry[] | null>(null);
  const [selected, setSelected] = useState<MemoryVersionEntry | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { scope, path, version: current } = file;

  useEffect(() => {
    if (!visible) {
      return;
    }
    setSelected(null);
    setPreview(null);
    setError(null);
    setVersions(null);
    listMemoryVersions(api, scope, path).then(
      (items) => setVersions([...items].sort((a, b) => b.version - a.version)),
      (cause: unknown) => setError(errorText(cause)),
    );
  }, [visible, scope, path]);

  function select(entry: MemoryVersionEntry): void {
    setSelected(entry);
    setPreview(null);
    setError(null);
    getMemoryVersion(api, scope, path, entry.version).then(setPreview, (cause: unknown) => setError(errorText(cause)));
  }

  async function restore(): Promise<void> {
    if (selected === null) {
      return;
    }
    setBusy(true);
    try {
      onRestored(await restoreMemoryVersion(api, scope, path, selected.version), selected.version);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const errorLine =
    error !== null ? (
      <Text variant="meta" tone="danger" style={{ paddingHorizontal: space.xl }}>
        {error}
      </Text>
    ) : null;

  return (
    <Sheet
      visible={visible}
      onDismiss={onDismiss}
      title={selected === null ? `History · ${path}` : `v${selected.version} · ${path}`}
      flush
      footer={
        selected === null ? undefined : (
          <>
            <View style={styles.spacer} />
            <Button
              label={selected.version === current ? 'Current version' : `Restore v${selected.version}`}
              disabled={selected.version === current || preview === null}
              loading={busy}
              onPress={() => void restore()}
            />
          </>
        )
      }
    >
      {selected === null ? (
        <View style={{ paddingVertical: space.lg, gap: space.md }}>
          <Text variant="meta" tone="ink3" style={{ paddingHorizontal: space.xl }}>
            Every save keeps a version. Restoring one saves it again as the newest.
          </Text>
          {versions === null ? (
            error === null ? (
              <View style={{ paddingHorizontal: space.xl }}>
                <Ellipsis variant="meta" />
              </View>
            ) : null
          ) : (
            <Index inset={space.xl}>
              {versions.map((entry) => (
                <IndexRow
                  key={entry.version}
                  id={`v${entry.version}`}
                  title={entry.authorName}
                  meta={versionMeta(entry)}
                  dense
                  trailing={entry.version === current ? <Badge label="current" tone="accent" /> : undefined}
                  onPress={() => select(entry)}
                  accessibilityLabel={`Preview version ${entry.version}`}
                />
              ))}
            </Index>
          )}
          {errorLine}
        </View>
      ) : (
        <View style={{ paddingVertical: space.lg, gap: space.lg }}>
          <View style={{ paddingHorizontal: space.xl, gap: space.xs }}>
            <Pressable onPress={() => setSelected(null)} accessibilityLabel="Back to all versions" hitSlop={8}>
              <Text variant="meta" tone="ink3">
                ← all versions
              </Text>
            </Pressable>
            <Text variant="meta" tone="ink2">
              {`v${selected.version} · ${selected.authorName} · ${versionMeta(selected)}`}
            </Text>
          </View>
          <Rule />
          <View style={{ paddingHorizontal: space.xl }}>
            {preview === null ? (
              error === null ? (
                <Ellipsis variant="meta" />
              ) : null
            ) : preview.trim().length === 0 ? (
              <Text variant="meta" tone="ink3">
                This version is empty.
              </Text>
            ) : (
              <View
                style={{
                  borderWidth: border.hairline,
                  borderColor: c.line,
                  backgroundColor: c.surface,
                  padding: space.lg,
                }}
              >
                <Markdown value={preview} />
              </View>
            )}
          </View>
          {errorLine}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  spacer: { flex: 1 },
});
