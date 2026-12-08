import { useNavigate } from '@tanstack/react-router';
import { ArrowDownIcon, ArrowUpIcon, LogOutIcon, MonitorIcon, MoonIcon, SquarePenIcon, SunIcon } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { signOut } from '~/api';
import { useChatPaletteGroups } from '~/chat/palette';
import { filterPaletteGroups, type PaletteGroup, type PaletteItem, useCommandPalette } from '~/command-palette';
import { DESTINATIONS } from '~/navigation';
import { isMacLike, matchesShortcut, SHORTCUTS, type Shortcut, shortcutLabel } from '~/shortcuts';
import { setThemePreference, type ThemePreference, useThemePreference } from '~/theme';
import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandShortcut,
} from './ui/command';
import { Kbd, KbdGroup } from './ui/kbd';
import { PickerRowContent } from './ui/picker-row-content';
import { usePaletteNavGroups } from './usePaletteNavGroups';
import { usePaletteWorkGroups } from './usePaletteWorkGroups';

const ITEM_ICON_CLASS = 'size-4 text-icon-muted';

type PaletteAction = PaletteItem & {
  icon: ReactNode;
  description?: string;
  shortcut?: Shortcut;
  checked?: boolean;
  run: () => void;
};

function themeItem(value: ThemePreference, title: string, icon: ReactNode, current: ThemePreference): PaletteAction {
  return {
    value: `theme:${value}`,
    title,
    icon,
    keywords: ['theme', 'appearance', 'color'],
    checked: current === value,
    run: () => setThemePreference(value),
  };
}

function usePaletteGroups(close: () => void, query: string): PaletteGroup<PaletteAction>[] {
  const navigate = useNavigate();
  const theme = useThemePreference();
  const chat = useChatPaletteGroups(close, query);
  const work = usePaletteWorkGroups(close, query);
  const nav = usePaletteNavGroups(close, query);
  const go = (to: string) => () => {
    close();
    void navigate({ to });
  };
  const destination = (key: keyof typeof DESTINATIONS): PaletteAction => {
    const { to, label, icon: Icon, keywords } = DESTINATIONS[key];
    return { value: `go:${to}`, title: label, keywords, icon: <Icon className={ITEM_ICON_CLASS} />, run: go(to) };
  };
  return [
    {
      value: 'actions',
      label: 'Actions',
      items: [
        {
          value: 'action:new-chat',
          title: 'New chat',
          keywords: ['thread', 'start', 'conversation'],
          icon: <SquarePenIcon className={ITEM_ICON_CLASS} />,
          shortcut: SHORTCUTS.newChat,
          run: go('/'),
        },
        ...chat.actions,
        ...work.actions,
      ],
    },
    chat.threads,
    {
      value: 'go',
      label: 'Go to',
      items: [destination('inbox'), destination('pursuits'), destination('memory'), destination('settings')],
    },
    ...nav,
    ...work.groups,
    {
      value: 'appearance',
      label: 'Appearance',
      items: [
        themeItem('system', 'Match system theme', <MonitorIcon className={ITEM_ICON_CLASS} />, theme),
        themeItem('light', 'Light theme', <SunIcon className={ITEM_ICON_CLASS} />, theme),
        themeItem('dark', 'Dark theme', <MoonIcon className={ITEM_ICON_CLASS} />, theme),
      ],
    },
    {
      value: 'account',
      label: 'Account',
      items: [
        {
          value: 'account:sign-out',
          title: 'Sign out',
          keywords: ['log out', 'logout'],
          icon: <LogOutIcon className={ITEM_ICON_CLASS} />,
          run: () => {
            close();
            void signOut().finally(() => navigate({ to: '/sign-in', replace: true }));
          },
        },
      ],
    },
  ];
}

function CommandPaletteDialog() {
  const setOpen = useCommandPalette((state) => state.setOpen);
  const close = () => setOpen(false);
  const [query, setQuery] = useState('');
  const groups = usePaletteGroups(close, query);
  const visible = filterPaletteGroups(groups, query);
  const mac = isMacLike();

  return (
    <CommandDialogPopup aria-label="Command palette" className="overflow-hidden" data-command-palette="true">
      <Command
        aria-label="Command palette"
        mode="none"
        items={visible.flatMap((group) => group.items.map((item) => item.value))}
        value={query}
        onValueChange={(next) => setQuery(next)}
      >
        <CommandInput placeholder="Search chats, commands, settings and memory..." />
        <CommandPanel className="flex max-h-[min(28rem,70vh)] min-h-0 flex-col">
          {visible.length === 0 ? (
            <div className="py-10 text-center text-sm text-muted-foreground">No matching commands.</div>
          ) : (
            <CommandList>
              {visible.map((group) => (
                <CommandGroup items={group.items} key={group.value}>
                  <CommandGroupLabel>{group.label}</CommandGroupLabel>
                  <CommandCollection>
                    {(item: PaletteAction) => (
                      <CommandItem
                        key={item.value}
                        value={item.value}
                        {...(item.checked === undefined ? {} : { 'aria-checked': item.checked })}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => item.run()}
                      >
                        <PickerRowContent variant="palette" icon={item.icon} title={item.title} />
                        {item.description !== undefined ? (
                          <span className="ms-auto shrink-0 text-xs text-muted-foreground/70 tabular-nums">
                            {item.description}
                          </span>
                        ) : null}
                        {item.checked ? (
                          <span className="ms-auto text-xs text-muted-foreground/70">Current</span>
                        ) : null}
                        {item.shortcut ? <CommandShortcut>{shortcutLabel(item.shortcut, mac)}</CommandShortcut> : null}
                      </CommandItem>
                    )}
                  </CommandCollection>
                </CommandGroup>
              ))}
            </CommandList>
          )}
        </CommandPanel>
        <CommandFooter className="max-sm:flex-col max-sm:items-start">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <KbdGroup>
              <Kbd>
                <ArrowUpIcon />
              </Kbd>
              <Kbd>
                <ArrowDownIcon />
              </Kbd>
              <span>Navigate</span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>Enter</Kbd>
              <span>Select</span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>Esc</Kbd>
              <span>Close</span>
            </KbdGroup>
          </div>
        </CommandFooter>
      </Command>
    </CommandDialogPopup>
  );
}

export function CommandPalette({ children }: { children: ReactNode }) {
  const open = useCommandPalette((state) => state.open);
  const session = useCommandPalette((state) => state.session);
  const setOpen = useCommandPalette((state) => state.setOpen);

  useEffect(() => {
    const mac = isMacLike();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchesShortcut(event, SHORTCUTS.commandPalette, mac)) return;
      event.preventDefault();
      event.stopPropagation();
      useCommandPalette.getState().toggle();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <div className="contents" inert={open}>
        {children}
      </div>
      <CommandPaletteDialog key={session} />
    </CommandDialog>
  );
}
