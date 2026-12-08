import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './design-system/tokens.css';

const isOverlayWindow =
  typeof window !== 'undefined' && window.location.hash === '#alert-overlay';

const RootEntry = isOverlayWindow
  ? lazy(() =>
      import('./windows/alert-overlay/AlertOverlayApp').then((m) => ({
        default: m.AlertOverlayApp,
      })),
    )
  : lazy(() => import('./App').then((m) => ({ default: m.App })));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <RootEntry />
    </Suspense>
  </StrictMode>,
);
