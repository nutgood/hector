export const REVOKE_DELAY_MS = 30_000;

export type SaveBlobEnv = {
  document: Pick<Document, 'createElement' | 'body'>;
  url: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
  schedule: (run: () => void, delayMs: number) => void;
};

const browserEnv = (): SaveBlobEnv => ({
  document,
  url: URL,
  schedule: (run, delayMs) => {
    setTimeout(run, delayMs);
  },
});

export function saveBlob(blob: Blob, filename: string, env: SaveBlobEnv = browserEnv()): void {
  const url = env.url.createObjectURL(blob);
  const link = env.document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  env.document.body.append(link);
  link.click();
  link.remove();
  // Revoking synchronously can cancel the download in Safari before it starts reading the blob.
  env.schedule(() => env.url.revokeObjectURL(url), REVOKE_DELAY_MS);
}
