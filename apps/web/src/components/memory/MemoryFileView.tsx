import { ApiError } from '@hector/client/api';
import { dateTime, relativeAge, timeAgo } from '@hector/client/format';
import {
  deleteMemoryFile,
  getMemoryFile,
  getMemoryVersion,
  isConflict,
  isStandardFile,
  listMemoryVersions,
  putMemoryFile,
  restoreMemoryVersion,
} from '@hector/client/memory-api';
import { templateFor } from '@hector/client/memory-format';
import type { MemoryFile, MemoryScope, MemoryVersionEntry } from '@hector/protocol';
import { Link, useNavigate } from '@tanstack/react-router';
import { BotIcon, ChevronLeftIcon, HistoryIcon, PencilIcon, Trash2Icon, UserIcon } from 'lucide-react';
import { useState } from 'react';
import { api } from '~/api';
import { useResource } from '~/hooks/useResource';
import { attempt, notifySuccess } from '~/lib/notify';
import { cn } from '~/lib/utils';
import { memoryRouteParams } from '~/memory-route';
import { Markdown } from '../Markdown';
import { ConfirmDialog, type ConfirmRequest } from '../settings/ConfirmDialog';
import { SettingsNotice } from '../settings/SettingsLayout';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { ScrollArea } from '../ui/scroll-area';
import { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle } from '../ui/sheet';
import { Skeleton } from '../ui/skeleton';
import { Spinner } from '../ui/spinner';
import { useMemoryFiles } from './MemoryBrowser';

function blankFile(scope: MemoryScope, path: string): MemoryFile {
  return {
    scope,
    path,
    version: 0,
    updatedAt: new Date(0).toISOString(),
    updatedVia: 'user',
    content: templateFor(path),
  };
}

async function loadFile(scope: MemoryScope, path: string): Promise<MemoryFile> {
  try {
    return await getMemoryFile(api, scope, path);
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 404) return blankFile(scope, path);
    throw cause;
  }
}

function ViaIcon({ via }: { via: 'user' | 'agent' }) {
  const Icon = via === 'agent' ? BotIcon : UserIcon;
  return <Icon className="size-3.5 shrink-0 text-muted-foreground" />;
}

