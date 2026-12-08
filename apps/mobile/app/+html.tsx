import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';
import { palettes } from '../src/ui';

const { dark, light } = palettes;

const css = `
html, body { background-color: ${dark.bg}; color-scheme: dark; }
@media (prefers-color-scheme: light) {
  html, body { background-color: ${light.bg}; color-scheme: light; }
}
body { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; text-rendering: optimizeLegibility; }
::selection { background-color: ${dark.accent}; color: ${dark.onInk}; }
@media (prefers-color-scheme: light) { ::selection { background-color: ${light.accent}; color: ${light.onInk}; } }
[role="button"]:focus-visible, [role="link"]:focus-visible, [role="switch"]:focus-visible,
[role="checkbox"]:focus-visible, [role="tab"]:focus-visible, [role="menuitem"]:focus-visible, a:focus-visible {
  outline: 1px solid ${dark.accent}; outline-offset: 2px;
}
@media (prefers-color-scheme: light) {
  [role="button"]:focus-visible, [role="link"]:focus-visible, [role="switch"]:focus-visible,
  [role="checkbox"]:focus-visible, [role="tab"]:focus-visible, [role="menuitem"]:focus-visible, a:focus-visible {
    outline-color: ${light.accent};
  }
}
textarea, input { caret-color: currentColor; }
`;

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="color-scheme" content="dark light" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content={dark.bg} />
        <meta name="theme-color" media="(prefers-color-scheme: light)" content={light.bg} />
        <ScrollViewStyleReset />
        <style>{css}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
