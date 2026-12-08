import { downloadAttachment } from '@hector/client/chat-api';
import type { AttachmentInfo } from '@hector/protocol';
import { api } from './api';
import { saveBlob } from './lib/save-blob';

export async function saveAttachment(attachment: AttachmentInfo): Promise<void> {
  const bytes = await downloadAttachment(api, attachment.id);
  saveBlob(new Blob([bytes], { type: attachment.mediaType }), attachment.name);
}
