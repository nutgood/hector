import type { Pursuit } from '@hector/protocol';
import { type ReactNode, useState } from 'react';
import { api } from '../app-context';
import { errorText } from '../chat-ui/format';
import { stopPursuit } from '../pursuits-api';
import { Button, Sheet, Text, useToast } from '../ui';

export interface StopPursuit {
  request: (pursuit: Pursuit) => void;
  stoppingId: string | null;
  error: string | null;
  sheet: ReactNode;
}

export function useStopPursuit(onStopped: (pursuit: Pursuit) => void): StopPursuit {
  const toast = useToast();
  const [confirming, setConfirming] = useState<Pursuit | null>(null);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function stop(pursuit: Pursuit): Promise<void> {
    setStoppingId(pursuit.id);
    setError(null);
    try {
      const stopped = await stopPursuit(api, pursuit.id);
      toast(`${stopped.status === 'stopped' ? 'stopped' : 'stopping'} · ${pursuit.title}`);
      onStopped(stopped);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setStoppingId(null);
      setConfirming(null);
    }
  }

  function request(pursuit: Pursuit): void {
    if (pursuit.status === 'running') {
      setConfirming(pursuit);
    } else {
      void stop(pursuit);
    }
  }

  const sheet = (
    <Sheet
      visible={confirming !== null}
      onDismiss={() => setConfirming(null)}
      title="Stop pursuit"
      footer={
        <>
          <Button
            label="Stop pursuit"
            variant="danger"
            loading={confirming !== null && stoppingId === confirming.id}
            onPress={() => {
              if (confirming !== null) {
                void stop(confirming);
              }
            }}
          />
          <Button label="Keep running" variant="ghost" onPress={() => setConfirming(null)} />
        </>
      }
    >
      <Text variant="body" tone="ink2">
        {`${confirming?.title ?? 'This pursuit'} stops within a few seconds. Hector still writes up what it found so far and posts it to your inbox.`}
      </Text>
    </Sheet>
  );

  return { request, stoppingId, error, sheet };
}
