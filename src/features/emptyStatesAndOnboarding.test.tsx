import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../bridge/client';
import type {
  AnomalyRuleConfig,
  BcmBridge,
  TraderFullSnapshot,
} from '../bridge/types';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { LeadTraderDetailView } from './copy-trading/LeadTraderDetailView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { AutoStrategyView } from './strategy/AutoStrategyView';

const DEFAULT_ANOMALY_CFG: AnomalyRuleConfig = {
  rapid_move_1m_pct: 2.2,
  rapid_move_5m_pct: 4.0,
  volume_surge_mult: 3.5,
  whale_trade_usdt: 500_000,
  single_liq_usdt: 200_000,
  cascade_liq_60s_usdt: 500_000,
  extreme_funding_pct: 0.1,
  oi_surge_5m_pct: 3.0,
  symbol_cooldown_secs: 300,
  phone_on_rapid_move: false,
  phone_on_liquidation_cascade: false,
  phone_on_oi_funding: false,
};

function makeEmptySnapshot(): TraderFullSnapshot {
  return {
    portfolio_id: '5108371059752839168',
    nickname: '测试新手带单员',
    avatar_url: null,
    status: 'Active',
    position_show: false,
    time_range: '30D',
    current_copy_count: 10,
    max_copy_count: 100,
    total_copy_count: 20,
    close_lead_count: 0,
    aum_usdt: 10_000,
    copy_aum_usdt: 5_000,
    margin_balance_usdt: 8_000,
    copier_pnl_usdt: 120,
    profit_sharing_rate: 10,
    min_copy_usdt: 100,
    roi_30d: 12.5,
    pnl_30d: 1_000,
    mdd_30d: 4.2,
    win_rate_30d: 60.0,
    sharp_ratio: 1.5,
    win_orders: 3,
    total_orders: 5,
    tags: [],
    roi_curve: [],
    coin_preferences: [],
    leverage_summary: {
      static_wallet_usdt: 8_000,
      dynamic_equity_usdt: 8_000,
      total_notional_usdt: 0,
      total_unrealized_pnl_usdt: 0,
      nominal_leverage: 0,
      effective_leverage: 0,
    },
    positions: [],
    timeline: [],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: 1796450900000,
  };
}

describe('Issue #302 empty states and beginner onboarding', () => {
  it('renders clear guidance in personal_compare without trader and triggers onNavigateData from 市场异动 empty state', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const snap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
    const ov = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    const onNavigateData = vi.fn();

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue(snap),
      subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
      getDerivativesOverview: vi.fn().mockResolvedValue(ov),
      onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
      onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    };

    render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={{ ...baseSettings, personal_readonly_api_enabled: true }}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        tickMap={{}}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={ov}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="personal_compare"
        onChangeBottomTab={vi.fn()}
        onNavigateData={onNavigateData}
        onNavigateCopy={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    expect(
      await screen.findByText(/尚未选定对标带单员：请先在「跟单交易」将带单员加入监控/),
    ).toBeInTheDocument();

    expect(screen.getByText(/默认触发条件：1m 急涨跌/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '配置异动阈值 / 设点位闹钟' }));
    expect(onNavigateData).toHaveBeenCalledWith('BTCUSDT', 'rules');
  }, 15000);

  it('extracts Portfolio ID from pasted Binance profile URL and offers one-click lobby jump in 我的监控 (0)', async () => {
    const user = userEvent.setup();
    const lobby = await defaultBridge.queryCopyLobby({
      page_number: 1,
      page_size: 20,
      time_range: '30D',
      data_type: 'PNL',
      nickname: '',
      hide_full: false,
    });
    const detailSnap = makeEmptySnapshot();
    const getTraderSnapshot = vi.fn().mockResolvedValue(detailSnap);

    const bridge: BcmBridge = {
      ...defaultBridge,
      queryCopyLobby: vi.fn().mockResolvedValue(lobby),
      getTraderSnapshot,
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

    await user.click(await screen.findByRole('tab', { name: /我的监控/ }));
    expect(screen.getByText(/尚未添加监控带单员/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '去公域榜单挑选' }));

    const searchBox = await screen.findByPlaceholderText(
      /搜索交易员昵称或粘贴带单主页链接或 ID/,
    );
    await user.click(searchBox);
    await user.paste(
      'https://www.binance.com/zh-CN/copy-trading/lead-details/5108371059752839168',
    );
    const directBtn = await screen.findByRole('button', { name: '直达穿透' });
    await user.click(directBtn);

    await waitFor(() => {
      expect(getTraderSnapshot).toHaveBeenCalledWith('5108371059752839168', '30D');
    });
  }, 15000);

  it('renders empty state placeholders in LeadTraderDetailView for asset preferences, position history, and recent orders', async () => {
    const user = userEvent.setup();
    const emptySnap = makeEmptySnapshot();

    render(
      <LeadTraderDetailView
        snapshot={emptySnap}
        timeRange="30D"
        onChangeTimeRange={vi.fn()}
        watchedRecord={undefined}
        onUpsertWatch={vi.fn().mockResolvedValue(undefined)}
        onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
        onBack={vi.fn()}
        onJumpToFuturesChart={vi.fn()}
      />,
    );

    expect(screen.getByText('暂无 30 天 成交资产偏好分布数据')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /仓位历史记录/ }));
    expect(screen.getByText(/暂无近期历史仓位记录/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /最新操作记录/ }));
    expect(screen.getByText('暂无最新公开成交记录')).toBeInTheDocument();
  }, 15000);

  it('renders clear magnet wall fallback when overview is null in AnomalyRadarView', async () => {
    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview: vi.fn().mockRejectedValue(new Error('network timeout')),
    };

    render(
      <AnomalyRadarView
        bridge={bridge}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        elfItems={[]}
        liveLiqs={[]}
        ruleConfig={DEFAULT_ANOMALY_CFG}
        rules={[]}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
      />,
    );

    expect(
      await screen.findByText(/暂无 BTCUSDT 清算磁吸估算数据/),
    ).toBeInTheDocument();
  });

  it('shows 1-2-3 quickstart and 1000 U zero-real-money simulation badge in AutoStrategyView', async () => {
    const baseState = await defaultBridge.getStrategyState();
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(baseState),
      getSecretStatus: vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus()),
    };

    render(<AutoStrategyView bridge={bridge} />);

    expect(
      await screen.findByText('默认 1,000 U 本地虚拟盘 · 免 API · 零真金风险'),
    ).toBeInTheDocument();
    expect(screen.getByText(/新手 3 步试用/)).toBeInTheDocument();
  });
});
