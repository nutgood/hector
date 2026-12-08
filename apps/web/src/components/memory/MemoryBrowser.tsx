import {
  EXPORT_FILENAME,
  exportMemory,
  isConflict,
  listMemoryFiles,
  putMemoryFile,
  searchMemory,
} from '@hector/client/memory-api';
import {
  type FileRow,
  fileMeta,
  flatSnippet,
  normalizePath,
  pathProblem,
  scopeRows,
  templateFor,
  uniqueResults,
} from '@hector/client/memory-format';
import type { MemoryFileEntry, MemoryScope, MemorySearchResult } from '@hector/protocol';
import { Link, useNavigate } from '@tanstack/react-router';
import { DownloadIcon, FilePlusIcon, FileTextIcon, HouseIcon, SearchIcon, UserIcon, XIcon } from 'lucide-react';
import { createContext, type ReactNode, use, useEffect, useState } from 'react';
import { api } from '~/api';
import { type Resource, useResource } from '~/hooks/useResource';
import { attempt, errorMessage, notifySuccess } from '~/lib/notify';
import { cn } from '~/lib/utils';
import { FieldLabel } from '../settings/controls';
import { SettingsNotice } from '../settings/SettingsLayout';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import { ScrollArea } from '../ui/scroll-area';
import { Skeleton } from '../ui/skeleton';
import { Spinner } from '../ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';

export function memoryRouteParams(scope: MemoryScope, path: string): { scope: MemoryScope; _splat: string } {
  return { scope, _splat: path.replace(/\.md$/, '') };
}

const MemoryFilesContext = createContext<Resource<MemoryFileEntry[]> | null>(null);

export function useMemoryFiles(): Resource<MemoryFileEntry[]> {
  const files = use(MemoryFilesContext);
  if (files === null) throw new Error('useMemoryFiles needs MemoryFilesProvider');
  return files;
}

export function MemoryFilesProvider({ children }: { children: ReactNode }) {
  const files = useResource(() => listMemoryFiles(api), []);
  return <MemoryFilesContext value={files}>{children}</MemoryFilesContext>;
}

const SCOPES: { scope: MemoryScope; label: string; icon: typeof UserIcon }[] = [
  { scope: 'personal', label: 'Personal', icon: UserIcon },
  { scope: 'household', label: 'Household', icon: HouseIcon },
];

function FileLink({ row, active }: { row: FileRow; active: boolean }) {
  const now = new Date();
  return (
    <Link
      to="/memory/$scope/$"
      params={memoryRouteParams(row.scope, row.path)}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group flex h-8 items-center gap-2 rounded-md px-2 text-sm outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset',
        active ? 'bg-accent text-foreground' : 'text-foreground/85 hover:bg-accent/60 hover:text-foreground',
      )}
    >
      <FileTextIcon className={cn('size-4 shrink-0', active ? 'text-foreground' : 'text-muted-foreground')} />
      <span className={cn('min-w-0 flex-1 truncate', row.entry === null && 'text-muted-foreground')}>{row.path}</span>
      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
        {row.entry === null ? 'new' : fileMeta(row.entry, now).split(' · ').slice(-1)[0]}
      </span>
    </Link>
  );
}

