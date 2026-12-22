import { start } from './ui/app.ts';

start();
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('./sw.js').catch((error: unknown) => {
    // The app works without it; only opening it offline needs it.
    console.warn('Offline copy not available:', error);
  });
