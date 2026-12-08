const ITEM_ID = /^[0-9a-f-]{36}$/i;

function readPayload(event) {
  if (!event.data) {
    return {};
  }
  try {
    const parsed = event.data.json();
    return parsed !== null && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function itemPath(data) {
  const itemId = data && typeof data.itemId === 'string' ? data.itemId : '';
  return ITEM_ID.test(itemId) ? `/inbox/${itemId}` : '/inbox';
}

function notificationFor(payload) {
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {};
  return {
    title: typeof payload.title === 'string' ? payload.title : 'Hector',
    options: {
      body: typeof payload.body === 'string' ? payload.body : 'New in your inbox',
      tag: typeof data.itemId === 'string' ? data.itemId : undefined,
      data: { path: itemPath(data) },
    },
  };
}

async function openPath(path) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const sameOrigin = windows.find((client) => new URL(client.url).origin === self.location.origin);
  if (sameOrigin) {
    await sameOrigin.focus();
    sameOrigin.postMessage({ type: 'hector.open', path });
    return;
  }
  await self.clients.openWindow(path);
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  const { title, options } = notificationFor(readPayload(event));
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = event.notification.data && event.notification.data.path ? event.notification.data.path : '/inbox';
  event.waitUntil(openPath(path));
});
