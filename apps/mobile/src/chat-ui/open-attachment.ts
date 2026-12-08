import { attachmentDataUrl, downloadAttachment } from '@hector/client/chat-api';
import { errorText } from '@hector/client/format';
import type { AttachmentInfo } from '@hector/protocol';
import { useCallback, useState } from 'react';
import { Platform, Share } from 'react-native';
import { api } from '../app-context';
import { saveBlob } from '../save-blob';

export async function openAttachment(attachment: AttachmentInfo): Promise<void> {
  const bytes = await downloadAttachment(api, attachment.id);
  if (Platform.OS === 'web') {
    saveBlob(new Blob([bytes], { type: attachment.mediaType }), attachment.name);
    return;
  }
  // iOS shares a base64 data URL as the file itself; without a file-system module there is no temp file to hand over.
  await Share.share({ url: attachmentDataUrl(attachment.mediaType, bytes), title: attachment.name });
}

export interface AttachmentOpener {
  open(attachment: AttachmentInfo): void;
  openingId: string | null;
  error: string | null;
}

export function useOpenAttachment(): AttachmentOpener {
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = useCallback((attachment: AttachmentInfo) => {
    setOpeningId(attachment.id);
    setError(null);
    openAttachment(attachment)
      .catch((cause: unknown) => setError(errorText(cause)))
      .finally(() => setOpeningId(null));
  }, []);
  return { open, openingId, error };
}
