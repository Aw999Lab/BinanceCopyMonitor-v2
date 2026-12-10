import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge, LobbyPage, TraderFullSnapshot } from '../../bridge/types';
import { CopyTradingView } from './CopyTradingView';

function makeSnapshot(portfolioId: string, nickname: string): TraderFullSnapshot {
  return {
    portfolio_id: portfolioId,
    nickname,
    avatar_url: null,
    status: 'Active',
    position_show: true,
    time_range: '30D',
    current_copy_count: 100,
    max_copy_count: 500,
    total_copy_count: 300,
    close_lead_count: 50,
    aum_usdt: 500_000,
    copy_aum_usdt: 400_000,
    margin_balance_usdt: 100_000,
    copier_pnl_usdt: 20_000,
    profit_sharing_rate: 0.1,
    min_copy_usdt: 10,
    roi_30d: 42.5,
    pnl_30d: 35_000,
    mdd_30d: 8.2,
    win_rate_30d: 64,
    sharp_ratio: 2.1,
    win_orders: 8,
    total_orders: 12,
    tags: [],
    roi_curve: [],
    coin_preferences: [],
    leverage_summary: {
      static_wallet_usdt: 100_000,
      dynamic_equity_usdt: 100_000,
      total_notional_usdt: 200_000,
      total_unrealized_pnl_usdt: 1_500,
      nominal_leverage: 2,
      effective_leverage: 2,
    },
    positions: [],
    timeline: [],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: 1796425200000,
  };
}

describe('CopyTradingView keyboard shortcuts (#491)', () => {
  it('focuses trader search on Ctrl+K / /, clears search on Escape, and exits trader detail on Escape', async () => {
    const user = userEvent.setup();
    const lobbyPage: LobbyPage = {
      items: [
        {
          portfolio_id: 'pid-491-1',
          nickname: '稳健量化一号',
          avatar_url: null,
          current_copy_count: 100,
          max_copy_count: 500,
          roi: 42.5,
          pnl: 35_000,
          aum: 500_000,
          mdd: 8.2,
          win_rate: 64,
          sharp_ratio: 2.1,
          tags: [],
          sparkline: [],
        },
      ],
      total: 1,
    };

    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockImplementation(async (q) => ({
        ...lobbyPage,
        items: q.nickname
          ? lobbyPage.items.filter((it) => it.nickname.includes(q.nickname))
          : lobbyPage.items,
      })),
      getTraderSnapshot: vi.fn().mockResolvedValue(makeSnapshot('pid-491-1', '稳健量化一号')),
    };

    render(
      <CopyTradingView
        bridge={bridge}
        watched={[]}
        cachedSnapshots={{}}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );

    const searchInput = await screen.findByLabelText('搜索交易员昵称或粘贴带单主页链接或 ID') as HTMLInputElement;
    await screen.findByText('稳健量化一号');

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(searchInput).toHaveFocus();

    await user.type(searchInput, '不存在的昵称');
    await waitFor(() => {
      expect(screen.queryByText('稳健量化一号')).not.toBeInTheDocument();
    });

    await user.keyboard('{Escape}');
    expect(searchInput.value).toBe('');
    expect(searchInput).not.toHaveFocus();
    expect(await screen.findByText('稳健量化一号')).toBeInTheDocument();

    await user.keyboard('/');
    expect(searchInput).toHaveFocus();
    await user.keyboard('{Escape}');

    // Open trader detail and return to lobby via Escape
    await user.click(screen.getByRole('button', { name: '穿透详情 稳健量化一号' }));
    await screen.findByTestId('ct-back-to-list');

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('ct-back-to-list')).not.toBeInTheDocument();
    });
    expect(await screen.findByText('稳健量化一号')).toBeInTheDocument();
  }, 15000);
});
