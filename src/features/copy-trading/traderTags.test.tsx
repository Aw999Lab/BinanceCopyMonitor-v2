import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BcmBridge, LobbyTraderCard, TraderFullSnapshot } from '../../bridge/types';
import { CopyTradingView } from './CopyTradingView';
import { LeadTraderDetailView } from './LeadTraderDetailView';

function makeMockCard(tags: string[]): LobbyTraderCard {
  return {
    portfolio_id: '5108371059752839168',
    nickname: '小杰瑞jerry',
    avatar_url: null,
    current_copy_count: 180,
    max_copy_count: 300,
    roi: 145.6,
    pnl: 82340.5,
    aum: 512000,
    mdd: 18.4,
    win_rate: 76.2,
    sharp_ratio: 2.15,
    tags,
    sparkline: [
      { timestamp_ms: 1, value: 0 },
      { timestamp_ms: 2, value: 145.6 },
    ],
  };
}

function makeMockSnapshot(tags: string[]): TraderFullSnapshot {
  return {
    portfolio_id: '5108371059752839168',
    nickname: '小杰瑞jerry',
    avatar_url: null,
    status: 'Active',
    position_show: false,
    time_range: '30D',
    current_copy_count: 180,
    max_copy_count: 300,
    total_copy_count: 920,
    close_lead_count: 2,
    aum_usdt: 512000,
    copy_aum_usdt: 310000,
    margin_balance_usdt: 202000,
    copier_pnl_usdt: 98400,
    profit_sharing_rate: 10,
    min_copy_usdt: 100,
    roi_30d: 145.6,
    pnl_30d: 82340.5,
    mdd_30d: 18.4,
    win_rate_30d: 76.2,
    sharp_ratio: 2.15,
    win_orders: 12,
    total_orders: 15,
    tags,
    roi_curve: [
      { timestamp_ms: 1, value: 0 },
      { timestamp_ms: 2, value: 145.6 },
    ],
    coin_preferences: [{ asset: 'BTC', ratio_pct: 100 }],
    leverage_summary: {
      static_wallet_usdt: 150000,
      dynamic_equity_usdt: 202000,
      total_notional_usdt: 1200000,
      total_unrealized_pnl_usdt: 12000,
      nominal_leverage: 8.0,
      effective_leverage: 5.94,
    },
    positions: [],
    timeline: [],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: 1796425200000,
  };
}

function makeCopyBridge(lobbyTags: string[], detailTags: string[]): BcmBridge {
  return {
    queryCopyLobby: vi.fn().mockResolvedValue({
      total: 1,
      items: [makeMockCard(lobbyTags)],
    }),
    getTraderSnapshot: vi.fn().mockResolvedValue(makeMockSnapshot(detailTags)),
    upsertWatchedTrader: vi.fn().mockResolvedValue([]),
    removeWatchedTrader: vi.fn().mockResolvedValue([]),
  } as unknown as BcmBridge;
}

function CopyTradingHarness({ bridge }: { bridge: BcmBridge }) {
  const [cachedSnapshots, setCachedSnapshots] = useState<Record<string, TraderFullSnapshot>>({});
  return (
    <CopyTradingView
      bridge={bridge}
      watched={[]}
      cachedSnapshots={cachedSnapshots}
      onRefreshWatched={vi.fn()}
      onCacheSnapshot={(snap) =>
        setCachedSnapshots((prev) => ({ ...prev, [snap.portfolio_id]: snap }))
      }
      onSelectTraderForFutures={vi.fn()}
    />
  );
}

