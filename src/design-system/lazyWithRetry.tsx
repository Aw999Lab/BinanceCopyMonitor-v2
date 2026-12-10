import { lazy, type ComponentProps, type ComponentType } from 'react';

let lazyRetryGeneration = 0;

export function bumpLazyRetryGeneration(): void {
  lazyRetryGeneration += 1;
}

export function getLazyRetryGeneration(): number {
  return lazyRetryGeneration;
}

/**
 * Wraps React.lazy so failed dynamic imports can be retried after an ErrorBoundary reset
 * instead of endlessly rethrowing React's cached rejected Promise.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): ComponentType<ComponentProps<T>> {
  let cachedGen = -1;
  let cachedLazy: ComponentType<ComponentProps<T>> | null = null;
  let lastFailed = false;

  return function RetryableLazy(props: ComponentProps<T>) {
    if (!cachedLazy || (lastFailed && cachedGen !== lazyRetryGeneration)) {
      cachedGen = lazyRetryGeneration;
      lastFailed = false;
      cachedLazy = lazy<ComponentType<ComponentProps<T>>>(() =>
        loader().catch((err) => {
          lastFailed = true;
          throw err;
        }),
      );
    }
    const LazyComp = cachedLazy;
    return <LazyComp {...props} />;
  };
}
