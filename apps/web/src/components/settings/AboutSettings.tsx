import { serverOrigin } from '@hector/client/runner-format';
import { useState } from 'react';
import t3CodeLicense from '../../../../../third-party-licenses/t3code.txt?raw';
import { HectorMark } from '../HectorMark';
import { Button } from '../ui/button';
import { MonoText, SettingsPageContainer, SettingsRow, SettingsSection } from './SettingsLayout';

export function AboutSettings() {
  const [showLicense, setShowLicense] = useState(false);
  return (
    <SettingsPageContainer>
      <SettingsSection title="App">
        <SettingsRow
          title={
            <span className="flex items-center gap-2">
              <HectorMark className="size-4" />
              Hector
            </span>
          }
          description="A self-hosted assistant for you and your household."
        />
        <SettingsRow
          title="Server"
          description="The instance this app talks to. Use it when pairing a device or signing in on the phone."
          control={<MonoText className="text-muted-foreground">{serverOrigin()}</MonoText>}
        />
      </SettingsSection>
      <SettingsSection title="Legal">
        <SettingsRow
          title="Open source licenses"
          description="Includes code from T3 Code (MIT). Its copyright and license notice ship with Hector."
          control={
            <Button
              size="sm"
              variant="outline"
              aria-expanded={showLicense}
              onClick={() => setShowLicense((open) => !open)}
            >
              {showLicense ? 'Hide licenses' : 'View licenses'}
            </Button>
          }
        >
          {showLicense ? (
            <pre className="max-h-80 overflow-auto rounded-lg border border-border/70 bg-background/55 px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground/85 dark:bg-input/16">
              {t3CodeLicense}
            </pre>
          ) : null}
        </SettingsRow>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
