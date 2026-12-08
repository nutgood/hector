import { expect, test } from 'bun:test';
import { imageText, linkPress } from './markdown-links';

function recorder() {
  const opened: string[] = [];
  return {
    opened,
    handlers: {
      openWeb: (href: string) => opened.push(`web:${href}`),
      openApp: (path: string) => opened.push(`app:${path}`),
    },
  };
}

const linkCases: Record<string, [string, string | null]> = {
  'an https link opens in the browser': ['https://example.com/a', 'web:https://example.com/a'],
  'a mailto link opens the mail app': ['mailto:me@example.com', 'web:mailto:me@example.com'],
  'an app path navigates in the app': [
    '/inbox/2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11',
    'app:/inbox/2b1a1f2c-0d7e-4c43-a3e9-52f71d0f4f11',
  ],
  'a javascript link is plain text': ['javascript:alert(1)', null],
  'a custom scheme is plain text': ['tel:+15555550100', null],
  'an app deep link scheme is plain text': ['hector://auth?code=x', null],
  'a protocol-relative link is plain text': ['//evil.example', null],
  'a tab trick is plain text': ['/\t/evil.example', null],
};

for (const [name, [href, expected]] of Object.entries(linkCases)) {
  test(`linkPress: ${name}`, () => {
    const { opened, handlers } = recorder();
    const press = linkPress(href, handlers);
    if (expected === null) {
      expect(press).toBeNull();
      return;
    }
    expect(press).not.toBeNull();
    press?.();
    expect(opened).toEqual([expected]);
  });
}

const imageCases: Record<string, [string | undefined, string | undefined, string]> = {
  'alt text is shown in place of the image': ['diagram', undefined, '[diagram]'],
  'the title stands in for a missing alt': ['', 'chart', '[chart]'],
  'nothing is shown without alt or title': [undefined, undefined, ''],
};

for (const [name, [alt, title, expected]] of Object.entries(imageCases)) {
  test(`imageText: ${name}`, () => {
    expect(imageText(alt, title)).toBe(expected);
  });
}
