import { cwdProblem, filterModels, groupModelsByProvider, providerMonogram } from '@hector/client/chat-view';
import { errorText, modelLabel } from '@hector/client/format';
import {
  runnerBindingLabel,
  runnerPickerEntries,
  SANDBOX_PICKER_ID,
  SANDBOX_SUBTITLE,
} from '@hector/client/runner-format';
import type { Model, Runner } from '@hector/protocol';
import {
  CheckIcon,
  ChevronDownIcon,
  CloudIcon,
  FolderIcon,
  LayersIcon,
  MonitorIcon,
  SearchIcon,
  SparklesIcon,
} from 'lucide-react';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Popover, PopoverPopup, PopoverTrigger } from '~/components/ui/popover';
import { cn } from '~/lib/utils';

export type RunnerBinding = { runnerId: string | null; cwd: string | null };

type PickerState = {
  open: 'model' | 'runner' | null;
  setOpen: (open: 'model' | 'runner' | null) => void;
};

export const useComposerPickers = create<PickerState>((set) => ({
  open: null,
  setOpen: (open) => set({ open }),
}));

const ALL_PROVIDERS = '__all__';

export function composerControlClassName(className?: string) {
  return cn(
    'relative inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-(--control-radius) border border-transparent px-2 font-medium text-base text-foreground/80 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-64 data-popup-open:bg-accent sm:text-sm [&:active:not([aria-haspopup])]:scale-[0.97] [&_svg:not([class*=size-])]:size-4 [&_svg:not([class*=text-])]:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0',
    className,
  );
}

function RailButton({
  active,
  label,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      className={cn(
        'relative flex size-9 cursor-pointer items-center justify-center rounded-md font-semibold text-2xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        active ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
      )}
    >
      {children}
      {active ? <span aria-hidden className="absolute -right-1 h-5 w-0.75 rounded-full bg-primary" /> : null}
    </button>
  );
}

function PickerRow({
  selected,
  title,
  description,
  icon,
  onSelect,
  ...rest
}: {
  selected: boolean;
  title: string;
  description?: string;
  icon: ReactNode;
  onSelect: () => void;
} & Omit<ComponentProps<'button'>, 'title' | 'onSelect'>) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className="group flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent data-[highlighted=true]:bg-accent"
      {...rest}
    >
      <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-sm leading-snug">{title}</span>
          {selected ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
        </span>
        {description !== undefined ? (
          <span className="truncate text-muted-foreground text-xs leading-snug">{description}</span>
        ) : null}
      </span>
    </button>
  );
}

