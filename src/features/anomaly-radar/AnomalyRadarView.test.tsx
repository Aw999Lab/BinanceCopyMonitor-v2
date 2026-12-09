import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import type { AnomalyRuleConfig, BcmBridge, DerivativesOverview } from '../../bridge/types';
import { AnomalyRadarView } from './AnomalyRadarView';

const DEFAULT_RULE_CONFIG: AnomalyRuleConfig = {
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

function makeOverview(overrides: Partial<DerivativesOverview> = {}): DerivativesOverview {
  const startMs = new Date(2026, 11, 8, 10, 0, 0).getTime();
  return {
    symbol: 'BTCUSDT',
    period: '5m',
    mark_price: 96_000,
    index_price: 95_990,
    funding_rate_pct: 0.01,
    funding_interval_hours: 8,
    annualized_pct: 10.95,
    next_funding_time_ms: startMs + 8 * 3_600_000,
    current_oi_usdt: 20_200_000_000,
    oi_change_5m_pct: 0.45,
    oi_change_1h_pct: 1.8,
    top_trader_long_pct: 60,
    top_trader_short_pct: 40,
    top_trader_ls_ratio: 1.5,
    taker_buy_pct: 55,
    taker_sell_pct: 45,
    taker_bs_ratio: 1.22,
    liq_long_1h_usdt: 0,
    liq_short_1h_usdt: 0,
    oi_series: [
      { timestamp_ms: startMs, open_interest_qty: 197_916, open_interest_usdt: 19_000_000_000, change_pct: 0 },
      { timestamp_ms: startMs + 3_600_000, open_interest_qty: 204_166, open_interest_usdt: 19_600_000_000, change_pct: 3.16 },
      { timestamp_ms: startMs + 7_200_000, open_interest_qty: 210_416, open_interest_usdt: 20_200_000_000, change_pct: 3.06 },
    ],
    top_ls_series: [],
    taker_vol_series: [],
    liquidation_bands: [],
    funding_top_positive: [],
    funding_top_negative: [],
    recent_liquidations: [],
    coinglass_api_enhanced: false,
    fetched_at_ms: startMs + 7_200_000,
    ...overrides,
  };
}

function makeBridge(overview: DerivativesOverview): BcmBridge {
  return {
    ...defaultBridge,
    getDerivativesOverview: vi.fn().mockResolvedValue(overview),
    onDerivativesOverviewUpdated: vi.fn().mockResolvedValue(() => {}),
  };
}

function renderRadar(overview: DerivativesOverview) {
  const bridge = makeBridge(overview);
  return render(
    <AnomalyRadarView
      bridge={bridge}
      activeSymbol={overview.symbol}
      elfItems={[]}
      liveLiqs={[]}
      rules={[]}
      ruleConfig={DEFAULT_RULE_CONFIG}
      voicePhoneEnabled={false}
      onOpenSettingsDrawer={vi.fn()}
      onRefreshRules={vi.fn()}
      onRefreshConfig={vi.fn()}
      initialBtcOverview={overview.symbol === 'BTCUSDT' ? overview : null}
    />,
  );
}

describe('AnomalyRadarView OI trend scales & 1H liquidation scope (#139)', () => {
  it('renders OI Y-axis max/mid/min ticks, time span, interval %/$ delta, and interactive hover tooltip', async () => {
    const overview = makeOverview();
    renderRadar(overview);

    // Y-axis ticks for 19.00B -> 19.60B -> 20.20B inside OI trend card
    const oiHeading = await screen.findByText('合约持仓量 (OI) 趋势 (5m)');
    const oiCard = oiHeading.closest('.ar-card') as HTMLElement;
    expect(within(oiCard).getAllByText('$20.20B').length).toBeGreaterThanOrEqual(2);
    expect(within(oiCard).getByText('$19.60B')).toBeInTheDocument();
    expect(within(oiCard).getByText('$19.00B')).toBeInTheDocument();

    // Time span + X-axis endpoints (10:00 -> 11:00 -> 12:00)
    expect(screen.getByText('近 2h')).toBeInTheDocument();
    expect(screen.getByText('10:00')).toBeInTheDocument();
    expect(screen.getByText('11:00')).toBeInTheDocument();
    expect(screen.getByText('12:00')).toBeInTheDocument();

    // Interval change percentage and dollar delta
    expect(screen.getByText(/\+6\.32%/)).toBeInTheDocument();
    expect(screen.getByText(/\+\$1\.20B/)).toBeInTheDocument();

    // Hovering middle point shows interactive tooltip and mouseLeave hides it
    const chartRegion = screen.getByLabelText('合约持仓量 (OI) 趋势图');
    vi.spyOn(chartRegion, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 300,
      height: 112,
      right: 300,
      bottom: 112,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.mouseMove(chartRegion, { clientX: 150, clientY: 56 });
    const tooltip = screen.getByRole('status');
    expect(tooltip).toHaveTextContent('11:00');
    expect(tooltip).toHaveTextContent('$19.60B');
    expect(tooltip).toHaveTextContent('+3.16%');

    fireEvent.mouseLeave(chartRegion);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('formats negative OI interval changes with leading minus sign (-$...) and higher precision when spread is narrow', async () => {
    const startMs = new Date(2026, 11, 8, 14, 0, 0).getTime();
    const overview = makeOverview({
      current_oi_usdt: 19_311_000_000,
      oi_series: [
        { timestamp_ms: startMs, open_interest_qty: 201_770, open_interest_usdt: 19_370_000_000, change_pct: 0 },
        { timestamp_ms: startMs + 300_000, open_interest_qty: 201_156, open_interest_usdt: 19_311_000_000, change_pct: -0.3 },
      ],
    });
    renderRadar(overview);

    expect(await screen.findByText(/-0\.30%/)).toBeInTheDocument();
    expect(screen.getByText(/-\$59\.00M/)).toBeInTheDocument();
    const oiHeading = screen.getByText('合约持仓量 (OI) 趋势 (5m)');
    const oiCard = oiHeading.closest('.ar-card') as HTMLElement;
    expect(within(oiCard).getByText('$19.37B')).toBeInTheDocument();
    expect(within(oiCard).getByText('$19.34B')).toBeInTheDocument();
    expect(within(oiCard).getAllByText('$19.31B').length).toBeGreaterThanOrEqual(2);
  });

  it('clearly labels 1H long/short liquidation cards as live-since-launch when unenhanced and CG-enhanced when enabled', async () => {
    const user = userEvent.setup();
    const unenhanced = makeOverview({
      liq_long_1h_usdt: 0,
      liq_short_1h_usdt: 0,
      coinglass_api_enhanced: false,
    });
    const { unmount } = renderRadar(unenhanced);

    const liveLabels = await screen.findAllByText(/启动后实时累计/);
    expect(liveLabels).toHaveLength(2);

    const longTipBtn = screen.getByRole('button', { name: '解释：1H 多单强平爆仓' });
    const shortTipBtn = screen.getByRole('button', { name: '解释：1H 空单强平爆仓' });
    await user.click(longTipBtn);
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('!forceOrder@arr');
    expect(tip).toHaveTextContent('CoinGlass API Key');

    await user.click(shortTipBtn);
    const tip2 = await screen.findByRole('tooltip');
    expect(tip2).toHaveTextContent('!forceOrder@arr');

    unmount();

    const enhanced = makeOverview({
      liq_long_1h_usdt: 1_250_000,
      liq_short_1h_usdt: 2_800_000,
      coinglass_api_enhanced: true,
    });
    renderRadar(enhanced);
    expect(await screen.findAllByText('CG增强')).toHaveLength(2);
    expect(screen.getAllByText(/全网 1H 汇总/)).toHaveLength(2);
  });
});

describe('AnomalyRadarView KPI HelpTips & symbol linkage (#206, #207)', () => {
  it('provides ? HelpTip jargon & methodology tooltips for all 6 KPI cards and liquidation magnet wall (#207)', async () => {
    const user = userEvent.setup();
    const overview = makeOverview();
    renderRadar(overview);

    await screen.findByText('BTCUSDT 合约持仓量 (OI)');

    const oiTipBtn = screen.getByRole('button', { name: '解释：合约持仓量 (OI)' });
    await user.click(oiTipBtn);
    const oiTip = await screen.findByRole('tooltip');
    expect(oiTip).toHaveTextContent(/增仓|减仓/);

    const fundingTipBtn = screen.getByRole('button', { name: '解释：实时资金费率 / 年化' });
    await user.click(fundingTipBtn);
    const fundingTip = await screen.findByRole('tooltip');
    expect(fundingTip).toHaveTextContent(/多头.*空头|付费/);

    const lsTipBtn = screen.getByRole('button', { name: '解释：大户持仓多空比' });
    await user.click(lsTipBtn);
    const lsTip = await screen.findByRole('tooltip');
    expect(lsTip).toHaveTextContent(/持仓量/);
    expect(lsTip).toHaveTextContent(/topLongShortPositionRatio|账户/);

    const takerTipBtn = screen.getByRole('button', { name: '解释：主动吃单买卖比' });
    await user.click(takerTipBtn);
    const takerTip = await screen.findByRole('tooltip');
    expect(takerTip).toHaveTextContent(/Taker|主动买入/);

    const magnetTipBtn = screen.getByRole('button', { name: '解释：清算密集磁吸墙' });
    await user.click(magnetTipBtn);
    const magnetTip = await screen.findByRole('tooltip');
    expect(magnetTip).toHaveTextContent(/强平|磁吸|10x/);
  });

  it('allows clicking elf anomaly cards, funding leaderboard rows, and liquidation tape symbols to switch radar or jump to Futures K-line (#206)', async () => {
    const user = userEvent.setup();
    const overview = makeOverview({
      funding_top_positive: [
        {
          symbol: 'KOMAUSDT',
          mark_price: 0.0425,
          index_price: 0.0424,
          funding_rate_pct: 0.185,
          annualized_pct: 405.15,
          funding_interval_hours: 4,
          next_funding_time_ms: Date.now() + 3_600_000,
        },
      ],
      funding_top_negative: [
        {
          symbol: 'NATGASUSDT',
          mark_price: 3.415,
          index_price: 3.412,
          funding_rate_pct: -0.5,
          annualized_pct: -1095.0,
          funding_interval_hours: 4,
          next_funding_time_ms: Date.now() + 3_600_000,
        },
      ],
      recent_liquidations: [
        {
          symbol: 'BNBUSDT',
          side: 'SELL',
          price: 620.5,
          qty: 100,
          notional_usdt: 62050,
          timestamp_ms: Date.now(),
        },
      ],
    });
    const bridge = makeBridge(overview);
    const onChangeSymbol = vi.fn();
    const onJumpToFuturesChart = vi.fn();

    render(
      <AnomalyRadarView
        bridge={bridge}
        activeSymbol="BTCUSDT"
        onChangeSymbol={onChangeSymbol}
        onJumpToFuturesChart={onJumpToFuturesChart}
        elfItems={[
          {
            id: 'elf-wif-1',
            kind: 'StageExtreme',
            symbol: 'WIFUSDT',
            is_bullish: false,
            headline: '[短线精灵] WIFUSDT 跌破 24H 阶段新低',
            detail: '最新成交价 0.3120',
            price: 0.312,
            delta_pct: null,
            notional_usdt: null,
            phone_triggered: false,
            timestamp_ms: Date.now(),
          },
        ]}
        liveLiqs={[]}
        rules={[]}
        ruleConfig={DEFAULT_RULE_CONFIG}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
        initialBtcOverview={overview}
      />,
    );

    await screen.findByText('BTCUSDT 合约持仓量 (OI)');

    // 1) Clicking Elf feed card symbol button switches left radar to WIFUSDT
    const wifSwitchBtn = screen.getByRole('button', { name: '切换雷达至 WIFUSDT' });
    await user.click(wifSwitchBtn);
    expect(onChangeSymbol).toHaveBeenCalledWith('WIFUSDT');

    // 2) Clicking K-line jump button on Elf feed card jumps directly to Futures K-line without switching radar
    const wifJumpBtn = screen.getByRole('button', { name: '查看 WIFUSDT 合约K线' });
    await user.click(wifJumpBtn);
    expect(onJumpToFuturesChart).toHaveBeenCalledWith('WIFUSDT');

    // 3) Clicking funding leaderboard symbol switches radar; clicking K-line button jumps to Futures K-line
    const komaSwitchBtn = screen.getByRole('button', { name: '切换雷达至 KOMAUSDT' });
    await user.click(komaSwitchBtn);
    expect(onChangeSymbol).toHaveBeenCalledWith('KOMAUSDT');

    const natgasJumpBtn = screen.getByRole('button', { name: '查看 NATGASUSDT 合约K线' });
    await user.click(natgasJumpBtn);
    expect(onJumpToFuturesChart).toHaveBeenCalledWith('NATGASUSDT');

    // 4) Clicking liquidation tape symbol switches radar & K-line button jumps
    const bnbSwitchBtn = screen.getByRole('button', { name: '切换雷达至 BNBUSDT' });
    await user.click(bnbSwitchBtn);
    expect(onChangeSymbol).toHaveBeenCalledWith('BNBUSDT');

    const bnbJumpBtn = screen.getByRole('button', { name: '查看 BNBUSDT 合约K线' });
    await user.click(bnbJumpBtn);
    expect(onJumpToFuturesChart).toHaveBeenCalledWith('BNBUSDT');
  });
});
