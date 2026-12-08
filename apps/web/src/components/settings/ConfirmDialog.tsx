import { type ReactNode, useState } from 'react';
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';

export type ConfirmRequest = {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  body?: ReactNode;
  run: () => Promise<unknown>;
};

export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest | null; onClose: () => void }) {
  return (
    <AlertDialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {request ? <ConfirmDialogPopup key={request.title} request={request} onClose={onClose} /> : null}
    </AlertDialog>
  );
}

function ConfirmDialogPopup({ request, onClose }: { request: ConfirmRequest; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    const result = await request.run();
    setBusy(false);
    if (result !== false) onClose();
  };
  return (
    <AlertDialogPopup>
      <AlertDialogHeader>
        <AlertDialogTitle>{request.title}</AlertDialogTitle>
        <AlertDialogDescription>{request.description}</AlertDialogDescription>
        {request.body}
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogClose disabled={busy} render={<Button variant="outline" disabled={busy} />}>
          Cancel
        </AlertDialogClose>
        <Button
          variant={request.destructive === false ? 'default' : 'destructive'}
          disabled={busy}
          onClick={() => void confirm()}
        >
          {busy ? <Spinner size="sm" /> : null}
          {request.confirmLabel}
        </Button>
      </AlertDialogFooter>
    </AlertDialogPopup>
  );
}
