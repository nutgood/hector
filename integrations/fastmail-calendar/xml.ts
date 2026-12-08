const PREFIX = '(?:[A-Za-z_][\\w.-]*:)?';

function elementPattern(local: string): RegExp {
  return new RegExp(`<${PREFIX}${local}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${PREFIX}${local}\\s*>)`, 'g');
}

export function elements(xml: string, local: string): string[] {
  return [...xml.matchAll(elementPattern(local))].map((match) => match[1] ?? '');
}

export function firstElement(xml: string, local: string): string | undefined {
  return elements(xml, local)[0];
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function xmlText(inner: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(inner);
  if (cdata !== null) return cdata[1] ?? '';
  return inner.trim().replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    return ENTITIES[entity] ?? whole;
  });
}

export interface DavResponse {
  href: string;
  prop: string;
}

function isOkStatus(propstat: string): boolean {
  const status = firstElement(propstat, 'status');
  return status === undefined || /\s2\d\d\s/.test(` ${xmlText(status)} `);
}

export function multistatus(xml: string): DavResponse[] {
  return elements(xml, 'response').flatMap((response) => {
    const head = response.split(new RegExp(`<${PREFIX}propstat[\\s>]`))[0] ?? '';
    const href = firstElement(head, 'href');
    if (href === undefined) return [];
    const prop = elements(response, 'propstat')
      .filter(isOkStatus)
      .map((propstat) => firstElement(propstat, 'prop') ?? '')
      .join('');
    return [{ href: xmlText(href), prop }];
  });
}

export function hrefIn(prop: string, local: string): string | undefined {
  const container = firstElement(prop, local);
  const href = container === undefined ? undefined : firstElement(container, 'href');
  return href === undefined ? undefined : xmlText(href);
}

export function hasElement(xml: string, local: string): boolean {
  return elementPattern(local).test(xml);
}
