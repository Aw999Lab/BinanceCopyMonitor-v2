import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './design-system/ErrorBoundary';

const isOverlayWindow =
  typeof window !== 'undefined' && window.location.hash === '#alert-overlay';

const RootEntry = isOverlayWindow
  ? lazy(() =>
      import('./windows/alert-overlay/AlertOverlayApp').then((m) => ({
        default: m.AlertOverlayApp,
      })),
    )
  : lazy(() =>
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