function SearchResults({ results, active }: { results: MemorySearchResult[]; active: string | null }) {
  if (results.length === 0) {
    return <p className="px-2 py-6 text-center text-xs text-muted-foreground">Nothing matches.</p>;
  }
  return (
    <div className="flex flex-col gap-px">
      {results.map((result) => {
        const key = `${result.scope}/${result.path}`;
        return (
          <Link
            key={key}
            to="/memory/$scope/$"
            params={memoryRouteParams(result.scope, result.path)}
            className={cn(
              'flex flex-col gap-0.5 rounded-md px-2 py-1.5 text-sm outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset',
              active === key ? 'bg-accent' : 'hover:bg-accent/60',
            )}
          >
            <span className="flex items-center gap-2">
              <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{result.path}</span>
              <span className="text-2xs text-muted-foreground">{result.scope}</span>
            </span>
            <span className="line-clamp-2 ps-6 text-xs text-muted-foreground">{flatSnippet(result.snippet)}</span>
          </Link>
        );
      })}
    </div>
  );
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

export function MemoryFileList({ active }: { active: string | null }) {
  const files = useMemoryFiles();
  const [query, setQuery] = useState('');
  const { results, searching } = useMemorySearch(query);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-3 pt-1 pb-2">
        <div className="flex h-8 items-center gap-2 rounded-md border border-input bg-background px-2 text-sm focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/24 dark:bg-input/32">
          {searching ? <Spinner size="sm" /> : <SearchIcon className="size-4 shrink-0 text-muted-foreground" />}
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search memory"
            aria-label="Search memory"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
          />
          {query.length > 0 ? (
            <Button size="icon-micro" variant="ghost-muted" aria-label="Clear search" onClick={() => setQuery('')}>
              <XIcon />
            </Button>
          ) : null}
        </div>
      </div>
      <ScrollArea scrollFade className="min-h-0 flex-1">
        <div className="flex flex-col gap-4 px-3 pb-4">
          {results !== null ? (
            <SearchResults results={results} active={active} />
          ) : files.data === null ? (
            <div className="space-y-2 px-2 pt-2">
              {[0, 1, 2, 3].map((index) => (
                <Skeleton key={index} className="h-4 w-full rounded" />
              ))}
            </div>
          ) : (
            SCOPES.map(({ scope, label, icon: Icon }) => (
              <div key={scope} className="flex flex-col gap-px">
                <p className="flex items-center gap-1.5 px-2 pt-1 pb-1.5 text-2xs font-medium text-muted-foreground/80">
                  <Icon className="size-3" />
                  {label}
                </p>
                {scopeRows(files.data ?? [], scope).map((row) => (
                  <FileLink key={row.path} row={row} active={active === `${scope}/${row.path}`} />
                ))}
              </div>
            ))
          )}
          {files.error === null ? null : <p className="px-2 text-xs text-destructive-foreground">{files.error}</p>}
        </div>
      </ScrollArea>
    </div>
  );
}

export function NewFileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const files = useMemoryFiles();
  const [scope, setScope] = useState<MemoryScope>('personal');
  const [path, setPath] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const normalized = normalizePath(path);
  const create = async () => {
    const found = pathProblem(normalized);
    setProblem(found);
    if (found !== null) return;
    setBusy(true);
    try {
      await putMemoryFile(api, scope, normalized, templateFor(normalized), 0);
      await files.reload();
      onClose();
      await navigate({ to: '/memory/$scope/$', params: memoryRouteParams(scope, normalized), search: { edit: true } });
    } catch (cause) {
      setProblem(isConflict(cause) ? `${scope}/${normalized} already exists.` : errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onOpenChangeComplete={(next) => {
        if (!next) {
          setPath('');
          setProblem(null);
        }
      }}
    >
      <DialogPopup className="max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <DialogHeader>
            <DialogTitle>New memory file</DialogTitle>
            <DialogDescription>Hector reads these files when they matter to a conversation.</DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <ToggleGroup
              value={[scope]}
              onValueChange={(value) => {
                const next = value[0];
                if (next === 'personal' || next === 'household') setScope(next);
              }}
              aria-label="Scope"
            >
              <ToggleGroupItem value="personal">Personal</ToggleGroupItem>
              <ToggleGroupItem value="household">Household</ToggleGroupItem>
            </ToggleGroup>
            <FieldLabel
              label="Path"
              hint={
                normalized.length > 0
                  ? `${scope}/${normalized}`
                  : 'Up to three lowercase segments, like projects/garden.md'
              }
            >
              <Input
                value={path}
                autoFocus
                placeholder="projects/garden"
                className="font-mono"
                onChange={(event) => setPath(event.currentTarget.value)}
              />
            </FieldLabel>
            {problem === null ? null : <SettingsNotice tone="error">{problem}</SettingsNotice>}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || normalized.length === 0}>
              {busy ? <Spinner size="sm" /> : null}
              Create file
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

export function MemoryHeaderActions() {
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const download = async () => {
    setExporting(true);
    await attempt('Could not export memory', async () => {
      const blob = await exportMemory(api);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = EXPORT_FILENAME;
      link.click();
      URL.revokeObjectURL(url);
      notifySuccess('Memory exported', EXPORT_FILENAME);
    });
    setExporting(false);
  };
  return (
    <div className="ms-auto flex shrink-0 items-center gap-1">
      <Button size="xs" variant="ghost" disabled={exporting} onClick={() => void download()}>
        {exporting ? <Spinner size="xs" /> : <DownloadIcon />}
        <span className="max-sm:sr-only">Export</span>
      </Button>
      <Button size="xs" variant="outline" onClick={() => setCreating(true)}>
        <FilePlusIcon />
        New file
      </Button>
      <NewFileDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
