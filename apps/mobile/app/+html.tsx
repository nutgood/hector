import type { PropsWithChildren } from 'react';
import { palettes } from '../src/ui';

export default function Root({ children }: PropsWithChildren) {
  const bg = palettes.dark.bg;
  return (
    <html lang="en" style={{ backgroundColor: bg }}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content={bg} />
      </head>
      <body style={{ backgroundColor: bg, margin: 0 }}>{children}</body>
    </html>
  );
}
