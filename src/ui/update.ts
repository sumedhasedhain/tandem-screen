import { button, h } from './dom.ts';

/** Says when a newer version has been fetched. It never replaces a page that is in use by itself. */
export function offerUpdates(registration: ServiceWorkerRegistration) {
  const offer = () => {
    // Without a controller this is the first visit, and there is nothing older to replace.
    if (!registration.waiting || !navigator.serviceWorker.controller) return;
    if (document.querySelector('.update')) return;
    const use = () => {
      // Another tab may have started it already.
      if (!registration.waiting) return location.reload();
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
      registration.waiting.postMessage('use-now');
    };
    // Outside #app, whose content is replaced on every step.
    document.body.prepend(
      h(
        'div',
        { class: 'update', role: 'region', 'aria-label': 'Update' },
        h('p', { role: 'status' }, 'A new version of tandem-screen is ready.'),
        button('Reload and use it', use),
      ),
    );
  };
  offer();
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => worker.state === 'installed' && offer());
  });
  // The app changes only the part of the address after "#", so the browser never looks by itself.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) registration.update().catch(() => undefined); // Offline: try next time.
  });
}
