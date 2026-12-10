import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './design-system/ErrorBoundary';
import { lazyWithRetry } from './design-system/lazyWithRetry';

if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    console.warn('[BCM unhandledrejection]', event.reason);
    event.preventDefault();
  });
}

const isOverlayWindow =
  typeof window !== 'undefined' && window.location.hash === '#alert-overlay';

const RootEntry = isOverlayWindow
  ? lazyWithRetry(() =>
      import('./windows/alert-overlay/AlertOverlayApp').then((m) => ({
        default: m.AlertOverlayApp,
      })),
    )
  : lazyWithRetry(() =>
      Promise.all([import('./design-system/tokens.css'), import('./App')]).then(([, m]) => ({
        default: m.App,
      })),
    );

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary scope="global">
      <Suspense fallback={null}>
        <RootEntry />
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
);
