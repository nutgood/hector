import { CheckIcon, CopyIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useCopyToClipboard } from '~/hooks/useCopyToClipboard';
import { cn } from '~/lib/utils';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from '../ui/number-field';

export function SettingsNumber({
  value,
  min,
  max,
  label,
  disabled,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  label: string;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  return (
    <NumberField
      value={value}
      min={min}
      max={max}
      disabled={disabled}
      className="w-36"
      onValueChange={(next) => {
        if (next !== null && Number.isFinite(next) && next !== value) onCommit(Math.round(next));
      }}
    >
      <NumberFieldGroup>
        <NumberFieldDecrement />
        <NumberFieldInput aria-label={label} className="px-1 text-center tabular-nums" />
        <NumberFieldIncrement />
      </NumberFieldGroup>
    </NumberField>
  );
}

export function CopyButton({
  value,
  label = 'Copy',
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost-muted"
      className={className}
      aria-label={isCopied ? 'Copied' : label}
      onClick={() => copyToClipboard(value)}
    >
      {isCopied ? <CheckIcon className="text-success" /> : <CopyIcon />}
    </Button>
  );
}

export function CodeLine({ value, className }: { value: string; className?: string }) {
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-lg border border-border/60 bg-muted/40 py-1 ps-3 pe-1 font-mono text-xs text-foreground',
        className,
      )}
    >
      <code className="min-w-0 flex-1 truncate">{value}</code>
      <CopyButton value={value} label="Copy command" />
    </div>
  );
}

export function CommitInput({
  value,
  label,
  placeholder,
  disabled,
  className,
  onCommit,
}: {
  value: string;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setDraft(value);
  }
  const commit = () => {
    const next = draft.trim();
    if (next.length === 0) {
      setDraft(value);
      return;
    }
    if (next !== value) onCommit(next);
  };
  return (
    <Input
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      className={cn('w-full sm:w-56', className)}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        }
        if (event.key === 'Escape') setDraft(value);
      }}
    />
  );
}

export function FieldLabel({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: callers pass the control as children.
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-foreground">{label}</span>
      {children}
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}
