import { modelLabel } from '@hector/client/format';
import type { Model } from '@hector/protocol';
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from 'lucide-react';
import { Button } from '../ui/button';
import { Menu, MenuItem, MenuPopup, MenuTrigger } from '../ui/menu';
import { SettingsEmptyRow, SettingsRow } from './SettingsLayout';

export const CHAIN_MAX = 5;

function move(chain: string[], index: number, delta: -1 | 1): string[] {
  const next = [...chain];
  const target = index + delta;
  const [item] = next.splice(index, 1);
  if (item === undefined || target < 0 || target > chain.length - 1) return chain;
  next.splice(target, 0, item);
  return next;
}

export function ModelChainRows({
  chain,
  models,
  disabled,
  minimum = 1,
  onChange,
}: {
  chain: string[];
  models: Model[];
  disabled?: boolean;
  minimum?: number;
  onChange: (next: string[]) => void;
}) {
  if (chain.length === 0) {
    return <SettingsEmptyRow>No models yet. Add one to start chatting.</SettingsEmptyRow>;
  }
  return chain.map((id, index) => {
    const label = modelLabel(id, models);
    return (
      <SettingsRow
        key={id}
        title={
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-muted text-2xs font-medium text-muted-foreground tabular-nums">
              {index + 1}
            </span>
            <span className="truncate">{label.model}</span>
            {index === 0 ? <span className="text-xs font-normal text-muted-foreground">Primary</span> : null}
          </span>
        }
        description={
          label.provider === null
            ? 'Unknown provider'
            : `${label.provider} · ${index === 0 ? 'tried first' : 'fallback'}`
        }
        control={
          <div className="flex items-center gap-0.5">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={`Move ${label.model} up`}
              disabled={disabled || index === 0}
              onClick={() => onChange(move(chain, index, -1))}
            >
              <ArrowUpIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={`Move ${label.model} down`}
              disabled={disabled || index === chain.length - 1}
              onClick={() => onChange(move(chain, index, 1))}
            >
              <ArrowDownIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={`Remove ${label.model}`}
              disabled={disabled || chain.length <= minimum}
              onClick={() => onChange(chain.filter((item) => item !== id))}
            >
              <XIcon />
            </Button>
          </div>
        }
      />
    );
  });
}

export function AddModelMenu({
  chain,
  models,
  disabled,
  onAdd,
}: {
  chain: string[];
  models: Model[];
  disabled?: boolean;
  onAdd: (id: string) => void;
}) {
  const available = models.filter((model) => !chain.includes(model.id));
  const full = chain.length >= CHAIN_MAX;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="xs" variant="ghost" disabled={disabled || full || available.length === 0}>
            <PlusIcon />
            {full ? `Chain is full · ${CHAIN_MAX} max` : 'Add model'}
          </Button>
        }
      />
      <MenuPopup align="end" className="min-w-56">
        {available.map((model) => (
          <MenuItem key={model.id} onClick={() => onAdd(model.id)}>
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{model.modelId}</span>
              <span className="truncate text-xs text-muted-foreground">{model.providerName}</span>
            </span>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
