import { describe, expect, it, vi } from 'vitest';
import type { TickerTick } from '../bridge/types';
import { createTickerStore } from './tickerStore';

function makeTick(symbol: string, lastPrice: number, eventTimeMs = 1000): TickerTick {
  return {
    symbol,
    last_price: lastPrice,
    open_price: 100,
    high_price: lastPrice + 5,
    low_price: 95,
    quote_volume: 1_000_000,
    event_time_ms: eventTimeMs,
  };
}

describe('tickerStore per-symbol subscription isolation', () => {
  it('notifies only listeners subscribed to changed symbols and skips identical ticks', () => {
    const store = createTickerStore();
    const btcListener = vi.fn();
    const ethListener = vi.fn();
    const unsubBtc = store.subscribeSymbol('btcusdt', btcListener);
    const unsubEth = store.subscribeSymbol('ETHUSDT', ethListener);

    store.applyBatch([makeTick('BTCUSDT', 96500, 1000)]);
    expect(btcListener).toHaveBeenCalledTimes(1);
    expect(ethListener).toHaveBeenCalledTimes(0);

    // Identical tick values must not notify listeners redundantly
    store.applyBatch([makeTick('BTCUSDT', 96500, 1000)]);
    expect(btcListener).toHaveBeenCalledTimes(1);

    // Unsubscribed listener no longer fires
    unsubBtc();
    store.applyBatch([makeTick('BTCUSDT', 96600, 2000), makeTick('ETHUSDT', 3600, 2000)]);
    expect(btcListener).toHaveBeenCalledTimes(1);
    expect(ethListener).toHaveBeenCalledTimes(1);

    unsubEth();
  });

  it('does not clobber fresher live ticks when setInitial resolves later', () => {
    const store = createTickerStore();
    store.applyBatch([makeTick('BTCUSDT', 97123.4, 5000)]);
    store.setInitial([makeTick('BTCUSDT', 96420.5, 1000), makeTick('SOLUSDT', 210.5, 1000)]);

    expect(store.getTick('BTCUSDT')?.last_price).toBe(97123.4);
    expect(store.getTick('SOLUSDT')?.last_price).toBe(210.5);
  });

  it('ignores empty symbols, non-finite last_price, and keeps snapshot identity on empty setInitial', () => {
    const store = createTickerStore();
    const initialSnap = store.getSnapshot();
    store.setInitial([]);
    expect(store.getSnapshot()).toBe(initialSnap);

    store.applyBatch([
      makeTick('   ', 100, 1000),
      makeTick('BTCUSDT', Number.NaN, 1000),
      makeTick('ETHUSDT', 3500, 1000),
    ]);
    expect(store.getTick('')).toBeUndefined();
    expect(store.getTick('BTCUSDT')).toBeUndefined();
    expect(store.getTick('ETHUSDT')?.last_price).toBe(3500);
  });

  it('refreshes existing symbols when setInitial has newer event_time_ms and guards applyBatch against regressive timestamps (#459)', () => {
    const store = createTickerStore();
    store.applyBatch([makeTick('BTCUSDT', 95000, 5000)]);

    // Older setInitial must NOT overwrite
    store.setInitial([makeTick('BTCUSDT', 94000, 4000)]);
    expect(store.getTick('BTCUSDT')?.last_price).toBe(95000);

    // Newer setInitial (e.g. online recovery getInitialTicks) MUST update existing symbol
    store.setInitial([makeTick('BTCUSDT', 98500, 8000)]);
    expect(store.getTick('BTCUSDT')?.last_price).toBe(98500);

    // Out-of-order older applyBatch must NOT regress price
    store.applyBatch([makeTick('BTCUSDT', 91000, 6000)]);
    expect(store.getTick('BTCUSDT')?.last_price).toBe(98500);
  });
});
