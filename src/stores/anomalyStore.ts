import { useSyncExternalStore } from 'react';
import type { AnomalyWsStatus, LiquidationOrderTick } from '../bridge/types';

export interface AnomalyStreamState {
  liveLiqs: LiquidationOrderTick[];
  wsStatus: AnomalyWsStatus | null;
  seq: number;
}

export interface AnomalyStore {
  getSnapshot: () => AnomalyStreamState;
  getLiqSeq: (liq: LiquidationOrderTick) => number;
  pushLiquidation: (liq: LiquidationOrderTick) => void;
  setWsStatus: (status: AnomalyWsStatus) => void;
  subscribe: (listener: () => void) => () => void;
}

const MAX_LIVE_LIQS = 60;
const NOOP_SUBSCRIBE = () => () => {};
const NOOP_SNAPSHOT = () => null;

/**
 * External store for high-frequency `!forceOrder@arr` liquidation ticks and WS status,
 * preventing cross-tab full-tree React commits in `MainTerminalApp`.
 */
export function createAnomalyStore(): AnomalyStore {
  let state: AnomalyStreamState = {
    liveLiqs: [],
    wsStatus: null,
    seq: 0,
  };
  let nextSeq = 0;
  const liqSeqMap = new WeakMap<LiquidationOrderTick, number>();
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    getSnapshot: () => state,
    getLiqSeq: (liq: LiquidationOrderTick) => liqSeqMap.get(liq) ?? 0,
    pushLiquidation: (liq: LiquidationOrderTick) => {
      nextSeq += 1;
      liqSeqMap.set(liq, nextSeq);
      state = {
        ...state,
        seq: nextSeq,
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
    store ? store.subscribe : NOOP_SUBSCRIBE,
    store ? store.getSnapshot : NOOP_SNAPSHOT,
    store ? store.getSnapshot : NOOP_SNAPSHOT,
  );
}
