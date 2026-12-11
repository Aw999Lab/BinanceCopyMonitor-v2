import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type { BcmBridge } from '../bridge/types';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { AutoStrategyView } from './strategy/AutoStrategyView';
import { MemeRadarTab } from './strategy/MemeRadarTab';
import { SquareView } from './square/SquareView';

describe('Issue #439 & #448 visual alignment and Futures UX regressions', () => {
  it('enforces .num-col on CopyTradingView watched table, .bn-tbl on MemeRadarTab, and clean Sharpe alignment in AutoStrategyView (#439)', async () => {
    const user = userEvent.setup();
    const baseBridge = defaultBridge;
    const baseSnap = await baseBridge.getTraderSnapshot('5108371059752839168', '30D');
    const watchedList = [
      {
        portfolio_id: '5108371059752839168',
        nickname: '鎏渊',
        avatar_url: null,
        tier: 'VipSubSecond' as const,
        alerts_enabled: true,
        phone_call_enabled: false,
        added_at_ms: 1796425000000,
      },
    ];
    const { unmount: unmountCopy } = render(
      <CopyTradingView
        bridge={baseBridge}
        watched={watchedList}
        cachedSnapshots={{ '5108371059752839168': baseSnap }}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );

    const watchedTab = screen.getByRole('tab', { name: /我的监控/ });
    expect(watchedTab).toHaveClass('num');
    await user.click(watchedTab);
    const watchedTable = document.querySelector('table.bn-tbl') as HTMLTableElement;
    const headers = Array.from(watchedTable.querySelectorAll('thead th'));
    expect(headers[2]).toHaveClass('num-col');
    expect(headers[3]).toHaveClass('num-col');
    const firstRowCells = Array.from(watchedTable.querySelectorAll('tbody tr:first-child td'));
    expect(firstRowCells[2]).toHaveClass('num-col');
    expect(firstRowCells[3]).toHaveClass('num-col');
    unmountCopy();

    const stratState = await baseBridge.getStrategyState();
    const baseReport = await baseBridge.runStrategyBacktest('BTCUSDT', '1h', 'TrendBreakout');
    const smallReport = {
      ...baseReport,
      total_trades: 3,
    };
    const { unmount: unmountStrategy } = render(
      <AutoStrategyView
        bridge={{
          ...baseBridge,
          getStrategyState: vi.fn().mockResolvedValue(stratState),
        }}
        initialCache={{
          state: stratState,
          secretStatus: null,
          reports: [smallReport],
          selectedReportPreset: 'TrendBreakout',
          btSymbol: 'BTCUSDT',
          btInterval: '1h',
        }}
      />,
    );
    expect(screen.getByLabelText('回测K线周期')).toHaveClass('num');
    await waitFor(() => {
      expect(screen.getByLabelText('托管执行周期')).toHaveClass('num');
    });
    const smallBadge = await screen.findByText('样本少');
    const row = smallBadge.closest('tr')!;
    const cells = Array.from(row.querySelectorAll('td'));
    expect(cells[0]).toContainElement(smallBadge);
    expect(cells[5]).not.toContainElement(smallBadge);
    expect(cells[5]).toHaveClass('num-col');
    unmountStrategy();

    const { unmount: unmountMeme } = render(
      <MemeRadarTab
        bridge={{
          ...baseBridge,
          getMemeRadarState: vi.fn().mockResolvedValue({
            config: {
              auto_scan_enabled: false,
              auto_snipe_enabled: false,
              min_score: 70,
              max_buy_tax_pct: 5,
              max_sell_tax_pct: 5,
              min_liquidity_usd: 20000,
              min_volume_24h_usd: 50000,
              take_profit_2x_principal_out: true,
              trailing_stop_pct: 25,
              hard_stop_loss_pct: 35,
              buy_amount_usdt: 50,
              max_open_positions: 3,
              chains: ['solana'],
            },
            portfolio: {
              cash_usdt: 950,
              initial_capital_usdt: 1000,
              realized_pnl_usdt: 12,
              open_positions: [],
              closed_trades: [
                {
                  id: 't1',
                  chain: 'solana',
                  token_address: '0xabc',
                  symbol: 'DOGE2',
                  entry_price_usd: 0.001,
                  exit_price_usd: 0.0012,
                  qty: 10000,
                  cost_usdt: 50,
                  pnl_usdt: 10,
                  pnl_pct: 20,
                  close_reason: '止盈',
                  opened_at_ms: 1796000000000,
                  closed_at_ms: 1796005000000,
                },
              ],
            },
            recent_candidates: [],
            logs: [],
            last_scan_ms: 0,
            last_error: null,
          }),
        }}
      />,
    );
    const memeTable = await waitFor(() => {
      const tbl = document.querySelector('table.bn-tbl');
      expect(tbl).toBeTruthy();
      return tbl!;
    });
    expect(memeTable).toHaveClass('num');
    unmountMeme();

    const { unmount: unmountSq } = render(
      <SquareView
        bridge={baseBridge}
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[]}
        liveNewPosts={[]}
        onRefreshWatchedCreators={vi.fn()}
        onRefreshBookmarks={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getAllByText(/监控/).length).toBeGreaterThan(0);
    });
    const sqWatchedTab = screen.getAllByRole('tab', { name: /监控/ })[0];
    expect(sqWatchedTab).toHaveClass('num');
    unmountSq();
  }, 15000);

  it('fixes Futures 0-watched onboarding, datalist/button symbol submit, direct rules jump, and HelpTips (#439, #448)', async () => {
    const user = userEvent.setup();
    const baseBridge = defaultBridge;
    const baseSettings = await baseBridge.getSettings();
    const baseSecrets = await baseBridge.getSecretStatus();
    const bridge: BcmBridge = {
      ...baseBridge,
      getFuturesMarketSnapshot: vi.fn((sym, intv) =>
        baseBridge.getFuturesMarketSnapshot(sym, intv),
      ),
      getSettings: vi.fn().mockResolvedValue({
        ...baseSettings,
        personal_readonly_api_enabled: true,
      }),
      getSecretStatus: vi.fn().mockResolvedValue({
        ...baseSecrets,
        has_binance_readonly_api_key: true,
        has_binance_readonly_api_secret: true,
      }),
      listWatchedTraders: vi.fn().mockResolvedValue([]),
      getCachedTraderSnapshots: vi.fn().mockResolvedValue([]),
      listElfAnomalies: vi.fn().mockResolvedValue([]),
      getDerivativesOverview: vi.fn().mockImplementation(async (sym: string) => ({
        ...(await baseBridge.getDerivativesOverview(sym)),
        recent_liquidations: [],
      })),
      getPersonalAccountSnapshot: vi.fn().mockResolvedValue({
        wallet_balance_usdt: 10000,
        margin_balance_usdt: 10000,
        available_balance_usdt: 9000,
        unrealized_pnl_usdt: 0,
        total_notional_usdt: 1000,
        effective_leverage: 0.1,
        positions: [],
        fetched_at_ms: 1796500000000,
      }),
    };

    render(<App bridge={bridge} />);

    // 1) Copy sizer right-aligned inputs & 0-watched clarity (#439, #448-1)
    const capInput = (await screen.findByLabelText('我的参考本金')) as HTMLInputElement;
    const slInput = screen.getByLabelText('止损幅度假设') as HTMLInputElement;
    expect(capInput.style.textAlign).toBe('right');
    expect(slInput.style.textAlign).toBe('right');
    expect(screen.getByText('演示估算')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '去选带单员' })).not.toBeInTheDocument();

    // 2) Toggling trader overlay with 0 watched traders clearly explains why no lines appear
    await user.click(screen.getByLabelText('带单员均价与强平线'));
    expect(
      screen.getByText(/尚未添加监控带单员，前往「跟单交易」添加后即可在 K 线叠加均价与强平线/),
    ).toBeInTheDocument();

    // 3) HelpTips for 跟单比例 & 均价滑点
    expect(screen.getByRole('button', { name: '解释：跟单比例' })).toBeInTheDocument();
    const personalTab = await screen.findByRole('tab', { name: '个人仓位对照' });
    await user.click(personalTab);
    expect(await screen.findByRole('button', { name: '解释：均价滑点' })).toBeInTheDocument();

    // 4) Header search form has explicit 切换 button and handles datalist pick
    const symInput = screen.getByPlaceholderText('搜合约 SUIUSDT') as HTMLInputElement;
    const switchBtn = screen.getByRole('button', { name: '切换搜索合约' });
    expect(switchBtn).toBeInTheDocument();
    await user.type(symInput, 'SOL');
    await user.click(switchBtn);
    await waitFor(() => {
      expect(bridge.getFuturesMarketSnapshot).toHaveBeenCalledWith('SOLUSDT', expect.any(String));
    });
    // Simulate datalist selection (non-insertText change event)
    fireEvent.change(symInput, { target: { value: 'PEPEUSDT' } });
    await waitFor(() => {
      expect(bridge.getFuturesMarketSnapshot).toHaveBeenCalledWith('PEPEUSDT', expect.any(String));
    });

    // 5) Direct jump to AnomalyRadarView rules subTab via 配置异动阈值 / 设点位闹钟 (#448-3)
    const jumpRulesBtn = await screen.findByRole('button', { name: '配置异动阈值 / 设点位闹钟' });
    await user.click(jumpRulesBtn);
    const rulesTab = await screen.findByRole('tab', { name: /电话预警与异动阈值/ });
    expect(rulesTab).toHaveAttribute('aria-selected', 'true');
    expect(rulesTab).toHaveClass('num');
    // Check within rules tab panel that rule config is visible
    expect(await screen.findByText(/短线精灵异动阈值与防骚扰冷却锁配置/)).toBeInTheDocument();

    // Switching away and returning via top nav 数据与异动 must reset back to dashboard
    await user.click(screen.getByRole('button', { name: '合约' }));
    await user.click(screen.getByRole('button', { name: '数据与异动' }));
    const dashTab = await screen.findByRole('tab', { name: /衍生品与短线精灵同屏/ });
    expect(dashTab).toHaveAttribute('aria-selected', 'true');
  }, 15000);
});
