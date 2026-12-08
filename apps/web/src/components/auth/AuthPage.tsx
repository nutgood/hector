import type { ReactNode } from 'react';
import { Alert, AlertDescription } from '~/components/ui/alert';
import { StandalonePage, StandalonePageHeader } from '~/components/ui/standalone-page';

export function serverHost(): string {
  return typeof location === 'undefined' ? '' : location.host;
}

export function AuthPage({
  title,
  description,
  context,
  error,
  children,
}: {
  title: ReactNode;
  description: ReactNode;
  context?: ReactNode;
  error?: string | null;
  children?: ReactNode;
}) {
  return (
    <StandalonePage>
      <StandalonePageHeader context={context ?? serverHost()} title={title} description={description} />
      {children}
      {error ? (
        <Alert variant="error" className="mt-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </StandalonePage>
  );
}

export function AuthActions({ children }: { children: ReactNode }) {
  return <div className="mt-6 flex flex-wrap gap-2">{children}</div>;
}
