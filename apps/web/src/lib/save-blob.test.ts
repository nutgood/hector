import { expect, test } from 'bun:test';
import { REVOKE_DELAY_MS, type SaveBlobEnv, saveBlob } from './save-blob';

test('saveBlob clicks an attached link and revokes the url only after a delay', () => {
  const events: string[] = [];
  const link = {
    href: '',
    download: '',
    rel: '',
    click: () => events.push(`click:${link.isConnected}`),
    remove: () => {
      link.isConnected = false;
      events.push('remove');
    },
    isConnected: false,
  };
  let scheduled: { run: () => void; delayMs: number } | null = null;
  const env = {
    document: {
      createElement: () => link,
      body: {
        append: () => {
          link.isConnected = true;
          events.push('append');
        },
      },
    },
    url: {
      createObjectURL: () => 'blob:test/1',
      revokeObjectURL: (url: string) => events.push(`revoke:${url}`),
    },
    schedule: (run: () => void, delayMs: number) => {
      scheduled = { run, delayMs };
    },
  } as unknown as SaveBlobEnv;

  saveBlob(new Blob(['codes']), 'hector-recovery-codes.txt', env);

  expect(link.href).toBe('blob:test/1');
  expect(link.download).toBe('hector-recovery-codes.txt');
  expect(events).toEqual(['append', 'click:true', 'remove']);
  expect(scheduled).not.toBeNull();
  const pending = scheduled as unknown as { run: () => void; delayMs: number };
  expect(pending.delayMs).toBe(REVOKE_DELAY_MS);
  pending.run();
  expect(events.at(-1)).toBe('revoke:blob:test/1');
});
