import { createFileRoute, Link } from '@tanstack/react-router';
import { Button } from '~/components/ui/button';
import { StandalonePage, StandalonePageHeader } from '~/components/ui/standalone-page';
import t3CodeLicense from '../../../../third-party-licenses/t3code.txt?raw';

export const Route = createFileRoute('/licenses')({
  component: LicensesPage,
});

function LicensesPage() {
  return (
    <StandalonePage>
      <StandalonePageHeader
        context="Licenses"
        title="Open source licenses"
        description="Hector's web app includes code from T3 Code (MIT)."
      />
      <pre className="mt-6 max-h-[50vh] overflow-auto rounded-lg border border-border/70 bg-background/55 px-3 py-2.5 text-xs leading-relaxed whitespace-pre-wrap text-foreground/85">
        {t3CodeLicense}
      </pre>
      <div className="mt-5">
        <Button size="sm" variant="outline" render={<Link to="/" />}>
          Back to Hector
        </Button>
      </div>
    </StandalonePage>
  );
}
