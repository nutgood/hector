import { relativeAge } from '@hector/client/format';
import { listMemoryFiles, searchMemory } from '@hector/client/memory-api';
import { flatSnippet, scopeRows, uniqueResults } from '@hector/client/memory-format';
import type { MemoryFileEntry, MemoryScope, MemorySearchResult } from '@hector/protocol';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { api } from '../../app-context';
import { EmptyState } from '../../components/ui/EmptyState';
import { HeaderButton } from '../../components/ui/HeaderButton';
import { ListRow } from '../../components/ui/ListRow';
import { ListSection } from '../../components/ui/ListSection';
import { Notice } from '../../components/ui/Notice';
import { useTheme } from '../../lib/theme';
import { useResource } from '../../lib/use-resource';
import { useRootNavigation } from '../../navigation';
import { useDockInset } from '../home/TabDock';

const SCOPES: { scope: MemoryScope; label: string; footer: string }[] = [
  { scope: 'personal', label: 'Personal', footer: 'Only you and Hector see these.' },
  { scope: 'household', label: 'Household', footer: 'Shared with everyone in the household.' },
];

function fileLine(entry: MemoryFileEntry | null, now: Date): string {
  if (entry === null) return 'Not started';
  return `v${entry.version} · ${entry.updatedVia === 'agent' ? 'Hector' : 'you'} · ${relativeAge(entry.updatedAt, now)}`;
}

function useMemorySearch(query: string): { results: MemorySearchResult[] | null; searching: boolean } {
  const [results, setResults] = useState<MemorySearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      setResults(null);
      setSearching(false);
      return;
    }
    let live = true;
    setSearching(true);
    const timer = setTimeout(() => {
      searchMemory(api, trimmed)
        .then(
          (found) => {
            if (live) setResults(uniqueResults(found));
          },
          () => {
            if (live) setResults([]);
          },
        )
        .finally(() => {
          if (live) setSearching(false);
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);
  return { results, searching };
}

export function MemoryPane({ query }: { query: string }) {
  const { c } = useTheme();
  const navigation = useRootNavigation();
  const bottom = useDockInset();
  const files = useResource(() => listMemoryFiles(api));
  const { results, searching } = useMemorySearch(query);
  const now = new Date();

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <HeaderButton
          icon="plus"
          accessibilityLabel="New memory file"
          onPress={() => navigation.navigate('NewMemoryFile')}
        />
      ),
    });
    return () => navigation.setOptions({ headerRight: undefined });
  }, [navigation]);

  const open = (scope: MemoryScope, path: string) => navigation.navigate('MemoryFile', { scope, path });

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
      refreshControl={<RefreshControl refreshing={files.refreshing} onRefresh={files.refresh} />}
    >
      {files.error !== null ? <Notice message={files.error} /> : null}
      {results !== null || searching ? (
        searching && results === null ? (
          <ActivityIndicator style={styles.loading} color={c.foregroundMuted} />
        ) : results !== null && results.length === 0 ? (
          <EmptyState
            icon="magnifyingglass"
            title="No matches"
            detail={`Nothing in memory mentions “${query.trim()}”.`}
          />
        ) : (
          <ListSection title="Results">
            {(results ?? []).map((result) => (
              <ListRow
                key={`${result.scope}/${result.path}`}
                icon="doc.text"
                label={result.path}
                description={`${result.scope === 'personal' ? 'Personal' : 'Household'} · ${flatSnippet(result.snippet)}`}
                onPress={() => open(result.scope, result.path)}
              />
            ))}
          </ListSection>
        )
      ) : files.data === null ? (
        files.error === null ? (
          <ActivityIndicator style={styles.loading} color={c.foregroundMuted} />
        ) : null
      ) : (
        SCOPES.map(({ scope, label, footer }) => (
          <ListSection key={scope} title={label} footer={footer}>
            {scopeRows(files.data ?? [], scope).map((row) => (
              <ListRow
                key={row.path}
                icon={row.entry === null ? 'doc' : 'doc.text'}
                label={row.path}
                mono
                description={fileLine(row.entry, now)}
                onPress={() => open(scope, row.path)}
              />
            ))}
          </ListSection>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingTop: 12, gap: 22 },
  loading: { marginTop: 48 },
});
