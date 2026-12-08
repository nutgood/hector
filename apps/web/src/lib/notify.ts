import { ApiError } from '@hector/client/api';
import { toastManager } from '~/components/ui/toast';
import { stackedThreadToast } from '~/components/ui/toastHelpers';

export function errorMessage(cause: unknown): string {
  if (typeof cause === 'string') return cause;
  if (cause instanceof ApiError) {
    return cause.message.length > 0 ? `${cause.message[0]?.toUpperCase() ?? ''}${cause.message.slice(1)}` : cause.code;
  }
  return 'Something went wrong.';
}

export function notifySuccess(title: string, description?: string): void {
  toastManager.add(
    stackedThreadToast({ type: 'success', title, ...(description === undefined ? {} : { description }) }),
  );
}

export function notifyError(title: string, cause: unknown): void {
  toastManager.add(stackedThreadToast({ type: 'error', title, description: errorMessage(cause) }));
}

export async function attempt<T>(failure: string, work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (cause) {
    notifyError(failure, cause);
    return undefined;
  }
}
