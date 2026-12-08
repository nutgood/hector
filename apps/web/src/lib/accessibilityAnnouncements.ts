let latestOpen = false;
let firstWritePending = false;

function liveRegions(): { container: HTMLElement; created: boolean } {
  const existing = document.getElementById('workspace-visibility-alerts');
  if (existing !== null) {
    return { container: existing, created: false };
  }
  const container = document.createElement('div');
  container.id = 'workspace-visibility-alerts';
  container.className = 'sr-only';
  for (let index = 0; index < 2; index++) {
    const alert = document.createElement('div');
    alert.setAttribute('aria-live', 'polite');
    alert.setAttribute('aria-atomic', 'true');
    container.append(alert);
  }
  document.body.append(container);
  return { container, created: true };
}

// Two regions written alternately: screen readers skip a repeat of the text a region already holds.
export function announceSidebarVisibility(open: boolean) {
  latestOpen = open;
  if (firstWritePending) return;
  const { container, created } = liveRegions();
  const [first, second] = Array.from(container.children);
  if (first === undefined || second === undefined) return;
  const write = () => {
    firstWritePending = false;
    const next = first.textContent ? second : first;
    first.textContent = '';
    second.textContent = '';
    next.textContent = latestOpen ? 'Sidebar shown' : 'Sidebar hidden';
  };
  if (created) {
    firstWritePending = true;
    setTimeout(write, 100);
  } else write();
}
