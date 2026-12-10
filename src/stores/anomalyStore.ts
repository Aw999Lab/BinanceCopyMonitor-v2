import { useSyncExternalStore } from 'react';
import type { AnomalyWsStatus, LiquidationOrderTick } from '../bridge/types';

export interface AnomalyStreamState {
  liveLiqs: LiquidationOrderTick[];
  wsStatus: AnomalyWsStatus | null;
}

export interface AnomalyStore {
  getSnapshot: () => AnomalyStreamState;
  pushLiquidation: (liq: LiquidationOrderTick) => void;
  setWsStatus: (status: AnomalyWsStatus) => void;
  subscribe: (listener: () => void) => () => void;
}

const MAX_LIVE_LIQS = 60;

/**
 * External store for high-frequency `!forceOrder@arr` liquidation ticks and WS status,
 * preventing cross-tab full-tree React commits in `MainTerminalApp`.
 */
export function createAnomalyStore(): AnomalyStore {
  let state: AnomalyStreamState = {
    liveLiqs: [],
    wsStatus: null,
  };
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    getSnapshot: () => state,
    pushLiquidation: (liq: LiquidationOrderTick) => {
      state = {
        ...state,
        liveLiqs: [liq, ...state.liveLiqs].slice(0, MAX_LIVE_LIQS),
      };
      emit();
    },
    setWsStatus: (status: AnomalyWsStatus) => {
      state = {
        ...state,
        wsStatus: status,
      };
      emit();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function useAnomalyStream(store?: AnomalyStore): AnomalyStreamState | null {
  return useSyncExternalStore(
    store ? store.subscribe : () => () => {},
    () => (store ? store.getSnapshot() : null),
    () => (store ? store.getSnapshot() : null),
  );
}
