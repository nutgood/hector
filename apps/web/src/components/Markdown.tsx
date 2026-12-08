import { type Block, type Inline, linkTarget, parseMarkdown, tableMarkdown } from '@hector/client/markdown';
import { useNavigate } from '@tanstack/react-router';
import { CheckIcon, CopyIcon, WrapTextIcon } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { useCopyToClipboard } from '~/hooks/useCopyToClipboard';
import { cn } from '~/lib/utils';
import { Button } from './ui/button';
import { SharedTooltipTrigger } from './ui/shared-tooltip';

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

function MarkdownLink({ href, children }: { href: string; children: ReactNode }) {
  const navigate = useNavigate();
  const target = linkTarget(href);
  if (target === null) {
    return <span>{children}</span>;
  }
  if (target.kind === 'app') {
    return (
      <a
        href={target.path}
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
    <a href={target.href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function renderInline(nodes: readonly Inline[]): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${node.type}-${index}`;
    switch (node.type) {
      case 'text':
        return node.text;
      case 'break':
        return <br key={key} />;
      case 'code':
        return <code key={key}>{node.text}</code>;
      case 'strong':
        return <strong key={key}>{renderInline(node.children)}</strong>;
      case 'em':
        return <em key={key}>{renderInline(node.children)}</em>;
      case 'del':
        return <del key={key}>{renderInline(node.children)}</del>;
      case 'link':
        return (
          <MarkdownLink key={key} href={node.href}>
            {renderInline(node.children)}
          </MarkdownLink>
        );
    }
    return null;
  });
}

function TableCopyButton({ block }: { block: Extract<Block, { type: 'table' }> }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const label = isCopied ? 'Copied' : 'Copy table';
  return (
    <div className="mt-0.5 -me-1 flex select-none items-center justify-end">
      <SharedTooltipTrigger
        label={label}
        render={
          <Button
            type="button"
            size="icon-xs"
            variant="ghost-muted"
            aria-label={label}
            onClick={() => copyToClipboard(tableMarkdown(block))}
          />
        }
      >
        {isCopied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
      </SharedTooltipTrigger>
    </div>
  );
}

function Table({ block }: { block: Extract<Block, { type: 'table' }> }) {
  const align = (index: number) => block.align[index] ?? undefined;
  return (
    <div className="chat-markdown-table-container">
      <div className="overflow-x-auto">
        <table>
          <thead>
            <tr>
              {block.header.map((cell, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: table columns are positional
                <th key={index} style={{ textAlign: align(index) }}>
                  {renderInline(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: table rows are positional
              <tr key={rowIndex}>
                {row.map((cell, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: table columns are positional
                  <td key={index} style={{ textAlign: align(index) }}>
                    {renderInline(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TableCopyButton block={block} />
    </div>
  );
}

function renderListItem(children: readonly Block[], loose: boolean): ReactNode {
  if (loose) {
    return renderBlocks(children);
  }
  return children.map((child, index) =>
    child.type === 'paragraph' ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: parsed blocks are positional
      <span key={index}>{renderInline(child.children)}</span>
    ) : (
      renderBlock(child, index)
    ),
  );
}

function renderBlock(block: Block, key: number): ReactNode {
  switch (block.type) {
    case 'paragraph':
      return <p key={key}>{renderInline(block.children)}</p>;
    case 'heading': {
      const Tag = `h${block.level}` as const;
      return <Tag key={key}>{renderInline(block.children)}</Tag>;
    }
    case 'code':
      return <CodeBlock key={key} code={block.text} language={block.lang} />;
    case 'quote':
      return <blockquote key={key}>{renderBlocks(block.children)}</blockquote>;
    case 'rule':
      return <hr key={key} className="my-4 border-border" />;
    case 'table':
      return <Table key={key} block={block} />;
    case 'list': {
      const items = block.items.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: list items are positional
        <li key={index} className={item.checked === null ? undefined : 'task-list-item'}>
          {item.checked === null ? null : <input type="checkbox" checked={item.checked} readOnly disabled />}
          {renderListItem(item.children, block.loose)}
        </li>
      ));
      return block.ordered ? (
        <ol key={key} start={block.start === 1 ? undefined : block.start}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
  }
  return null;
}

function renderBlocks(blocks: readonly Block[]): ReactNode[] {
  return blocks.map(renderBlock);
}

export function Markdown({
  source,
  streaming = false,
  className,
}: {
  source: string;
  streaming?: boolean;
  className?: string;
}) {
  const nodes = useMemo(() => renderBlocks(parseMarkdown(source)), [source]);
  return (
    <div
      className={cn('chat-markdown min-w-0 text-sm leading-relaxed wrap-break-word text-foreground', className)}
      data-streaming={streaming || undefined}
    >
      {nodes}
    </div>
  );
}
