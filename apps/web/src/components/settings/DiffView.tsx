import { diffRows, fileStatusLabel } from '@hector/client/integration-format';
import type { IntegrationFileDiff } from '@hector/protocol';
import { ChevronDownIcon } from 'lucide-react';
import { useState } from 'react';
import { cn } from '~/lib/utils';

export function FileDiff({ file }: { file: IntegrationFileDiff }) {
  const [open, setOpen] = useState(true);
  const rows = diffRows(file.lines);
  const added = file.lines.filter((line) => line.op === 'add').length;
  const removed = file.lines.filter((line) => line.op === 'del').length;
  return (
    <div className="overflow-hidden rounded-lg border border-border/70 bg-background dark:bg-input/16">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 border-border/60 bg-muted/40 px-3 py-1.5 text-start text-xs hover:bg-muted/60 aria-expanded:border-b"
      >
        <ChevronDownIcon
          className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', !open && '-rotate-90')}
        />
        <span className="min-w-0 flex-1 truncate font-mono text-foreground">{file.path}</span>
        <span className="shrink-0 text-muted-foreground">{fileStatusLabel(file.status)}</span>
        <span className="shrink-0 font-mono tabular-nums text-success">+{added}</span>
        <span className="shrink-0 font-mono tabular-nums text-destructive">−{removed}</span>
      </button>
      {open ? (
        <div className="max-h-96 overflow-auto">
          <table className="w-full border-collapse font-mono text-[0.75rem] leading-5">
            <tbody>
              {rows.map((row, index) =>
                row.kind === 'gap' ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a gap has no line numbers of its own.
                  <tr key={`gap-${index}`} className="bg-muted/30 text-muted-foreground">
                    <td colSpan={3} className="px-3 py-0.5 text-center text-2xs">
                      {row.count} unchanged lines
                    </td>
                  </tr>
                ) : (
                  <tr
                    key={`${row.oldNo ?? '-'}:${row.newNo ?? '-'}`}
                    className={cn(
                      row.op === 'add' && 'bg-success/10 dark:bg-success/12',
                      row.op === 'del' && 'bg-destructive/8 dark:bg-destructive/12',
                    )}
                  >
                    <td className="w-10 select-none px-2 text-end text-muted-foreground/70 tabular-nums">
                      {row.oldNo ?? ''}
                    </td>
                    <td className="w-10 select-none px-2 text-end text-muted-foreground/70 tabular-nums">
                      {row.newNo ?? ''}
                    </td>
                    <td className="whitespace-pre pe-3">
                      <span
                        className={cn(
                          'inline-block w-4 select-none',
                          row.op === 'add' && 'text-success',
                          row.op === 'del' && 'text-destructive',
                        )}
                      >
                        {row.sign}
                      </span>
                      {row.text}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
