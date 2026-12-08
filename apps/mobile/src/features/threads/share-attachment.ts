import { attachmentDataUrl, downloadAttachment } from '@hector/client/chat-api';
import type { AttachmentInfo } from '@hector/protocol';
import { Share } from 'react-native';
import { api } from '../../app-context';

export async function shareAttachment(attachment: AttachmentInfo): Promise<void> {
  const bytes = await downloadAttachment(api, attachment.id);
  await Share.share({ url: attachmentDataUrl(attachment.mediaType, bytes), title: attachment.name });
}
