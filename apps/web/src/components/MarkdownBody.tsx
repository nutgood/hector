import { type Block, type Inline, isAppHref, parseMarkdown } from '@hector/client/markdown';
import { Link } from '@tanstack/react-router';
import { Fragment, type ReactNode, useMemo } from 'react';
import { cn } from '~/lib/utils';

const LINK_CLASS =
  'font-medium text-foreground underline decoration-border underline-offset-3 hover:decoration-foreground';

function renderInline(nodes: Inline[], insideLink: boolean): ReactNode[] {
  return nodes.map((node, index) => renderInlineNode(node, `${node.type}-${index}`, insideLink));
}

function renderInlineNode(node: Inline, key: string, insideLink: boolean): ReactNode {
  switch (node.type) {
    case 'text':
      return node.text;
    case 'break':
      return <br key={key} />;
    case 'code':
      return (
        <code key={key} className="rounded-sm bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {node.text}
        </code>
      );
    case 'strong':
      return (
        <strong key={key} className="font-semibold text-foreground">
          {renderInline(node.children, insideLink)}
        </strong>
      );
    case 'em':
      return <em key={key}>{renderInline(node.children, insideLink)}</em>;
    case 'link':
      if (insideLink) {
        return <Fragment key={key}>{renderInline(node.children, true)}</Fragment>;
      }
      return isAppHref(node.href) ? (
        <Link key={key} to={node.href} className={LINK_CLASS}>
          {renderInline(node.children, true)}
        </Link>
      ) : (
        <a key={key} href={node.href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
          {renderInline(node.children, true)}
        </a>
      );
  }
}

const HEADING_TAGS = ['h2', 'h3', 'h4'] as const;

const HEADING_CLASS: Record<number, string> = {
  1: 'text-lg font-semibold',
  2: 'text-base font-semibold',
  3: 'text-sm font-semibold',
};

function renderBlock(block: Block, key: string, tight: boolean): ReactNode {
  switch (block.type) {
    case 'heading': {
      const Tag = HEADING_TAGS[Math.min(block.level, 3) - 1] ?? 'h4';
      return (
        <Tag
          key={key}
          className={cn('mt-5 text-foreground first:mt-0', HEADING_CLASS[block.level] ?? 'text-sm font-semibold')}
        >
          {renderInline(block.children, false)}
        </Tag>
      );
    }
    case 'paragraph':
      return tight ? (
        <span key={key}>{renderInline(block.children, false)}</span>
      ) : (
        <p key={key}>{renderInline(block.children, false)}</p>
      );
    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      return (
        <ListTag
          key={key}
          {...(block.ordered && block.start !== 1 ? { start: block.start } : {})}
          className={cn('space-y-1 ps-5 marker:text-muted-foreground', block.ordered ? 'list-decimal' : 'list-disc')}
        >
          {block.items.map((item, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: parsed markdown items have no identity of their own
            <li key={`${key}-${index}`} className="ps-1">
              {renderBlocks(item, item.length === 1)}
            </li>
          ))}
        </ListTag>
      );
    }
    case 'code':
      return (
        <pre
          key={key}
          className="overflow-x-auto rounded-lg border border-border/60 bg-muted/50 p-3 font-mono text-xs leading-relaxed"
        >
          <code>{block.text}</code>
        </pre>
      );
    case 'quote':
      return (
        <blockquote key={key} className="space-y-2 border-s-2 border-border ps-3 text-muted-foreground">
          {renderBlocks(block.children, false)}
        </blockquote>
      );
    case 'rule':
      return <hr key={key} className="border-border/60" />;
  }
}

function renderBlocks(blocks: Block[], tight: boolean): ReactNode {
  return blocks.map((block, index) =>
    renderBlock(block, `${block.type}-${index}`, tight && block.type === 'paragraph'),
  );
}

export function MarkdownBody({ source, className }: { source: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return (
    <div className={cn('space-y-3 text-sm leading-relaxed text-foreground/90 wrap-anywhere', className)}>
      {renderBlocks(blocks, false)}
    </div>
  );
}
