import { errorText, ordinal } from '@hector/client/format';
import { isConflict, listMemoryFiles, putMemoryFile, searchMemory } from '@hector/client/memory-api';
import {
  fileMeta,
  flatSnippet,
  memoryHref,
  normalizePath,
  pathProblem,
  scopeRows,
  templateFor,
  uniqueResults,
} from '@hector/client/memory-format';
import type { MemoryFileEntry, MemoryScope, MemorySearchResult } from '@hector/protocol';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { api } from '../app-context';
import { downloadMemoryExport } from '../save-blob';
import { SettingsPage } from '../settings-ui/settings-page';
import {
  Button,
  Ellipsis,
  Index,
  IndexRow,
  Section,
  Segmented,
  Sheet,
  Text,
  TextField,
  useTheme,
  useToast,
} from '../ui';

const SEARCH_DELAY_MS = 250;

const SCOPES: { value: MemoryScope; label: string }[] = [
  { value: 'personal', label: 'Personal' },
  { value: 'household', label: 'Household' },
];

const SCOPE_NOTES: Record<MemoryScope, string> = {
  personal: 'Only you and Hector, acting for you, can read these.',
  household: 'Shared with everyone in the household.',
};

function useSearch(query: string): { results: MemorySearchResult[] | null; error: string | null } {
  const [results, setResults] = useState<MemorySearchResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const q = query.trim();
    if (q.length === 0) {
      setResults(null);
      setError(null);
      return;
    }
    let live = true;
    const id = setTimeout(() => {
      searchMemory(api, q).then(
        (items) => {
          if (live) {
            setResults(uniqueResults(items));
            setError(null);
          }
        },
        (cause: unknown) => {
          if (live) {
            setError(errorText(cause));
          }
        },
      );
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [query]);
  return { results, error };
}

function NewFileSheet({
  visible,
  onDismiss,
  onCreated,
}: {
  visible: boolean;
  onDismiss: () => void;
  onCreated: (scope: MemoryScope, path: string) => void;
}) {
  const { space } = useTheme();
  const [scope, setScope] = useState<MemoryScope>('personal');
  const [raw, setRaw] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const path = normalizePath(raw);

  useEffect(() => {
    if (visible) {
      setRaw('');
      setProblem(null);
    }
  }, [visible]);

  async function create(): Promise<void> {
    const invalid = pathProblem(path);
    if (invalid !== null) {
      setProblem(invalid);
      return;
    }
    setBusy(true);
    try {
      await putMemoryFile(api, scope, path, templateFor(path), 0);
      onCreated(scope, path);
    } catch (cause) {
      setProblem(isConflict(cause) ? `${scope}/${path} already exists · conflict` : errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      onDismiss={onDismiss}
      title="New file"
      footer={
        <>
          <Button label="Cancel" variant="ghost" onPress={onDismiss} />
          <Button label="Create" arrow loading={busy} onPress={() => void create()} />
        </>
      }
    >
      <View style={{ gap: space.sm }}>
        <Text variant="label" tone="ink2">
          Scope
        </Text>
        <Segmented options={SCOPES} value={scope} onChange={setScope} />
        <Text variant="meta" tone="ink3">
          {SCOPE_NOTES[scope]}
        </Text>
      </View>
      <TextField
        label="Path"
        placeholder="projects/garden.md"
        mono
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        value={raw}
        onChangeText={(text) => {
          setRaw(text);
          setProblem(null);
        }}
        onSubmitEditing={() => void create()}
        error={problem}
        hint={path.length > 0 ? `${scope}/${path}` : 'Lowercase, up to 3 segments, .md is added for you'}
      />
    </Sheet>
  );
}

function ScopeSection({
  ordinalLabel,
  scope,
  entries,
  now,
  onOpen,
}: {
  ordinalLabel: string;
  scope: MemoryScope;
  entries: MemoryFileEntry[];
  now: Date;
  onOpen: (scope: MemoryScope, path: string) => void;
}) {
  return (
    <Section ordinal={ordinalLabel} label={scope}>
      <Text variant="body" tone="ink2">
        {SCOPE_NOTES[scope]}
      </Text>
      <Index>
        {scopeRows(entries, scope).map((row, index) => (
          <IndexRow
            key={row.path}
            id={ordinal(index)}
            title={row.path}
            monoTitle
            titleTone={row.entry === null ? 'ink2' : 'ink'}
            meta={fileMeta(row.entry, now)}
            onPress={() => onOpen(scope, row.path)}
            accessibilityLabel={`Open ${scope}/${row.path}`}
          />
        ))}
      </Index>
    </Section>
  );
}

export function MemoryIndexScreen() {
  const { space } = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [entries, setEntries] = useState<MemoryFileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const search = useSearch(query);
  const now = new Date();

  const reload = useCallback(async (): Promise<void> => {
    try {
      setEntries(await listMemoryFiles(api));
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  function open(scope: MemoryScope, path: string): void {
    router.push(memoryHref(scope, path));
  }

  async function exportAll(): Promise<void> {
    setExporting(true);
    try {
      await downloadMemoryExport(api);
      toast('exported · hector-memory.tar');
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setExporting(false);
    }
  }

  const searching = query.trim().length > 0;

  return (
    <SettingsPage
      title="Memory"
      lede="Notes Hector keeps about you and your household. It reads them before answering and writes down what you tell it."
      backLabel="chats"
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/threads'))}
      action={
        <View style={[styles.actions, { gap: space.md }]}>
          <Button label="New file" arrow onPress={() => setCreating(true)} />
          {Platform.OS === 'web' ? (
            <Button label="Export" variant="secondary" loading={exporting} onPress={() => void exportAll()} />
          ) : null}
        </View>
      }
    >
      <View style={{ gap: space.sm, marginTop: -space.lg }}>
        <TextField
          placeholder="Search memory"
          mono
          autoCapitalize="none"
          autoCorrect={false}
          value={query}
          onChangeText={setQuery}
        />
        {error !== null ? (
          <Text variant="meta" tone="danger">
            {error}
          </Text>
        ) : null}
      </View>

      {searching ? (
        <Section label="Results">
          {search.error !== null ? (
            <Text variant="meta" tone="danger">
              {search.error}
            </Text>
          ) : search.results === null ? (
            <Ellipsis variant="meta" />
          ) : search.results.length === 0 ? (
            <Text variant="body" tone="ink2">
              {`Nothing in memory matches “${query.trim()}”.`}
            </Text>
          ) : (
            <Index>
              {search.results.map((result, index) => (
                <IndexRow
                  key={`${result.scope}/${result.path}`}
                  id={ordinal(index)}
                  title={`${result.scope}/${result.path}`}
                  monoTitle
                  description={flatSnippet(result.snippet)}
                  onPress={() => open(result.scope, result.path)}
                />
              ))}
            </Index>
          )}
        </Section>
      ) : entries === null ? (
        error === null ? (
          <Ellipsis variant="meta" />
        ) : null
      ) : (
        <>
          <ScopeSection ordinalLabel="01" scope="personal" entries={entries} now={now} onOpen={open} />
          <ScopeSection ordinalLabel="02" scope="household" entries={entries} now={now} onOpen={open} />
        </>
      )}

      <NewFileSheet
        visible={creating}
        onDismiss={() => setCreating(false)}
        onCreated={(scope, path) => {
          setCreating(false);
          toast(`created · ${scope}/${path}`);
          router.push(`${memoryHref(scope, path)}?edit=1`);
        }}
      />
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
});
