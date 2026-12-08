import type { Api } from '@hector/client/api';
import { EXPORT_FILENAME, exportMemory } from '@hector/client/memory-api';

export async function downloadMemoryExport(client: Api): Promise<void> {
  saveBlob(await exportMemory(client), EXPORT_FILENAME);
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