function HistorySheet({
  open,
  file,
  onClose,
  onRestored,
}: {
  open: boolean;
  file: MemoryFile;
  onClose: () => void;
  onRestored: (file: MemoryFile) => void;
}) {
  const versions = useResource(
    () => listMemoryVersions(api, file.scope, file.path),
    [file.scope, file.path, file.version],
    open,
  );
  const [selected, setSelected] = useState<number | null>(null);
  const list = versions.data ?? [];
  const chosen: MemoryVersionEntry | undefined = list.find((entry) => entry.version === selected) ?? list[0];
  const content = useResource(
    () => (chosen === undefined ? Promise.resolve('') : getMemoryVersion(api, file.scope, file.path, chosen.version)),
    [chosen?.version, file.scope, file.path],
    open && chosen !== undefined,
  );
  const [busy, setBusy] = useState(false);
  const now = new Date();
  const restore = async () => {
    if (chosen === undefined) return;
    setBusy(true);
    const restored = await attempt('Could not restore the version', () =>
      restoreMemoryVersion(api, file.scope, file.path, chosen.version),
    );
    setBusy(false);
    if (restored !== undefined) {
      notifySuccess(`Restored version ${chosen.version}`, `Saved as version ${restored.version}`);
      onRestored(restored);
      onClose();
    }
  };
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetPopup side="right" className="w-full max-w-xl">
        <SheetHeader>
          <SheetTitle>History</SheetTitle>
          <SheetDescription className="font-mono text-xs">
            {file.scope}/{file.path}
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 pb-6">
          <div className="max-h-56 shrink-0 overflow-y-auto rounded-xl border border-border/60 bg-card/40">
            {versions.data === null ? (
              <div className="space-y-2 p-3">
                <Skeleton className="h-4 w-full rounded" />
                <Skeleton className="h-4 w-2/3 rounded" />
              </div>
            ) : (
              list.map((entry) => (
                <button
                  key={entry.version}
                  type="button"
                  aria-pressed={chosen?.version === entry.version}
                  onClick={() => setSelected(entry.version)}
                  className={cn(
                    'flex w-full items-center gap-3 border-border/50 px-3 py-2 text-start text-sm not-first:border-t',
                    chosen?.version === entry.version ? 'bg-accent/70' : 'hover:bg-accent/40',
                  )}
                >
                  <span className="w-9 shrink-0 font-mono text-xs text-muted-foreground">v{entry.version}</span>
                  <ViaIcon via={entry.via} />
                  <span className="min-w-0 flex-1 truncate">{entry.via === 'agent' ? 'Hector' : entry.authorName}</span>
                  <span
                    className="shrink-0 text-xs text-muted-foreground tabular-nums"
                    title={dateTime(entry.createdAt)}
                  >
                    {relativeAge(entry.createdAt, now)}
                  </span>
                  {entry.version === file.version ? <Badge variant="success">Current</Badge> : null}
                </button>
              ))
            )}
          </div>
          {chosen === undefined ? null : (
            <>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                  Version {chosen.version} · {dateTime(chosen.createdAt)}
                </span>
                <Button
                  size="sm"
                  disabled={busy || chosen.version === file.version || content.data === null}
                  onClick={() => void restore()}
                >
                  {busy ? <Spinner size="sm" /> : null}
                  {chosen.version === file.version ? 'Current version' : `Restore v${chosen.version}`}
                </Button>
              </div>
              <ScrollArea scrollFade className="min-h-0 flex-1 rounded-xl border border-border/60">
                <div className="px-4 py-3">
                  {content.data === null ? <Spinner /> : <Markdown source={content.data} />}
                </div>
              </ScrollArea>
            </>
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

export function MemoryFileView({
  scope,
  path,
  startEditing,
}: {
  scope: MemoryScope;
  path: string;
  startEditing: boolean;
}) {
  const navigate = useNavigate();
  const files = useMemoryFiles();
  const file = useResource(() => loadFile(scope, path), [scope, path]);
  const [draft, setDraft] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState(false);
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const current = file.data;
  const editing = draft !== null;
  const now = new Date();

  const [autoOpened, setAutoOpened] = useState(false);
  if (current !== null && !autoOpened) {
    setAutoOpened(true);
    if (startEditing || current.version === 0) setDraft(current.content);
  }

  const save = async () => {
    if (current === null || draft === null) return;
    setSaving(true);
    try {
      const saved = await putMemoryFile(api, scope, path, draft, current.version);
      file.setData(saved);
      setDraft(null);
      setConflict(false);
      void files.reload();
      notifySuccess('Saved', `${scope}/${path} · v${saved.version}`);
      if (startEditing)
        void navigate({ to: '/memory/$scope/$', params: memoryRouteParams(scope, path), search: {}, replace: true });
    } catch (cause) {
      if (isConflict(cause)) setConflict(true);
      else await attempt('Could not save the file', () => Promise.reject(cause));
    } finally {
      setSaving(false);
    }
  };

  const loadLatest = async () => {
    const latest = await attempt('Could not load the latest version', () => loadFile(scope, path));
    if (latest !== undefined) {
      file.setData(latest);
      setConflict(false);
    }
  };

  const remove = () =>
    setRequest({
      title: `Delete ${path}?`,
      description: 'Hector forgets what it holds. Its history goes too.',
      confirmLabel: 'Delete file',
      run: () =>
        attempt('Could not delete the file', async () => {
          await deleteMemoryFile(api, scope, path);
          await files.reload();
          await navigate({ to: '/memory' });
        }),
    });

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3 sm:px-4">
        <Button
          size="icon-xs"
          variant="ghost-muted"
          className="md:hidden"
          aria-label="All files"
          render={<Link to="/memory" />}
        >
          <ChevronLeftIcon />
        </Button>
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="truncate font-mono text-sm text-foreground">
            <span className="text-muted-foreground">{scope}/</span>
            {path}
          </span>
          {current === null || current.version === 0 ? null : (
            <span className="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground sm:inline-flex">
              v{current.version} · {current.updatedVia === 'agent' ? 'Hector' : 'you'} ·{' '}
              {timeAgo(current.updatedAt, now)}
            </span>
          )}
        </div>
        {current === null ? null : editing ? (
          <>
            <Button
              size="xs"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setDraft(null);
                setConflict(false);
                if (current.version === 0) void navigate({ to: '/memory' });
              }}
            >
              Cancel
            </Button>
            <Button size="xs" disabled={saving || conflict} onClick={() => void save()}>
              {saving ? <Spinner size="xs" /> : null}
              Save
            </Button>
          </>
        ) : (
          <>
            {current.version > 0 ? (
              <Button size="xs" variant="ghost" onClick={() => setHistory(true)}>
                <HistoryIcon />
                <span className="max-sm:sr-only">History</span>
              </Button>
            ) : null}
            {isStandardFile(scope, path) || current.version === 0 ? null : (
              <Button size="icon-xs" variant="ghost-destructive" aria-label="Delete file" onClick={remove}>
                <Trash2Icon />
              </Button>
            )}
            <Button size="xs" variant="outline" onClick={() => setDraft(current.content)}>
              <PencilIcon />
              Edit
            </Button>
          </>
        )}
      </div>
      {conflict ? (
        <div className="px-4 pt-3">
          <SettingsNotice
            tone="warning"
            action={
              <Button size="xs" variant="outline" onClick={() => void loadLatest()}>
                Use latest as base
              </Button>
            }
          >
            Someone, maybe Hector, changed this file while you were editing. Your text stays in the editor.
          </SettingsNotice>
        </div>
      ) : null}
      {current === null ? (
        <div className="mx-auto w-full max-w-3xl space-y-3 px-6 py-8">
          {file.error === null ? (
            <>
              <Skeleton className="h-6 w-48 rounded" />
              <Skeleton className="h-4 w-full rounded" />
              <Skeleton className="h-4 w-5/6 rounded" />
            </>
          ) : (
            <SettingsNotice tone="error">{file.error}</SettingsNotice>
          )}
        </div>
      ) : editing ? (
        <div className="flex min-h-0 flex-1 flex-col px-3 py-3 sm:px-4">
          <textarea
            aria-label={`Edit ${scope}/${path}`}
            value={draft}
            spellCheck
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 's' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void save();
              }
            }}
            className="min-h-0 w-full flex-1 resize-none rounded-xl border border-input bg-background px-4 py-3 font-mono text-[0.8125rem] leading-relaxed text-foreground shadow-xs/5 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/24 dark:bg-input/32"
          />
        </div>
      ) : (
        <ScrollArea scrollFade className="min-h-0 flex-1">
          <article className="mx-auto w-full max-w-3xl px-6 py-8">
            {current.content.trim().length === 0 ? (
              <p className="text-sm text-muted-foreground">This file is empty.</p>
            ) : (
              <Markdown source={current.content} />
            )}
          </article>
        </ScrollArea>
      )}
      {current === null || current.version === 0 ? null : (
        <HistorySheet
          open={history}
          file={current}
          onClose={() => setHistory(false)}
          onRestored={(restored) => {
            file.setData(restored);
            void files.reload();
          }}
        />
      )}
      <ConfirmDialog request={request} onClose={() => setRequest(null)} />
    </div>
  );
}
