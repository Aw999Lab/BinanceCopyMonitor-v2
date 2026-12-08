import { describe, expect, it } from 'vitest';
import { calculateCopySizing, defaultSymbolTradeSpec } from './copySizing';

describe('defaultSymbolTradeSpec & calculateCopySizing (exchangeInfo alignment)', () => {
  it('matches live exchangeInfo precision and thresholds for BTC, DOGE, XRP, SUI, CL, MU, SNDK, 1000PEPE', () => {
    const btc = defaultSymbolTradeSpec('BTCUSDT');
    expect(btc.min_notional).toBe(50);
    expect(btc.tick_size).toBe(0.1);
    expect(btc.step_size).toBe(0.001);
    expect(btc.price_precision).toBe(1);
    expect(btc.quantity_precision).toBe(3);

    const doge = defaultSymbolTradeSpec('DOGEUSDT');
    expect(doge.tick_size).toBe(0.00001);
    expect(doge.price_precision).toBe(5);
    expect(doge.step_size).toBe(1);
    expect(doge.quantity_precision).toBe(0);

    for (const sym of ['XRPUSDT', 'SUIUSDT']) {
      const s = defaultSymbolTradeSpec(sym);
      expect(s.tick_size).toBe(0.0001);
      expect(s.price_precision).toBe(4);
      expect(s.step_size).toBe(0.1);
      expect(s.min_qty).toBe(0.1);
      expect(s.quantity_precision).toBe(1);
    }

    for (const sym of ['CLUSDT', 'MUUSDT', 'SNDKUSDT']) {
      const s = defaultSymbolTradeSpec(sym);
      expect(s.tick_size).toBe(0.01);
      expect(s.price_precision).toBe(2);
      expect(s.step_size).toBe(0.01);
      expect(s.min_qty).toBe(0.01);
      expect(s.quantity_precision).toBe(2);
    }

    const pepe = defaultSymbolTradeSpec('1000PEPEUSDT');
    expect(pepe.tick_size).toBe(0.0000001);
    expect(pepe.price_precision).toBe(7);
    expect(pepe.step_size).toBe(1);
    expect(pepe.quantity_precision).toBe(0);
  });

  it('quantizes XRPUSDT copy sizing to 0.1 step_size instead of coarse integer 1', () => {
    const xrpSpec = defaultSymbolTradeSpec('XRPUSDT');
    const res = calculateCopySizing(
      {
        user_capital_usdt: 100,
        trader_margin_balance_usdt: 1000,
        trader_position_notional_usdt: 2000,
        trader_effective_leverage: 2,
        copy_ratio: 0.5,
        ref_price: 2.4,
        stop_loss_pct: 2,
      },
      xrpSpec,
    );
    // target notional = 100 * 0.5 * 2 = 100 USDT -> raw qty = 100 / 2.4 = 41.666... -> 41.6 XRP
    expect(res.suggested_qty).toBeCloseTo(41.6, 6);
    expect(res.below_min_notional).toBe(false);
  });
});
