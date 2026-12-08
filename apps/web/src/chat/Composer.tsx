import { composerKeyAction } from '@hector/client/chat-view';
import { fileSize } from '@hector/client/format';
import { FileIcon, PaperclipIcon, XIcon } from 'lucide-react';
import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { Button } from '~/components/ui/button';
import { SharedTooltipTrigger } from '~/components/ui/shared-tooltip';
import { Spinner } from '~/components/ui/spinner';
import { cn } from '~/lib/utils';
import { composerControlClassName } from './Pickers';

export type PendingFile = { id: string; name: string; size: number };

function SendIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M8 3L8 13M8 3L4 7M8 3L12 7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function AttachmentChip({ file, onRemove }: { file: PendingFile; onRemove: () => void }) {
  return (
    <span className="inline-flex h-8 min-w-0 max-w-64 items-center gap-1.5 rounded-lg border border-border/60 bg-background/60 ps-2 pe-1 text-xs dark:bg-input/32">
      <FileIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate font-medium">{file.name}</span>
      <span className="shrink-0 text-muted-foreground tabular-nums">{fileSize(file.size)}</span>
      <Button
        type="button"
        size="icon-micro"
        variant="ghost-muted"
        aria-label={`Remove ${file.name}`}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </span>
  );
}

export function Composer({
  draft,
  onDraftChange,
  files,
  onRemoveFile,
  onAddFiles,
  onSend,
  onStop,
  streaming,
  sending,
  placeholder,
  modelControl,
  contextStrip,
  textareaRef,
}: {
  draft: string;
  onDraftChange: (text: string) => void;
  files: PendingFile[];
  onRemoveFile: (id: string) => void;
  onAddFiles: (files: File[]) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  sending: boolean;
  placeholder: string;
  modelControl: ReactNode;
  contextStrip: ReactNode;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const canSend = !streaming && !sending && (draft.trim().length > 0 || files.length > 0);

  return (
    <div className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width)">
      <form
        aria-label="Message composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend) onSend();
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          if (event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          setDragOver(false);
          onAddFiles([...event.dataTransfer.files]);
        }}
        className={cn(
          'group/composer relative z-10 rounded-2xl bg-card shadow-composer transition-[background-color] duration-200 dark:bg-(--surface-raised) dark:shadow-none',
          'after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-black/8 dark:after:border-white/5',
          dragOver && 'bg-accent/45 ring-1 ring-primary/70 ring-inset',
        )}
        data-chat-composer-form="true"
      >
        {files.length > 0 ? (
          <div className="flex flex-wrap gap-1.5 px-3 pt-3">
            {files.map((file) => (
              <AttachmentChip key={file.id} file={file} onRemove={() => onRemoveFile(file.id)} />
            ))}
          </div>
        ) : null}
        <div className="relative px-4 pt-3.5 pb-2 sm:pt-4">
          <textarea
            ref={textareaRef}
            value={draft}
            rows={2}
            placeholder={placeholder}
            aria-label="Message"
            disabled={sending}
            onChange={(event) => onDraftChange(event.currentTarget.value)}
            onPaste={(event) => {
              const pasted = [...event.clipboardData.files];
              if (pasted.length > 0) {
                event.preventDefault();
                onAddFiles(pasted);
              }
            }}
            onKeyDown={(event) => {
              const action = composerKeyAction({
                key: event.key,
                shiftKey: event.shiftKey,
                metaKey: event.metaKey,
                ctrlKey: event.ctrlKey,
                altKey: event.altKey,
                isComposing: event.nativeEvent.isComposing,
              });
              if (action !== 'send') return;
              event.preventDefault();
              if (canSend) onSend();
            }}
            className="field-sizing-content block max-h-[min(20rem,40vh)] min-h-12 w-full resize-none bg-transparent text-base text-foreground leading-relaxed outline-none placeholder:text-placeholder sm:text-sm"
          />
        </div>
        <div className="flex items-center gap-1 px-2.5 pb-2.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              const picked = [...(event.currentTarget.files ?? [])];
              event.currentTarget.value = '';
              if (picked.length > 0) onAddFiles(picked);
            }}
          />
          <SharedTooltipTrigger
            label="Attach files"
            render={
              <button
                type="button"
                aria-label="Attach files"
                disabled={sending}
                className={composerControlClassName('w-7 px-0')}
                onClick={() => fileInputRef.current?.click()}
              />
            }
          >
            <PaperclipIcon aria-hidden />
          </SharedTooltipTrigger>
          <div className="min-w-0 flex-1" />
          {modelControl}
          {streaming ? (
            <SharedTooltipTrigger
              label="Stop"
              render={
                <button
                  type="button"
                  aria-label="Stop generation"
                  onClick={onStop}
                  className="ms-1 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-destructive/90 text-white shadow-destructive/24 shadow-xs inset-shadow-control-highlight transition-colors duration-150 hover:bg-destructive active:shadow-none sm:size-8"
                />
              }
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                <rect x="2" y="2" width="8" height="8" rx="1.5" />
              </svg>
            </SharedTooltipTrigger>
          ) : (
            <button
              type="submit"
              aria-label={sending ? 'Sending' : 'Send message'}
              aria-busy={sending || undefined}
              disabled={!canSend}
              className="relative isolate ms-1 flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-message-action text-message-action-foreground shadow-message-action/24 shadow-xs transition-all duration-150 enabled:cursor-pointer enabled:inset-shadow-control-highlight hover:scale-105 hover:bg-message-action-hover active:shadow-none disabled:pointer-events-none disabled:bg-foreground/12 disabled:text-muted-foreground disabled:shadow-none sm:size-8"
            >
              {sending ? <Spinner size="sm" /> : <SendIcon />}
            </button>
          )}
        </div>
      </form>
      <div className="flex min-w-0 items-center gap-2 px-2 pt-2 text-muted-foreground">{contextStrip}</div>
    </div>
  );
}