function focusSibling(event: KeyboardEvent<HTMLElement>, list: HTMLElement | null): void {
  if (list === null || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
  const options = [...list.querySelectorAll<HTMLButtonElement>('[role=option]')];
  if (options.length === 0) return;
  event.preventDefault();
  const index = options.indexOf(document.activeElement as HTMLButtonElement);
  const next = event.key === 'ArrowDown' ? (index + 1) % options.length : index <= 0 ? options.length - 1 : index - 1;
  options[next]?.focus();
}

export function ModelPicker({
  models,
  selected,
  onSelect,
}: {
  models: Model[];
  selected: string | null;
  onSelect: (model: string | null) => void;
}) {
  const open = useComposerPickers((state) => state.open === 'model');
  const setOpen = useComposerPickers((state) => state.setOpen);
  const [provider, setProvider] = useState(ALL_PROVIDERS);
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const groups = groupModelsByProvider(models);
  const scoped = provider === ALL_PROVIDERS ? models : models.filter((model) => model.providerName === provider);
  const visible = filterModels(scoped, query);
  const label = selected === null ? 'Default chain' : modelLabel(selected, models).model;
  const showDefault = provider === ALL_PROVIDERS && 'default chain'.includes(query.trim().toLowerCase());

  function choose(model: string | null): void {
    onSelect(model);
    setOpen(null);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next ? 'model' : null);
        if (next) setQuery('');
      }}
    >
      <PopoverTrigger className={composerControlClassName('max-w-56')} aria-label={`Model: ${label}`}>
        <SparklesIcon aria-hidden />
        <span className="min-w-0 truncate">{label}</span>
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="end"
        padding="none"
        initialFocus={searchRef}
        className="w-[min(30rem,calc(100vw-2rem))]"
      >
        <div className="flex max-h-[min(22rem,60vh)] min-h-44">
          <div className="flex w-12 shrink-0 flex-col gap-1 overflow-y-auto border-border/70 border-r bg-muted/30 p-1.5">
            <RailButton
              active={provider === ALL_PROVIDERS}
              label="All providers"
              onClick={() => setProvider(ALL_PROVIDERS)}
            >
              <LayersIcon className="size-4.5" />
            </RailButton>
            <div aria-hidden className="mx-1 my-0.5 border-border/70 border-b" />
            {groups.map((group) => (
              <RailButton
                key={group.provider}
                active={provider === group.provider}
                label={group.provider}
                onClick={() => setProvider(group.provider)}
              >
                {providerMonogram(group.provider)}
              </RailButton>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="px-3 pt-3 pb-2">
              <div className="flex items-center gap-2 border-primary/70 border-b pb-2 focus-within:border-primary">
                <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={(event) => focusSibling(event, listRef.current)}
                  placeholder="Search models..."
                  aria-label="Search models"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>
            <div
              ref={listRef}
              role="listbox"
              aria-label="Models"
              tabIndex={-1}
              onKeyDown={(event) => focusSibling(event, listRef.current)}
              className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
            >
              {showDefault ? (
                <PickerRow
                  selected={selected === null}
                  title="Default chain"
                  description="Your fallback order from settings"
                  icon={<SparklesIcon className="size-4" />}
                  onSelect={() => choose(null)}
                />
              ) : null}
              {visible.map((model) => (
                <PickerRow
                  key={model.id}
                  selected={selected === model.id}
                  title={model.modelId}
                  description={provider === ALL_PROVIDERS ? model.providerName : undefined}
                  icon={<span className="font-semibold text-[0.5625rem]">{providerMonogram(model.providerName)}</span>}
                  onSelect={() => choose(model.id)}
                />
              ))}
              {visible.length === 0 && !showDefault ? (
                <p className="px-2 py-6 text-center text-muted-foreground text-sm">No matching models</p>
              ) : null}
            </div>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function RunnerDot({ online }: { online: boolean }) {
  return (
    <span
      aria-hidden
      className={cn('size-1.5 shrink-0 rounded-full', online ? 'bg-success' : 'bg-muted-foreground/40')}
    />
  );
}

export function RunnerPicker({
  runners,
  binding,
  sandboxEnabled,
  onSave,
}: {
  runners: Runner[];
  binding: RunnerBinding;
  sandboxEnabled: boolean;
  onSave: (binding: RunnerBinding) => Promise<void>;
}) {
  const open = useComposerPickers((state) => state.open === 'runner');
  const setOpen = useComposerPickers((state) => state.setOpen);
  const [selection, setSelection] = useState<string | null>(binding.runnerId);
  const [cwd, setCwd] = useState(binding.cwd ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const bound = runners.find((runner) => runner.id === binding.runnerId) ?? null;
  const entries = runnerPickerEntries({ runners, boundRunnerId: binding.runnerId, selection, sandboxEnabled });
  const sandboxChosen = entries.some((entry) => entry.selected && entry.sandbox);
  const selectedRunner = entries.find((entry) => entry.selected && !entry.sandbox);
  const selected = selectedRunner !== undefined ? selectedRunner.runner : null;
  const label = runnerBindingLabel(runners, binding.runnerId);

  useEffect(() => {
    if (open) {
      setSelection(binding.runnerId);
      setCwd(binding.cwd ?? '');
      setError(null);
    }
  }, [open, binding.runnerId, binding.cwd]);

  async function persist(next: RunnerBinding): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await onSave(next);
      setOpen(null);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  function save(): void {
    if (sandboxChosen) {
      void persist({ runnerId: SANDBOX_PICKER_ID, cwd: null });
      return;
    }
    const problem = selection === null ? null : cwdProblem(cwd);
    if (problem !== null) {
      setError(problem);
      return;
    }
    const value = cwd.trim();
    void persist({ runnerId: selection, cwd: selection === null || value.length === 0 ? null : value });
  }

  return (
    <Popover open={open} onOpenChange={(next) => setOpen(next ? 'runner' : null)}>
      <PopoverTrigger
        className={composerControlClassName('h-6 gap-1.5 px-1.5 font-normal text-muted-foreground text-xs sm:text-xs')}
        aria-label={`Runner: ${label}`}
      >
        <MonitorIcon aria-hidden className="size-3.5" />
        <span className="min-w-0 truncate">{label}</span>
        {bound !== null ? <RunnerDot online={bound.online} /> : null}
        {binding.cwd !== null && binding.runnerId !== null ? (
          <>
            <FolderIcon aria-hidden className="ms-1 size-3.5" />
            <span className="min-w-0 max-w-48 truncate font-mono">{binding.cwd}</span>
          </>
        ) : null}
        <ChevronDownIcon aria-hidden className="size-3" />
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" padding="none" className="w-[min(22rem,calc(100vw-2rem))]">
        <form
          className="flex flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <p className="px-3 pt-3 pb-1 text-muted-foreground text-xs">
            Tools in this chat run on the device you pick. Without one, Hector only chats.
          </p>
          <div
            ref={listRef}
            role="listbox"
            aria-label="Runners"
            onKeyDown={(event) => focusSibling(event, listRef.current)}
            className="max-h-60 overflow-y-auto p-1.5"
          >
            <PickerRow
              selected={selection === null}
              title="No runner"
              description="Chat only, no shell or files"
              icon={<MonitorIcon className="size-4" />}
              onSelect={() => setSelection(null)}
            />
            {entries.map((entry) => (
              <PickerRow
                key={entry.value}
                selected={entry.selected}
                title={entry.label}
                description={
                  entry.sandbox
                    ? SANDBOX_SUBTITLE
                    : `${entry.online ? 'Online' : 'Offline'} · ${entry.runner.platform} · ${entry.runner.kind}`
                }
                icon={
                  entry.online === null ? (
                    <CloudIcon className="size-4" />
                  ) : (
                    <RunnerDot online={entry.online === true} />
                  )
                }
                onSelect={() => setSelection(entry.value)}
              />
            ))}
            {runners.length === 0 && !sandboxEnabled ? (
              <p className="px-2 py-2 text-muted-foreground text-xs">No runners yet. Pair one in Settings, Runners.</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5 border-border/70 border-t px-3 py-3">
            {sandboxChosen ? (
              <p className={cn('text-xs', error === null ? 'text-muted-foreground' : 'text-destructive')}>
                {error ?? 'The sandbox runs its tools in its own workspace, no folder to pick.'}
              </p>
            ) : (
              <>
                <label htmlFor="runner-cwd" className="font-medium text-muted-foreground text-xs">
                  Working directory
                </label>
                <Input
                  id="runner-cwd"
                  size="sm"
                  className="font-mono"
                  placeholder={selected?.allowedDirs[0] ?? '/home/you/project'}
                  disabled={selection === null}
                  value={selection === null ? '' : cwd}
                  aria-invalid={error !== null || undefined}
                  onChange={(event) => {
                    setCwd(event.currentTarget.value);
                    setError(null);
                  }}
                />
                <p className={cn('text-xs', error === null ? 'text-muted-foreground' : 'text-destructive')}>
                  {error ??
                    (selected === null
                      ? 'Pick a runner to set where commands run.'
                      : `Allowed: ${selected.allowedDirs.join(', ') || 'none reported'}`)}
                </p>
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" size="sm" variant="ghost-muted" onClick={() => setOpen(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={busy}>
                Save
              </Button>
            </div>
          </div>
        </form>
      </PopoverPopup>
    </Popover>
  );
}
