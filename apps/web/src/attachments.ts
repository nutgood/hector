import { downloadAttachment } from '@hector/client/chat-api';
import type { AttachmentInfo } from '@hector/protocol';
import { api } from './api';

export async function saveAttachment(attachment: AttachmentInfo): Promise<void> {
  const bytes = await downloadAttachment(api, attachment.id);
  const url = URL.createObjectURL(new Blob([bytes], { type: attachment.mediaType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = attachment.name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  // Revoking synchronously can cancel the download in Safari before it starts reading the blob.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
