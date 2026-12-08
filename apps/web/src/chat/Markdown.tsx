import { useNavigate } from '@tanstack/react-router';
import { CheckIcon, CopyIcon, WrapTextIcon } from 'lucide-react';
import { lexer, type MarkedToken, type Token, type Tokens } from 'marked';
import { type ReactNode, useMemo, useState } from 'react';
import { Button } from '~/components/ui/button';
import { SharedTooltipTrigger } from '~/components/ui/shared-tooltip';
import { useCopyToClipboard } from '~/hooks/useCopyToClipboard';
import { cn } from '~/lib/utils';

type Render = (tokens: readonly Token[]) => ReactNode[];

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function linkTarget(href: string): { kind: 'app'; path: string } | { kind: 'web'; href: string } | null {
  if (href.startsWith('/') && !href.startsWith('//')) {
    return { kind: 'app', path: href };
  }
  try {
    return SAFE_PROTOCOLS.has(new URL(href).protocol) ? { kind: 'web', href } : null;
  } catch {
    return null;
  }
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [wrapped, setWrapped] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const copyLabel = isCopied ? 'Copied' : 'Copy code';
  const wrapLabel = wrapped ? 'Stop wrapping' : 'Wrap lines';
  return (
    <div
      dir="ltr"
      className="chat-markdown-codeblock my-[0.65rem] overflow-hidden rounded-lg border border-border/70 bg-secondary text-start leading-snug dark:border-transparent dark:bg-input/32"
      data-language={language.length > 0 ? language : 'text'}
      data-wrap={wrapped ? 'true' : 'false'}
    >
      <div className="chat-markdown-codeblock-header flex select-none items-center justify-between gap-2 pt-1.5 pr-1.5 pb-0 pl-3">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-2xs">
          <span className="truncate">{language}</span>
        </span>
        <span className="flex items-center gap-0.5" role="toolbar" aria-label="Code block actions">
          <SharedTooltipTrigger
            label={wrapLabel}
            render={
              <Button
                type="button"
                size="icon-xs"
                variant={wrapped ? 'secondary' : 'ghost-muted'}
                aria-pressed={wrapped}
                aria-label={wrapLabel}
                onClick={() => setWrapped((current) => !current)}
              />
            }
          >
            <WrapTextIcon className="size-3" />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={copyLabel}
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={copyLabel}
                onClick={() => copyToClipboard(code)}
              />
            }
          >
            {isCopied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
          </SharedTooltipTrigger>
        </span>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function MarkdownLink({ href, title, children }: { href: string; title: string | null; children: ReactNode }) {
  const navigate = useNavigate();
  const target = linkTarget(href);
  if (target === null) {
    return <span>{children}</span>;
  }
  if (target.kind === 'app') {
    return (
      <a
        href={target.path}
        title={title ?? undefined}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          void navigate({ to: target.path });
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <a href={target.href} title={title ?? undefined} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function renderInline(token: MarkedToken, key: number, inline: Render): ReactNode {
  switch (token.type) {
    case 'text':
      return token.tokens !== undefined && token.tokens.length > 0 ? inline(token.tokens) : token.text;
    case 'escape':
    case 'html':
      return token.text;
    case 'strong':
      return <strong key={key}>{inline(token.tokens)}</strong>;
    case 'em':
      return <em key={key}>{inline(token.tokens)}</em>;
    case 'del':
      return <del key={key}>{inline(token.tokens)}</del>;
    case 'codespan':
      return <code key={key}>{token.text}</code>;
    case 'br':
      return <br key={key} />;
    case 'link':
      return (
        <MarkdownLink key={key} href={token.href} title={token.title ?? null}>
          {inline(token.tokens)}
        </MarkdownLink>
      );
    case 'image':
      return (
        <MarkdownLink key={key} href={token.href} title={token.title}>
          {token.text.length > 0 ? token.text : token.href}
        </MarkdownLink>
      );
    case 'checkbox':
      return <input key={key} type="checkbox" checked={token.checked} readOnly disabled />;
    default:
      return 'raw' in token ? token.raw : null;
  }
}

function Table({ token, inline }: { token: Tokens.Table; inline: Render }) {
  const align = (index: number) => token.align[index] ?? undefined;
  return (
    <div className="chat-markdown-table-container overflow-x-auto">
      <table>
        <thead>
          <tr>
            {token.header.map((cell, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: table columns are positional
              <th key={index} style={{ textAlign: align(index) }}>
                {inline(cell.tokens)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {token.rows.map((row, rowIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: table rows are positional
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: table columns are positional
                <td key={index} style={{ textAlign: align(index) }}>
                  {inline(cell.tokens)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function renderBlock(token: MarkedToken, key: number, block: Render, inline: Render): ReactNode {
  switch (token.type) {
    case 'space':
    case 'def':
      return null;
    case 'paragraph':
      return <p key={key}>{inline(token.tokens)}</p>;
    case 'heading': {
      const Tag = `h${Math.min(6, Math.max(1, token.depth))}` as 'h1';
      return <Tag key={key}>{inline(token.tokens)}</Tag>;
    }
    case 'code':
      return <CodeBlock key={key} code={token.text} language={token.lang?.trim().split(/\s+/)[0] ?? ''} />;
    case 'blockquote':
      return <blockquote key={key}>{block(token.tokens)}</blockquote>;
    case 'hr':
      return <hr key={key} className="my-4 border-border" />;
    case 'list': {
      const items = token.items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: list items are positional
        <li key={index} className={item.task ? 'task-list-item' : undefined}>
          {item.loose ? block(item.tokens) : inline(item.tokens)}
        </li>
      ));
      return token.ordered ? (
        <ol key={key} start={token.start === '' || token.start === 1 ? undefined : token.start}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
    case 'table':
      return <Table key={key} token={token} inline={inline} />;
    case 'html':
      return <p key={key}>{token.text}</p>;
    case 'text':
      return <p key={key}>{token.tokens !== undefined ? inline(token.tokens) : token.text}</p>;
    default:
      return renderInline(token, key, inline);
  }
}

function asMarked(token: Token): MarkedToken {
  return token as MarkedToken;
}

export function renderMarkdown(source: string): ReactNode[] {
  const inline: Render = (tokens) => tokens.map((token, index) => renderInline(asMarked(token), index, inline));
  const block: Render = (tokens) => tokens.map((token, index) => renderBlock(asMarked(token), index, block, inline));
  return block(lexer(source, { gfm: true, breaks: false }));
}

export function Markdown({
  value,
  streaming = false,
  className,
}: {
  value: string;
  streaming?: boolean;
  className?: string;
}) {
  const nodes = useMemo(() => renderMarkdown(value), [value]);
  return (
    <div
      className={cn('chat-markdown min-w-0 text-sm leading-relaxed wrap-break-word text-foreground', className)}
      data-streaming={streaming || undefined}
    >
      {nodes}
    </div>
  );
}
