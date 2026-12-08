import { listMemoryFiles } from '@hector/client/memory-api';
import type { MemoryFileEntry } from '@hector/protocol';
import { useNavigate } from '@tanstack/react-router';
import { FileTextIcon } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { api } from '~/api';
import type { PaletteGroup, PaletteItem } from '~/command-palette';
import { memoryRouteParams } from '~/memory-route';
import { useSettingsEntries } from './settings/SettingsSidebarNav';

const ITEM_ICON_CLASS = 'size-4 text-icon-muted';

export type NavPaletteAction = PaletteItem & { icon: ReactNode; description?: string; run: () => void };

function useMemoryEntries(): MemoryFileEntry[] {
  const [files, setFiles] = useState<MemoryFileEntry[]>([]);
  useEffect(() => {
    let live = true;
    listMemoryFiles(api).then(
      (entries) => {
        if (live) setFiles(entries);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return files;
}

export function usePaletteNavGroups(close: () => void, query: string): PaletteGroup<NavPaletteAction>[] {
  const navigate = useNavigate();
  const settings = useSettingsEntries();
  const memory = useMemoryEntries();
  if (query.trim().length === 0) {
    return [];
  }
  return [
    {
      value: 'settings',
      label: 'Settings',
      items: settings.map(({ path, label, icon: Icon, keywords }) => ({
        value: `settings:${path}`,
        title: label,
        keywords: ['settings', ...(keywords ?? [])],
        icon: <Icon className={ITEM_ICON_CLASS} />,
        run: () => {
          close();
          void navigate({ to: path });
        },
      })),
    },
    {
      value: 'memory',
      label: 'Memory',
      items: memory.map((file) => ({
        value: `memory:${file.scope}/${file.path}`,
        title: file.path,
        description: file.scope === 'household' ? 'Household' : 'Personal',
        keywords: ['memory', file.scope],
        icon: <FileTextIcon className={ITEM_ICON_CLASS} />,
        run: () => {
          close();
          void navigate({ to: '/memory/$scope/$', params: memoryRouteParams(file.scope, file.path) });
        },
      })),
    },
  ];
}
