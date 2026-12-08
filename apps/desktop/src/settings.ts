import { changeServer, errorMessage, saveShortcut, setAutostart, shellState } from './ipc';
import { acceleratorFromKey, shortcutKeys } from './shortcut';

const DEFAULT_SHORTCUT = 'Alt+Space';
const TOAST_MS = 2400;

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) {
    throw new Error(`missing #${id}`);
  }
  return found;
}

const server = element('server', HTMLSpanElement);
const changeServerButton = element('change-server', HTMLButtonElement);
const keys = element('keys', HTMLDivElement);
const record = element('record', HTMLButtonElement);
const reset = element('reset', HTMLButtonElement);
const shortcutError = element('shortcut-error', HTMLParagraphElement);
const autostart = element('autostart', HTMLButtonElement);
const autostartError = element('autostart-error', HTMLParagraphElement);
const toast = element('toast', HTMLDivElement);
const footerStatus = element('footer-status', HTMLSpanElement);

let current = DEFAULT_SHORTCUT;
let recording = false;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

function showToast(text: string): void {
  toast.textContent = text;
  toast.hidden = false;
  footerStatus.style.visibility = 'hidden';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
    footerStatus.style.visibility = 'visible';
  }, TOAST_MS);
}

function showError(target: HTMLParagraphElement, message: string | null): void {
  target.textContent = message ?? '';
  target.hidden = message === null;
}

function renderKeys(): void {
  keys.classList.toggle('recording', recording);
  if (recording) {
    const prompt = document.createElement('span');
    prompt.className = 'prompt';
    prompt.textContent = 'Press the new shortcut · esc cancels';
    keys.replaceChildren(prompt);
    return;
  }
  keys.replaceChildren(
    ...shortcutKeys(current).map((key) => {
      const kbd = document.createElement('kbd');
      kbd.textContent = key;
      return kbd;
    }),
  );
  keys.setAttribute('aria-label', `Shortcut ${shortcutKeys(current).join(' ')}`);
}

function setRecording(next: boolean): void {
  recording = next;
  record.textContent = next ? 'Cancel' : 'Record';
  renderKeys();
}

function apply(accelerator: string): void {
  showError(shortcutError, null);
  saveShortcut(accelerator).then(
    (saved) => {
      current = saved;
      setRecording(false);
      showToast(`saved · ${shortcutKeys(saved).join(' ')}`);
    },
    (cause: unknown) => {
      setRecording(false);
      showError(shortcutError, errorMessage(cause));
    },
  );
}

function renderAutostart(enabled: boolean): void {
  autostart.setAttribute('aria-checked', enabled ? 'true' : 'false');
}

record.addEventListener('click', () => {
  showError(shortcutError, null);
  setRecording(!recording);
});

reset.addEventListener('click', () => apply(DEFAULT_SHORTCUT));

window.addEventListener('keydown', (event) => {
  if (!recording) {
    return;
  }
  event.preventDefault();
  if (event.code === 'Escape') {
    setRecording(false);
    return;
  }
  const accelerator = acceleratorFromKey(event);
  if (accelerator !== null) {
    apply(accelerator);
  }
});

autostart.addEventListener('click', () => {
  const wanted = autostart.getAttribute('aria-checked') !== 'true';
  autostart.disabled = true;
  showError(autostartError, null);
  setAutostart(wanted).then(
    (enabled) => {
      autostart.disabled = false;
      renderAutostart(enabled);
      showToast(enabled ? 'saved · starts at login' : 'saved · no login item');
    },
    (cause: unknown) => {
      autostart.disabled = false;
      showError(autostartError, errorMessage(cause));
    },
  );
});

changeServerButton.addEventListener('click', () => {
  changeServer().catch((cause: unknown) => showError(shortcutError, errorMessage(cause)));
});

renderKeys();
shellState().then(
  (state) => {
    server.textContent = state.server === null ? 'Not connected' : state.server.replace(/\/$/, '');
    current = state.shortcut;
    renderKeys();
    renderAutostart(state.autostart);
  },
  (cause: unknown) => showError(shortcutError, errorMessage(cause)),
);
