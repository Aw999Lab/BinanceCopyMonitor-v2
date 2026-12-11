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

const coalescerInvalidators = new WeakMap<object, () => void>();

export function invalidateCoalescedBridge(bridge: BcmBridge): void {
  coalescerInvalidators.get(bridge)?.();
}

/**
 * Wraps a BcmBridge with in-flight request coalescing for idempotent read RPCs
 * (`getDerivativesOverview`, `queryCopyLobby`, `querySquareFeed`), preserving
 * dynamic property overrides on the underlying bridge (e.g. in tests).
 */
export function createCoalescedBridge(bridge: BcmBridge): BcmBridge {
  if (coalescerInvalidators.has(bridge)) {
    return bridge;
  }
  const inflightDerivatives = new Map<string, ReturnType<BcmBridge['getDerivativesOverview']>>();
  const inflightLobby = new Map<string, ReturnType<BcmBridge['queryCopyLobby']>>();
  const inflightSquare = new Map<string, ReturnType<BcmBridge['querySquareFeed']>>();
  let inflightSecretStatus: ReturnType<BcmBridge['getSecretStatus']> | null = null;
  let networkEpoch = 0;

  const invalidateAll = () => {
    networkEpoch += 1;
    inflightDerivatives.clear();
    inflightLobby.clear();
    inflightSquare.clear();
    inflightSecretStatus = null;
  };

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

  const saveSettings: BcmBridge['saveSettings'] = async (settings) => {
    invalidateAll();
    try {
      await bridge.saveSettings(settings);
    } finally {
      invalidateAll();
    }
  };

  const saveSecret: BcmBridge['saveSecret'] = async (key, value) => {
    invalidateAll();
    try {
      await bridge.saveSecret(key, value);
    } finally {
      invalidateAll();
    }
  };

  const saveSecretsBatch: NonNullable<BcmBridge['saveSecretsBatch']> = async (entries) => {
    invalidateAll();
    try {
      if (bridge.saveSecretsBatch) {
        await bridge.saveSecretsBatch(entries);
      } else {
        for (const entry of entries) {
          await bridge.saveSecret(entry.key, entry.value);
        }
      }
    } finally {
      invalidateAll();
    }
  };

  const getDerivativesOverview: BcmBridge['getDerivativesOverview'] = (symbol, period, force) => {
    const callRaw = () =>
      period === undefined
        ? bridge.getDerivativesOverview(symbol)
        : bridge.getDerivativesOverview(symbol, period);
    if (force) {
      return callRaw();
    }
    const normPeriod = period ?? '5m';
    const callEpoch = networkEpoch;
    const key = `${symbol.trim().toUpperCase()}:${normPeriod}`;
    const existing = inflightDerivatives.get(key);
    if (existing) return existing;
    const pending = Promise.resolve(callRaw()).finally(() => {
      if (callEpoch === networkEpoch && inflightDerivatives.get(key) === pending) {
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
    const callEpoch = networkEpoch;
    const key = canonicalLobbyQueryKey(query);
    const existing = inflightLobby.get(key);
    if (existing) return existing;
    const rawCall =
      force === undefined ? bridge.queryCopyLobby(query) : bridge.queryCopyLobby(query, force);
    const pending = Promise.resolve(rawCall).finally(() => {
      if (callEpoch === networkEpoch && inflightLobby.get(key) === pending) {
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
    const callEpoch = networkEpoch;
    const key = canonicalSquareQueryKey(query);
    const existing = inflightSquare.get(key);
    if (existing) return existing;
    const rawCall =
      force === undefined ? bridge.querySquareFeed(query) : bridge.querySquareFeed(query, force);
    const pending = Promise.resolve(rawCall).finally(() => {
      if (callEpoch === networkEpoch && inflightSquare.get(key) === pending) {
        inflightSquare.delete(key);
      }
    });
    inflightSquare.set(key, pending);
    return pending;
  };

  const wrapped = new Proxy(bridge, {
    get(target, prop, receiver) {
      if (prop === 'getDerivativesOverview') return getDerivativesOverview;
      if (prop === 'queryCopyLobby') return queryCopyLobby;
      if (prop === 'querySquareFeed') return querySquareFeed;
      if (prop === 'getSecretStatus') return getSecretStatus;
      if (prop === 'saveSettings') return saveSettings;
      if (prop === 'saveSecret') return saveSecret;
      if (prop === 'saveSecretsBatch') return saveSecretsBatch;
      const val = Reflect.get(target, prop, receiver);
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
  coalescerInvalidators.set(wrapped, invalidateAll);
  return wrapped;
}