describe('Copy-Trading detail back label & localized trader tags (#103)', () => {
  it('localizes risk/style tags consistently in lobby and detail view with hover tooltips', async () => {
    const user = userEvent.setup();
    const bridge = makeCopyBridge(
      ['Tradfi', 'API_KEY_TRADE', 'HIGH_LEVERAGE', '', '   '],
      [
        'High leverage',
        '高杠杆',
        'Most Resilient',
        '极具韧性',
        'Whale Manager',
        '高净值人士',
        'TradFi',
        '10x-20x leverage',
        'Top Performer',
        'Money Maker',
        'API',
        'API_KEY_TRADE',
        '趋势波段',
        ' 趋势波段 ',
      ],
    );

    render(<CopyTradingHarness bridge={bridge} />);

    // Lobby card maps Tradfi / API_KEY_TRADE / HIGH_LEVERAGE into unified Simplified Chinese labels
    expect(await screen.findByText('传统金融合约')).toBeInTheDocument();
    expect(screen.getByText('API 实盘')).toBeInTheDocument();
    const lobbyHighLev = screen.getByText('高杠杆风险');
    expect(lobbyHighLev).toBeInTheDocument();
    expect(lobbyHighLev).toHaveStyle({ color: 'var(--color-Sell)' });
    expect(lobbyHighLev).toHaveAttribute('title');
    expect(screen.queryByText('Tradfi')).not.toBeInTheDocument();
    expect(screen.queryByText('API_KEY_TRADE')).not.toBeInTheDocument();
    expect(screen.queryByText('HIGH_LEVERAGE')).not.toBeInTheDocument();

    // Open lead trader detail view
    await user.click(screen.getByRole('button', { name: /^穿透详情/ }));

    // Back link uses natural Simplified Chinese and never shows literal "← 项目的列表"
    const backBtn = await screen.findByRole('button', { name: '← 返回带单列表' });
    expect(backBtn).toBeInTheDocument();
    expect(backBtn).toHaveAttribute('data-testid', 'ct-back-to-list');
    expect(screen.queryByRole('button', { name: '← 项目的列表' })).not.toBeInTheDocument();

    // Detail tags are mapped consistently, deduplicated across EN/CN aliases & whitespace, and preserve Chinese tags
    expect(screen.getAllByText('高杠杆风险')).toHaveLength(1);
    expect(screen.getByText('高杠杆风险')).toHaveStyle({ color: 'var(--color-Sell)' });
    expect(screen.getAllByText('高韧性/抗回撤')).toHaveLength(1);
    expect(screen.getByText('高韧性/抗回撤')).toHaveAttribute('title');
    expect(screen.getAllByText('大额资金带单')).toHaveLength(1);
    expect(screen.getByText('大额资金带单')).toHaveAttribute('title');
    expect(screen.getByText('传统金融合约')).toHaveAttribute('title');
    const medLev = screen.getByText('10x-20x 杠杆');
    expect(medLev).toHaveAttribute('title');
    expect(medLev).toHaveStyle({ color: 'var(--color-PrimaryYellow)' });
    expect(screen.getByText('绩优带单')).toHaveAttribute('title');
    expect(screen.getByText('盈利达人')).toHaveAttribute('title');
    expect(screen.getAllByText('API 实盘')).toHaveLength(1);
    expect(screen.getAllByText('趋势波段')).toHaveLength(1);

    expect(screen.queryByText('High leverage')).not.toBeInTheDocument();
    expect(screen.queryByText('Most Resilient')).not.toBeInTheDocument();
    expect(screen.queryByText('Whale Manager')).not.toBeInTheDocument();
    expect(screen.queryByText('TradFi')).not.toBeInTheDocument();

    // Clicking the back button returns to the lobby
    await user.click(backBtn);
    await waitFor(() => {
      expect(screen.getByText('热门带单员直达穿透')).toBeInTheDocument();
    });
  }, 15000);

  it('deduplicates redundant penetration/public tags against LeadTraderDetailView primary status badge (#471)', () => {
    const snap = makeMockSnapshot(['隐藏仓位已穿透', '隐藏穿透', '公开实盘', 'VIP 1s 轮询']);
    snap.position_show = false;
    render(
      <LeadTraderDetailView
        snapshot={snap}
        timeRange="30D"
        onChangeTimeRange={vi.fn()}
        watchedRecord={undefined}
        onUpsertWatch={vi.fn()}
        onRemoveWatch={vi.fn()}
        onBack={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );
    expect(screen.getAllByText('隐藏穿透')).toHaveLength(1);
    expect(screen.queryByText('隐藏仓位已穿透')).not.toBeInTheDocument();
    expect(screen.queryByText('公开实盘')).not.toBeInTheDocument();
    expect(screen.getByText('VIP 1s 轮询')).toBeInTheDocument();
  });

  it('renders a consistent .ct-card-tags slot and .ct-card-bottom group on both tagged and untagged lobby cards (#189)', async () => {
    const taggedCard = { ...makeMockCard(['Tradfi', 'API_KEY_TRADE']), portfolio_id: '5108371059752839168', nickname: '带标签带单员' };
    const untaggedCard = { ...makeMockCard([]), portfolio_id: '5108371059752839169', nickname: '无标签带单员' };
    const bridge = {
      queryCopyLobby: vi.fn().mockResolvedValue({
        total: 2,
        items: [taggedCard, untaggedCard],
      }),
      getTraderSnapshot: vi.fn().mockResolvedValue(makeMockSnapshot([])),
      upsertWatchedTrader: vi.fn().mockResolvedValue([]),
      removeWatchedTrader: vi.fn().mockResolvedValue([]),
    } as unknown as BcmBridge;

    render(<CopyTradingHarness bridge={bridge} />);
    expect(await screen.findByText('带标签带单员')).toBeInTheDocument();
    expect(screen.getByText('无标签带单员')).toBeInTheDocument();

    const cards = Array.from(document.querySelectorAll('.ct-cards-grid .ct-card'));
    expect(cards).toHaveLength(2);

    const [firstTags, secondTags] = cards.map((c) => c.querySelector('.ct-card-tags'));
    expect(firstTags).not.toBeNull();
    expect(secondTags).not.toBeNull();
    expect(firstTags?.querySelectorAll('.micro-badge').length).toBe(2);
    expect(firstTags).not.toHaveAttribute('aria-hidden');
    expect(secondTags?.querySelectorAll('.micro-badge').length).toBe(0);
    expect(secondTags).toHaveAttribute('aria-hidden', 'true');

    for (const card of cards) {
      const bottom = card.querySelector('.ct-card-bottom');
      expect(bottom).not.toBeNull();
      expect(bottom?.textContent).toContain('收益率 (30天)');
      expect(bottom?.textContent).toContain('资产规模');
      expect(bottom?.querySelector('.ct-card-actions')).not.toBeNull();
    }
  });

  it('uses CSS theme tokens (var(--color-Buy) / var(--color-PrimaryYellow)) for lobby sparkline, detail ROI curve, and donut chart (#156)', async () => {
    const user = userEvent.setup();
    const detailSnap = makeMockSnapshot([]);
    detailSnap.coin_preferences = [
      { asset: 'BTC', ratio_pct: 50 },
      { asset: 'ETH', ratio_pct: 30 },
      { asset: 'SOL', ratio_pct: 20 },
    ];
    const bridge = {
      queryCopyLobby: vi.fn().mockResolvedValue({
        total: 1,
        items: [makeMockCard([])],
      }),
      getTraderSnapshot: vi.fn().mockResolvedValue(detailSnap),
      upsertWatchedTrader: vi.fn().mockResolvedValue([]),
      removeWatchedTrader: vi.fn().mockResolvedValue([]),
    } as unknown as BcmBridge;

    const { container } = render(<CopyTradingHarness bridge={bridge} />);
    await screen.findByText('小杰瑞jerry');

    const lobbySparkLine = container.querySelector('.ct-card svg line[stroke-width="1.8"]');
    expect(lobbySparkLine?.getAttribute('stroke')).toBe('var(--color-Buy)');

    await user.click(screen.getByRole('button', { name: /^穿透详情/ }));
    await screen.findByRole('button', { name: '← 返回带单列表' });

    const roiLine = container.querySelector('svg[viewBox="0 0 720 216"] line[stroke-width="2.2"]');
    expect(roiLine?.getAttribute('stroke')).toBe('var(--color-Buy)');

    const donutCircles = Array.from(
      container.querySelectorAll('svg[viewBox="0 0 42 42"] circle[stroke]'),
    );
    const donutStrokes = donutCircles.map((c) => c.getAttribute('stroke'));
    expect(donutStrokes).toContain('var(--color-PrimaryYellow)');
    expect(donutStrokes).toContain('var(--color-Buy)');
    expect(donutStrokes).not.toContain('#FCD535');
    expect(donutStrokes).not.toContain('#2EBD85');

    // DualZoneRoiChart hides redundant "0%" label when minVal === 0 to prevent overlap with "0.0%" (#296)
    const roiTexts = Array.from(
      container.querySelectorAll('svg[viewBox="0 0 720 216"] text'),
    ).map((el) => el.textContent?.trim());
    expect(roiTexts).toContain('0.0%');
    expect(roiTexts).not.toContain('0%');
  });

  it('omits overlapping 0% axis label when zero line sits within 14px of minVal (-4.2%) or maxVal (#262)', async () => {
    const user = userEvent.setup();
    const detailSnap = makeMockSnapshot([]);
    detailSnap.roi_curve = [
      { timestamp_ms: 1, value: -4.2 },
      { timestamp_ms: 2, value: 42.0 },
      { timestamp_ms: 3, value: 186.42 },
    ];
    const bridge = {
      queryCopyLobby: vi.fn().mockResolvedValue({
        total: 1,
        items: [makeMockCard([])],
      }),
      getTraderSnapshot: vi.fn().mockResolvedValue(detailSnap),
      upsertWatchedTrader: vi.fn().mockResolvedValue([]),
      removeWatchedTrader: vi.fn().mockResolvedValue([]),
    } as unknown as BcmBridge;

    const { container } = render(<CopyTradingHarness bridge={bridge} />);
    await screen.findByText('小杰瑞jerry');
    await user.click(screen.getByRole('button', { name: /^穿透详情/ }));
    await screen.findByRole('button', { name: '← 返回带单列表' });

    const svg = container.querySelector('svg[viewBox="0 0 720 216"]');
    expect(svg).not.toBeNull();
    const texts = Array.from(svg!.querySelectorAll('text')).map((el) => ({
      label: el.textContent?.trim(),
      y: Number(el.getAttribute('y') ?? '0'),
    }));
    const minLabel = texts.find((t) => t.label === '-4.2%');
    const maxLabel = texts.find((t) => t.label === '186.4%');
    const zeroLabel = texts.find((t) => t.label === '0%');
    expect(minLabel).toBeDefined();
    expect(maxLabel).toBeDefined();
    if (zeroLabel) {
      expect(Math.abs(zeroLabel.y - minLabel!.y)).toBeGreaterThanOrEqual(14);
      expect(Math.abs(zeroLabel.y - maxLabel!.y)).toBeGreaterThanOrEqual(14);
    }
  });
});

describe('Copy-Trading sub-cent precision, negative-zero, and ∞ leverage parity (#292)', () => {
  it('preserves low-price coin precision, tiny quantities, and normalizes -0.00 in LeadTraderDetailView (#292)', async () => {
    const user = userEvent.setup();
    const snap = makeMockSnapshot([]);
    snap.pnl_30d = -0.001;
    snap.copier_pnl_usdt = -0.002;
    snap.roi_30d = -0.001;
    snap.positions = [
      {
        symbol: '1000PEPEUSDT',
        side: 'Long',
        qty: 125000,
        entry_price: 0.0085123,
        mark_price: 0.0086234,
        unrealized_pnl: -0.001,
        roe_pct: -0.001,
        leverage: 10,
        leverage_inferred: false,
        is_hidden_penetrated: false,
      },
      {
        symbol: 'BTCUSDT',
        side: 'Long',
        qty: 0.0004,
        entry_price: 96420.5,
        mark_price: 96450.1,
        unrealized_pnl: 0.0118,
        roe_pct: 0.01,
        leverage: 20,
        leverage_inferred: false,
        is_hidden_penetrated: false,
      },
    ];
    snap.timeline = [
      {
        id: 'tl-1',
        symbol: 'BONKUSDT',
        side: 'Long',
        action: 'OpenEntry',
        total_qty: 0.0004,
        avg_price: 0.0000123,
        qty_before: 0,
        qty_after: 0.0004,
        avg_cost_after: 0.0000123,
        realized_pnl: 0,
        fill_count: 1,
        start_time_ms: 1796425000000,
        end_time_ms: 1796425000000,
      },
    ];
    snap.position_history = [
      {
        symbol: 'BONKUSDT',
        side: 'Long',
        status: 'All Closed',
        leverage: 5,
        avg_cost: 0.0000123,
        avg_close_price: 0.0000145,
        closing_pnl: -0.001,
        max_open_interest: 1000,
        closed_volume: 1000,
        opened_ms: 1796400000000,
        closed_ms: 1796410000000,
        update_time_ms: 1796410000000,
      },
    ];
    snap.recent_orders = [
      {
        symbol: '1000PEPEUSDT',
        side: 'BUY',
        position_side: 'LONG',
        executed_qty: 0.00005,
        avg_price: 0.0085123,
        total_pnl: -0.001,
        order_time_ms: 1796425000000,
        order_update_time_ms: 1796425000000,
      },
    ];

    const { container } = render(
      <LeadTraderDetailView
        snapshot={snap}
        timeRange="30D"
        onChangeTimeRange={vi.fn()}
        watchedRecord={undefined}
        onUpsertWatch={vi.fn()}
        onRemoveWatch={vi.fn()}
        onBack={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    expect(screen.getByText('0.0085123')).toBeInTheDocument();
    expect(screen.getByText('0.0086234')).toBeInTheDocument();
    expect(screen.getByText('+0.0004')).toBeInTheDocument();
    expect(container.textContent).not.toContain('-0.00');

    await user.click(screen.getByRole('tab', { name: /操作时间线/ }));
    expect((await screen.findAllByText(/0\.00001230/)).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/成交数量 0\.0004/)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /仓位历史记录/ }));
    expect(await screen.findByText('0.00001230')).toBeInTheDocument();
    expect(screen.getByText('0.00001450')).toBeInTheDocument();
    expect(container.textContent).not.toContain('-0.00');

    await user.click(screen.getByRole('tab', { name: /最新操作记录/ }));
    expect(await screen.findByText('0.00005')).toBeInTheDocument();
    expect(screen.getByText('0.0085123')).toBeInTheDocument();
    expect(container.textContent).not.toContain('-0.00');
  });

  it('shows red 纯浮盈 (∞) / 高危 (∞) in CopyTradingView watched table matching LeadTraderDetailView (#292)', async () => {
    const user = userEvent.setup();
    const snap = makeMockSnapshot([]);
    snap.positions = [
      {
        symbol: 'BTCUSDT',
        side: 'Long',
        qty: 0.5,
        entry_price: 90000,
        mark_price: 92000,
        unrealized_pnl: 1000,
        roe_pct: 10,
        leverage: 10,
        leverage_inferred: false,
        is_hidden_penetrated: false,
      },
    ];
    snap.leverage_summary = {
      static_wallet_usdt: 0,
      dynamic_equity_usdt: 0,
      total_notional_usdt: 46000,
      total_unrealized_pnl_usdt: 1000,
      nominal_leverage: null,
      effective_leverage: null,
    };

    const bridge = makeCopyBridge([], []);
    render(
      <CopyTradingView
        bridge={bridge}
        watched={[
          {
            portfolio_id: snap.portfolio_id,
            nickname: snap.nickname,
            avatar_url: null,
            tier: 'VipSubSecond',
            alerts_enabled: true,
            phone_call_enabled: false,
            added_at_ms: 1796400000000,
          },
        ]}
        cachedSnapshots={{ [snap.portfolio_id]: snap }}
        onRefreshWatched={vi.fn()}
        onCacheSnapshot={vi.fn()}
        onSelectTraderForFutures={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole('tab', { name: /我的监控/ }));
    const row = screen.getByRole('row', { name: new RegExp(snap.nickname) });
    expect(within(row).getByText(/纯浮盈 \(∞\)/)).toBeInTheDocument();
    const effEl = within(row).getByText(/高危 \(∞\)/);
    expect(effEl).toHaveStyle({ color: 'var(--color-Sell)' });
  });

  it('right-aligns numeric columns (.num-col) in LeadTraderDetailView positions, position_history, and orders tables (#295)', async () => {
    const user = userEvent.setup();
    const snap = makeMockSnapshot([]);
    snap.positions = [
      {
        symbol: 'BTCUSDT',
        side: 'Long',
        qty: 0.5,
        entry_price: 90000,
        mark_price: 92000,
        unrealized_pnl: 1000,
        roe_pct: 10,
        leverage: 10,
        leverage_inferred: false,
        is_hidden_penetrated: false,
      },
    ];
    snap.position_history = [
      {
        symbol: 'ETHUSDT',
        side: 'Long',
        leverage: 5,
        avg_cost: 3200,
        avg_close_price: 3300,
        closing_pnl: 500,
        status: 'Closed',
        opened_ms: 1796400000000,
        closed_ms: 1796405000000,
        max_open_interest: 10,
        closed_volume: 10,
        update_time_ms: 1796405000000,
      },
    ];
    snap.recent_orders = [
      {
        symbol: 'SOLUSDT',
        side: 'BUY',
        position_side: 'LONG',
        executed_qty: 10,
        avg_price: 180,
        total_pnl: 120,
        order_time_ms: 1796400000000,
        order_update_time_ms: 1796400000000,
      },
    ];

    const { container } = render(
      <LeadTraderDetailView
        snapshot={snap}
        watchedRecord={undefined}
        timeRange="7D"
        onChangeTimeRange={vi.fn()}
        onBack={vi.fn()}
        onUpsertWatch={vi.fn().mockResolvedValue(undefined)}
        onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    const posHeaders = Array.from(container.querySelectorAll('table.bn-tbl thead th'));
    for (const idx of [2, 3, 4, 5, 6]) {
      expect(posHeaders[idx]).toHaveClass('num-col');
    }

    await user.click(screen.getByRole('tab', { name: /仓位历史记录/ }));
    const histHeaders = Array.from(container.querySelectorAll('table.bn-tbl thead th'));
    for (const idx of [2, 3, 4, 5]) {
      expect(histHeaders[idx]).toHaveClass('num-col');
    }

    await user.click(screen.getByRole('tab', { name: /最新操作记录/ }));
    const ordHeaders = Array.from(container.querySelectorAll('table.bn-tbl thead th'));
    for (const idx of [3, 4, 5]) {
      expect(ordHeaders[idx]).toHaveClass('num-col');
    }
  }, 15000);
});
