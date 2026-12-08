type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export interface ShellState {
  server: string | null;
  shortcut: string;
  autostart: boolean;
  allowHttpLocalhost: boolean;
}

function invoker(): Invoke {
  const tauri: unknown = (globalThis as { __TAURI__?: unknown }).__TAURI__;
  const core: unknown = typeof tauri === 'object' && tauri !== null ? (tauri as { core?: unknown }).core : null;
  const invoke: unknown = typeof core === 'object' && core !== null ? (core as { invoke?: unknown }).invoke : null;
  if (typeof invoke !== 'function') {
    throw new Error('Open this page inside Hector for Mac · not_desktop');
  }
  return invoke as Invoke;
}

export function errorMessage(cause: unknown): string {
  if (typeof cause === 'string') {
    return cause;
  }
  return cause instanceof Error ? cause.message : 'Something went wrong · unknown';
}

export async function shellState(): Promise<ShellState> {
  const raw: unknown = await invoker()('shell_state');
  if (!Array.isArray(raw) || raw.length !== 4) {
    throw new Error('The app answered oddly · bad_state');
  }
  const [server, shortcut, autostart, allowHttpLocalhost] = raw as unknown[];
  return {
    server: typeof server === 'string' ? server : null,
    shortcut: typeof shortcut === 'string' ? shortcut : 'Alt+Space',
    autostart: autostart === true,
    allowHttpLocalhost: allowHttpLocalhost === true,
  };
}

export async function saveServer(url: string): Promise<void> {
  await invoker()('save_server', { url });
}

export async function leaveSetup(): Promise<void> {
  await invoker()('leave_setup');
}

export async function changeServer(): Promise<void> {
  await invoker()('change_server');
}

export async function saveShortcut(shortcut: string): Promise<string> {
  const saved: unknown = await invoker()('save_shortcut', { shortcut });
  return typeof saved === 'string' ? saved : shortcut;
}

export async function setAutostart(enabled: boolean): Promise<boolean> {
  return (await invoker()('set_autostart', { enabled })) === true;
}
