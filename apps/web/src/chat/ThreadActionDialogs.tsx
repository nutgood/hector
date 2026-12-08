import { deleteThread, renameThread } from '@hector/client/chat-api';
import { errorText } from '@hector/client/format';
import type { Thread } from '@hector/protocol';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { create } from 'zustand';
import { api } from '~/api';
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from '~/components/ui/alert-dialog';
import { Button } from '~/components/ui/button';
import { Dialog, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { toastManager } from '~/components/ui/toast';
import { forgetThread, useChatData } from './chat-data';

const TITLE_PREVIEW_MAX = 48;

type ThreadActionState = {
  renaming: Thread | null;
  deleting: Thread | null;
  requestRename: (thread: Thread) => void;
  requestDelete: (thread: Thread) => void;
  clear: () => void;
};

export const useThreadActions = create<ThreadActionState>((set) => ({
  renaming: null,
  deleting: null,
  requestRename: (thread) => set({ renaming: thread, deleting: null }),
  requestDelete: (thread) => set({ deleting: thread, renaming: null }),
  clear: () => set({ renaming: null, deleting: null }),
}));

function titlePreview(title: string): string {
  return title.length > TITLE_PREVIEW_MAX ? `${title.slice(0, TITLE_PREVIEW_MAX - 3)}...` : title;
}

function showError(title: string, cause: unknown): void {
  toastManager.add({ type: 'error', title, description: errorText(cause) });
}

function RenameForm({ thread, onDone }: { thread: Thread; onDone: () => void }) {
  const [title, setTitle] = useState(thread.title);
  const [saving, setSaving] = useState(false);
  const trimmed = title.trim();

  async function save(): Promise<void> {
    if (trimmed.length === 0 || trimmed === thread.title) {
      onDone();
      return;
    }
    setSaving(true);
    try {
      useChatData.getState().upsertThread(await renameThread(api, thread.id, trimmed));
      onDone();
    } catch (cause) {
      showError('Could not rename chat', cause);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>Rename chat</DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <Input
          aria-label="Chat title"
          value={title}
          maxLength={200}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || trimmed.length === 0}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ThreadActionDialogs() {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const renaming = useThreadActions((state) => state.renaming);
  const deleting = useThreadActions((state) => state.deleting);
  const clear = useThreadActions((state) => state.clear);
  const [lastDeleting, setLastDeleting] = useState<Thread | null>(null);
  if (deleting !== null && deleting !== lastDeleting) {
    setLastDeleting(deleting);
  }
  const shownDeleting = deleting ?? lastDeleting;

  async function confirmDelete(thread: Thread): Promise<void> {
    clear();
    try {
      await deleteThread(api, thread.id);
      forgetThread(thread.id);
      useChatData.getState().removeThread(thread.id);
      if (pathname === `/threads/${thread.id}`) {
        void navigate({ to: '/', replace: true });
      }
    } catch (cause) {
      showError('Could not delete chat', cause);
    }
  }

  return (
    <>
      <Dialog open={renaming !== null} onOpenChange={(open) => (open ? undefined : clear())}>
        <DialogPopup showCloseButton={false} className="max-w-md">
          {renaming === null ? null : <RenameForm key={renaming.id} thread={renaming} onDone={clear} />}
        </DialogPopup>
      </Dialog>
      <AlertDialog open={deleting !== null} onOpenChange={(open) => (open ? undefined : clear())}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Delete chat "${titlePreview(shownDeleting?.title ?? '')}"?`}</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently clears the conversation history for this chat.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                if (deleting !== null) void confirmDelete(deleting);
              }}
            >
              Delete
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
