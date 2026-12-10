import type { BcmBridge, LobbyQuery, SquareFeedQuery } from './types';

function canonicalLobbyQueryKey(query: LobbyQuery): string {
  return JSON.stringify([
    query.page_number,
    query.page_size,
    query.time_range,
    query.data_type,
    query.nickname ?? '',
    Boolean(query.hide_full),
  ]);
}

function canonicalSquareQueryKey(query: SquareFeedQuery): string {
  return JSON.stringify([
    query.tab,
    query.page_index,
    query.page_size,
    query.coin ?? '',
  ]);
}

/**
 * Wraps a BcmBridge with in-flight request coalescing for idempotent read RPCs
 * (`getDerivativesOverview`, `queryCopyLobby`, `querySquareFeed`), preserving
 * dynamic property overrides on the underlying bridge (e.g. in tests).
 */
export function createCoalescedBridge(bridge: BcmBridge): BcmBridge {
  const inflightDerivatives = new Map<string, ReturnType<BcmBridge['getDerivativesOverview']>>();
  const inflightLobby = new Map<string, ReturnType<BcmBridge['queryCopyLobby']>>();
  const inflightSquare = new Map<string, ReturnType<BcmBridge['querySquareFeed']>>();
  let inflightSecretStatus: ReturnType<BcmBridge['getSecretStatus']> | null = null;

  const getSecretStatus: BcmBridge['getSecretStatus'] = () => {
    if (inflightSecretStatus) return inflightSecretStatus;
    const pending = Promise.resolve(bridge.getSecretStatus()).finally(() => {
      if (inflightSecretStatus === pending) {
        inflightSecretStatus = null;
      }
    });
    inflightSecretStatus = pending;
    return pending;
  };

  const getDerivativesOverview: BcmBridge['getDerivativesOverview'] = (symbol, period) => {
    const normPeriod = period ?? '5m';
    const key = `${symbol.trim().toUpperCase()}:${normPeriod}`;
    const existing = inflightDerivatives.get(key);
    if (existing) return existing;
    const rawCall =
      period === undefined
        ? bridge.getDerivativesOverview(symbol)
        : bridge.getDerivativesOverview(symbol, period);
    const pending = Promise.resolve(rawCall).finally(() => {
      if (inflightDerivatives.get(key) === pending) {
        inflightDerivatives.delete(key);
      }
    });
    inflightDerivatives.set(key, pending);
    return pending;
  };

  const queryCopyLobby: BcmBridge['queryCopyLobby'] = (query, force) => {
    if (force) {
      return bridge.queryCopyLobby(query, force);
    }
    const key = canonicalLobbyQueryKey(query);
    const existing = inflightLobby.get(key);
    if (existing) return existing;
    const rawCall =
      force === undefined ? bridge.queryCopyLobby(query) : bridge.queryCopyLobby(query, force);
    const pending = Promise.resolve(rawCall).finally(() => {
      if (inflightLobby.get(key) === pending) {
        inflightLobby.delete(key);
      }
    });
    inflightLobby.set(key, pending);
    return pending;
  };

  const querySquareFeed: BcmBridge['querySquareFeed'] = (query, force) => {
    if (force) {
      return bridge.querySquareFeed(query, force);
    }
    const key = canonicalSquareQueryKey(query);
    const existing = inflightSquare.get(key);
    if (existing) return existing;
    const rawCall =
      force === undefined ? bridge.querySquareFeed(query) : bridge.querySquareFeed(query, force);
    const pending = Promise.resolve(rawCall).finally(() => {
      if (inflightSquare.get(key) === pending) {
        inflightSquare.delete(key);
      }
    });
    inflightSquare.set(key, pending);
    return pending;
  };

  return new Proxy(bridge, {
    get(target, prop, receiver) {
      if (prop === 'getDerivativesOverview') return getDerivativesOverview;
      if (prop === 'queryCopyLobby') return queryCopyLobby;
      if (prop === 'querySquareFeed') return querySquareFeed;
      if (prop === 'getSecretStatus') return getSecretStatus;
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}
