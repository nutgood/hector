import { usePursuitStop } from '~/pursuit-stop';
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

export function StopPursuitDialog() {
  const confirming = usePursuitStop((state) => state.confirming);
  const stoppingId = usePursuitStop((state) => state.stoppingId);
  const { cancel, stop } = usePursuitStop.getState();
  const stopping = confirming !== null && stoppingId === confirming.id;

  return (
    <AlertDialog
      open={confirming !== null}
      onOpenChange={(open) => {
        if (!open && !stopping) cancel();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>Stop “{confirming?.title ?? 'this pursuit'}”?</AlertDialogTitle>
          <AlertDialogDescription>
            It stops within a few seconds and posts what it has so far to your inbox.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={stopping} />}>Keep running</AlertDialogClose>
          <Button
            variant="destructive"
            disabled={stopping}
            onClick={() => {
              if (confirming !== null) void stop(confirming);
            }}
          >
            {stopping ? <Spinner /> : null}
            Stop pursuit
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
