import { errorMessage, leaveSetup, saveServer, shellState } from './ipc';

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) {
    throw new Error(`missing #${id}`);
  }
  return found;
}

const form = element('form', HTMLFormElement);
const input = element('url', HTMLInputElement);
const error = element('error', HTMLParagraphElement);
const connect = element('connect', HTMLButtonElement);
const cancel = element('cancel', HTMLButtonElement);
const status = element('status', HTMLSpanElement);
const hero = element('hero', HTMLHeadingElement);

function hostOf(value: string): string {
  try {
    return new URL(value.includes('://') ? value : `https://${value}`).host;
  } catch {
    return value;
  }
}

function showError(message: string | null): void {
  error.textContent = message ?? '';
  error.hidden = message === null;
  input.setAttribute('aria-invalid', message === null ? 'false' : 'true');
}

function setBusy(busy: boolean): void {
  connect.disabled = busy;
  input.readOnly = busy;
  connect.innerHTML = busy
    ? 'Checking<span class="ellipsis" aria-hidden="true"></span>'
    : 'Connect <span aria-hidden="true">→</span>';
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = input.value.trim();
  showError(null);
  setBusy(true);
  status.textContent = `checking ${hostOf(value)}`;
  saveServer(value).then(
    () => {
      status.textContent = `opening ${hostOf(value)}`;
    },
    (cause: unknown) => {
      setBusy(false);
      status.textContent = 'connect a server';
      showError(errorMessage(cause));
      input.focus();
    },
  );
});

input.addEventListener('input', () => showError(null));

cancel.addEventListener('click', () => {
  leaveSetup().catch((cause: unknown) => showError(errorMessage(cause)));
});

shellState().then(
  (state) => {
    if (state.server !== null) {
      input.value = state.server.replace(/\/$/, '');
      cancel.hidden = false;
      hero.textContent = 'Change your server.';
      status.textContent = `change server · now ${hostOf(state.server)}`;
    }
    if (state.allowHttpLocalhost) {
      input.placeholder = 'https://hector.example.org or http://localhost:8080';
    }
    input.focus();
    input.select();
  },
  (cause: unknown) => showError(errorMessage(cause)),
);
