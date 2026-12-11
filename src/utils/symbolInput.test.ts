import { describe, expect, it } from 'vitest';
import {
  mapSymbolToUsdmChart,
  parseFuturesSymbolInput,
  resolveFuturesSymbolInput,
} from './symbolInput';

describe('symbolInput', () => {
  it('validates strict USD-M symbols with parseFuturesSymbolInput', () => {
    expect(parseFuturesSymbolInput(' btcusdt ')).toBe('BTCUSDT');
    expect(parseFuturesSymbolInput('ETHUSDC')).toBe('ETHUSDC');
    expect(parseFuturesSymbolInput('BTCUSD_PERP')).toBeNull();
    expect(parseFuturesSymbolInput('bad$sym')).toBeNull();
  });

  it('maps Coin-M and USD-M delivery symbols to USD-M perpetuals (#321)', () => {
    expect(mapSymbolToUsdmChart('BTCUSD_PERP')).toBe('BTCUSDT');
    expect(mapSymbolToUsdmChart('ethusd_perp')).toBe('ETHUSDT');
    expect(mapSymbolToUsdmChart('BNBUSD_PERP')).toBe('BNBUSDT');
    expect(mapSymbolToUsdmChart('DOTUSD_PERP')).toBe('DOTUSDT');
    expect(mapSymbolToUsdmChart('SOLUSD_260327')).toBe('SOLUSDT');
    expect(mapSymbolToUsdmChart('1000SHIBUSD_PERP')).toBe('1000SHIBUSDT');
    expect(mapSymbolToUsdmChart('1000PEPEUSD_PERP')).toBe('1000PEPEUSDT');
    expect(mapSymbolToUsdmChart('ETHUSDT_260327')).toBe('ETHUSDT');
    expect(mapSymbolToUsdmChart('BTCUSDC_260327')).toBe('BTCUSDC');
    expect(mapSymbolToUsdmChart('ETHUSDT')).toBe('ETHUSDT');
    expect(mapSymbolToUsdmChart('ETHUSDC')).toBe('ETHUSDC');
    expect(mapSymbolToUsdmChart('BUSD_PERP')).toBeNull();
    expect(mapSymbolToUsdmChart('TUSD_PERP')).toBeNull();
    expect(mapSymbolToUsdmChart('FDUSD_PERP')).toBeNull();
  });

  it('auto-completes common 2-5 char base coin shorthands to USDT while keeping unknown longer symbols intact (#332)', () => {
    expect(resolveFuturesSymbolInput('btc')).toEqual({
      symbol: 'BTCUSDT',
      autoCompletedFrom: 'BTC',
    });
    expect(resolveFuturesSymbolInput('xrp')).toEqual({
      symbol: 'XRPUSDT',
      autoCompletedFrom: 'XRP',
    });
    expect(resolveFuturesSymbolInput('doge')).toEqual({
      symbol: 'DOGEUSDT',
      autoCompletedFrom: 'DOGE',
    });
    expect(resolveFuturesSymbolInput('ETHUSDC')).toEqual({ symbol: 'ETHUSDC' });
    expect(resolveFuturesSymbolInput('NOTACOIN')).toEqual({ symbol: 'NOTACOIN' });
    expect(resolveFuturesSymbolInput('BTCUSD_PERP')).toEqual({ symbol: 'BTCUSDT' });
    expect(resolveFuturesSymbolInput('USDT')).toBeNull();
    expect(resolveFuturesSymbolInput('中文!@#')).toBeNull();
  });

  it('resolves common Chinese cryptocurrency aliases to USD-M perpetual symbols (#602)', () => {
    expect(resolveFuturesSymbolInput('比特币')).toEqual({
      symbol: 'BTCUSDT',
      autoCompletedFrom: '比特币',
    });
    expect(resolveFuturesSymbolInput('以太坊')).toEqual({
      symbol: 'ETHUSDT',
      autoCompletedFrom: '以太坊',
    });
    expect(resolveFuturesSymbolInput('索拉纳')).toEqual({
      symbol: 'SOLUSDT',
      autoCompletedFrom: '索拉纳',
    });
    expect(resolveFuturesSymbolInput('狗狗币')).toEqual({
      symbol: 'DOGEUSDT',
      autoCompletedFrom: '狗狗币',
    });
    expect(resolveFuturesSymbolInput('比特币永续')).toEqual({
      symbol: 'BTCUSDT',
      autoCompletedFrom: '比特币永续',
    });
    expect(resolveFuturesSymbolInput('以太坊USDC')).toEqual({
      symbol: 'ETHUSDC',
      autoCompletedFrom: '以太坊USDC',
    });
  });
});
