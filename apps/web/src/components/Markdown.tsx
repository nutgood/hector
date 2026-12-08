import { type Block, type Inline, parseMarkdown } from '@hector/client/memory-markdown';
import { type ReactNode, useMemo } from 'react';
import { cn } from '~/lib/utils';

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${node.kind}-${index}`;
    switch (node.kind) {
      case 'text':
        return node.text;
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-foreground">
            {renderInline(node.children)}
          </strong>
        );
      case 'em':
        return <em key={key}>{renderInline(node.children)}</em>;
      case 'code':
        return (
          <code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-foreground">
            {node.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target={node.href.startsWith('/') || node.href.startsWith('#') ? undefined : '_blank'}
            rel="noreferrer noopener"
            className="text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
          >
            {renderInline(node.children)}
          </a>
        );
    }
    return null;
  });
}

const HEADING_CLASS = {
  1: 'mt-6 mb-3 text-xl font-semibold first:mt-0',
  2: 'mt-6 mb-2 text-base font-semibold first:mt-0',
  3: 'mt-5 mb-1.5 text-sm font-semibold first:mt-0',
  4: 'mt-4 mb-1 text-sm font-medium text-muted-foreground first:mt-0',
} as const;

function renderBlock(block: Block, index: number): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4';
      return (
        <Tag key={index} className={cn('text-foreground', HEADING_CLASS[block.level])}>
          {renderInline(block.content)}
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p key={index} className="my-3 first:mt-0">
          {renderInline(block.content)}
        </p>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag
          key={index}
          start={block.ordered ? block.start : undefined}
          className={cn(
            'my-3 space-y-1 ps-5 first:mt-0',
            block.ordered ? 'list-decimal' : 'list-disc',
            'marker:text-muted-foreground/70',
          )}
        >
          {block.items.map((item, itemIndex) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: parsed list items have no identity beyond their position.
              key={itemIndex}
              style={item.depth > 0 ? { marginInlineStart: `${item.depth * 1.25}rem` } : undefined}
              className={cn('ps-1', item.checked !== null && 'list-none -ms-5')}
            >
              {item.checked === null ? null : (
                <input
                  type="checkbox"
                  checked={item.checked}
                  readOnly
                  disabled
                  className="me-2 translate-y-px accent-primary"
                />
              )}
              {renderInline(item.content)}
            </li>
          ))}
        </Tag>
      );
    }
    case 'code':
      return (
        <pre
          key={index}
          className="my-3 overflow-x-auto rounded-lg border border-border/60 bg-muted/40 px-3 py-2.5 font-mono text-xs leading-relaxed text-foreground first:mt-0"
        >
          <code>{block.text}</code>
        </pre>
      );
    case 'quote':
      return (
        <blockquote key={index} className="my-3 border-s-2 border-border ps-3 text-muted-foreground first:mt-0">
          {renderInline(block.content)}
        </blockquote>
      );
    case 'rule':
      return <hr key={index} className="my-5 border-border/70" />;
  }
  return null;
}

export function Markdown({ source, className }: { source: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return <div className={cn('text-sm leading-relaxed text-foreground/90', className)}>{blocks.map(renderBlock)}</div>;
}
