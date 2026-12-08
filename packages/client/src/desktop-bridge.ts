export type DesktopNotifyKind = 'needs-you' | 'new';

type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

function tauriInvoke(): Invoke | null {
  const tauri: unknown = (globalThis as { __TAURI__?: unknown }).__TAURI__;
  if (typeof tauri !== 'object' || tauri === null) {
    return null;
  }
  const core: unknown = (tauri as { core?: unknown }).core;
  if (typeof core !== 'object' || core === null) {
    return null;
  }
  const invoke: unknown = (core as { invoke?: unknown }).invoke;
  return typeof invoke === 'function' ? (invoke as Invoke) : null;
}

async function call(command: string, args?: Record<string, unknown>): Promise<void> {
  const invoke = tauriInvoke();
  if (invoke !== null) {
    await invoke(command, args);
  }
}

export function isDesktop(): boolean {
  return tauriInvoke() !== null;
}

export function openExternal(url: string): Promise<void> {
  return call('open_external', { url });
}

export function setBadge(count: number): Promise<void> {
  return call('set_badge', { count });
}

export function notify(kind: DesktopNotifyKind, itemId: string): Promise<void> {
  return call('notify', { kind, itemId });
}

export function showWindow(): Promise<void> {
  return call('show_window');
}
