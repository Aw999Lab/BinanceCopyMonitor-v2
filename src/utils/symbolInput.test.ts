import { describe, expect, it } from 'vitest';
import { mapSymbolToUsdmChart, parseFuturesSymbolInput } from './symbolInput';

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
});
