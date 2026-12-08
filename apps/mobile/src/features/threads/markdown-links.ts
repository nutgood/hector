import { linkTarget } from '@hector/client/markdown';

export type LinkHandlers = { openWeb: (href: string) => void; openApp: (path: string) => void };

export function linkPress(href: string, handlers: LinkHandlers): (() => void) | null {
  const target = linkTarget(href);
  if (target === null) {
    return null;
  }
  return target.kind === 'web' ? () => handlers.openWeb(target.href) : () => handlers.openApp(target.path);
}

export function imageText(alt: string | undefined, title: string | undefined): string {
  const text = alt?.trim() || title?.trim() || '';
  return text.length > 0 ? `[${text}]` : '';
}
