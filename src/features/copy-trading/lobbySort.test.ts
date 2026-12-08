import { describe, expect, it } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import type { LobbyTraderCard } from '../../bridge/types';
import { getLobbySectionTitle, normalizeLobbySortKey, sortLobbyCards } from './lobbySort';

function makeCard(overrides: Partial<LobbyTraderCard>): LobbyTraderCard {
  return {
    portfolio_id: '100',
    nickname: 'Base',
    avatar_url: null,
    current_copy_count: 10,
    max_copy_count: 100,
    roi: 0,
    pnl: 0,
    aum: 0,
    mdd: 0,
    win_rate: 50,
    sharp_ratio: 1,
    tags: [],
    sparkline: [],
    ...overrides,
  };
}

describe('lobbySort', () => {
  it('normalizes unknown sort keys to PNL and formats titles per dimension and search', () => {
    expect(normalizeLobbySortKey('ROI')).toBe('ROI');
    expect(normalizeLobbySortKey('MDD')).toBe('MDD');
    expect(normalizeLobbySortKey('AUM')).toBe('AUM');
    expect(normalizeLobbySortKey('UNKNOWN')).toBe('PNL');

    expect(getLobbySectionTitle('PNL', '30D', '')).toBe('高盈亏排行（30天）');
    expect(getLobbySectionTitle('ROI', '7D', '')).toBe('高收益排行（7天）');
    expect(getLobbySectionTitle('MDD', '90D', '')).toBe('低回撤排行（90天）');
    expect(getLobbySectionTitle('AUM', '30D', '')).toBe('资产规模排行（30天）');
    expect(getLobbySectionTitle('ROI', '30D', '  熬鹰  ')).toBe('搜索结果');
  });

  it('sorts monotonically with tie-breakers and handles multiple non-finite values safely', () => {
    const cards = [
      makeCard({ portfolio_id: '1', nickname: 'BadLowPnl', pnl: 50, roi: Number.NaN, mdd: Number.NaN, aum: Number.NaN }),
      makeCard({ portfolio_id: '5', nickname: 'BadHighPnl', pnl: 800, roi: Number.NaN, mdd: Number.POSITIVE_INFINITY, aum: Number.NaN }),
      makeCard({ portfolio_id: '2', nickname: 'TieHighPnl', pnl: 500, roi: 10, mdd: 0, aum: 1000 }),
      makeCard({ portfolio_id: '3', nickname: 'TieLowPnl', pnl: 200, roi: 10, mdd: 0, aum: 2000 }),
      makeCard({ portfolio_id: '4', nickname: 'HighRoi', pnl: 100, roi: 250, mdd: 12, aum: 500 }),
    ];

    expect(sortLobbyCards(cards, 'ROI').map((c) => c.nickname)).toEqual([
      'HighRoi',
      'TieHighPnl',
      'TieLowPnl',
      'BadHighPnl',
      'BadLowPnl',
    ]);
    expect(sortLobbyCards(cards, 'MDD').map((c) => c.nickname)).toEqual([
      'TieHighPnl',
      'TieLowPnl',
      'HighRoi',
      'BadHighPnl',
      'BadLowPnl',
    ]);
    expect(sortLobbyCards(cards, 'AUM').map((c) => c.nickname)).toEqual([
      'TieLowPnl',
      'TieHighPnl',
      'HighRoi',
      'BadHighPnl',
      'BadLowPnl',
    ]);
    expect(sortLobbyCards(cards, 'PNL').map((c) => c.nickname)).toEqual([
      'BadHighPnl',
      'TieHighPnl',
      'TieLowPnl',
      'HighRoi',
      'BadLowPnl',
    ]);
  });

  it('filters hide_full and sorts by data_type in non-Tauri demo bridge', async () => {
    const page = await defaultBridge.queryCopyLobby({
      page_number: 1,
      page_size: 20,
      time_range: '30D',
      data_type: 'MDD',
      nickname: '',
      hide_full: true,
    });
    expect(page.items.every((c) => c.current_copy_count < c.max_copy_count)).toBe(true);
    expect(page.items.map((c) => c.nickname)).toEqual(['首席操盘手', 'Btc星辰', '熬鹰资本']);
  });
});
