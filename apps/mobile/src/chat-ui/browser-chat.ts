import type { ApprovalView } from '@hector/client/live-tools';
import { createContext, useContext } from 'react';

export interface BrowserChat {
  host: string | null;
  openTakeover: (approval: ApprovalView) => void;
}

const noBrowser: BrowserChat = { host: null, openTakeover: () => undefined };

export const BrowserChatContext = createContext<BrowserChat>(noBrowser);

export function useBrowserChat(): BrowserChat {
  return useContext(BrowserChatContext);
}
