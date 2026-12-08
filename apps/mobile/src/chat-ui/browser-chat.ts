import { createContext, useContext } from 'react';
import type { ApprovalView } from './live-tools';

export interface BrowserChat {
  host: string | null;
  openTakeover: (approval: ApprovalView) => void;
}

const noBrowser: BrowserChat = { host: null, openTakeover: () => undefined };

export const BrowserChatContext = createContext<BrowserChat>(noBrowser);

export function useBrowserChat(): BrowserChat {
  return useContext(BrowserChatContext);
}
