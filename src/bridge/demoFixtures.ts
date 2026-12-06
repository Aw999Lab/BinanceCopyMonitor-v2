import type {
  DerivativesOverview,
  ElfAnomalyItem,
  FuturesMarketSnapshot,
  LiquidationOrderTick,
  LobbyPage,
  LobbyTraderCard,
  PriceAlertRule,
  SparklinePoint,
  SquareCommentsPage,
  SquareFeedPage,
  SquarePost,
  StoredAlertRecord,
  TickerTick,
  TraderFullSnapshot,
  WatchedSquareCreatorRecord,
  WatchedTraderRecord,
} from './types';

const BASE_NOW = 1_796_520_000_000;

export const DEMO_TICKS: TickerTick[] = [
  {
    symbol: 'BTCUSDT',
    last_price: 96420.5,
    open_price: 92995.0,
    high_price: 96880.0,
    low_price: 92810.0,
    quote_volume: 2_485_000_000,
    event_time_ms: BASE_NOW,
  },
  {
    symbol: 'ETHUSDT',
    last_price: 3620.25,
    open_price: 3498.0,
    high_price: 3668.0,
    low_price: 3472.5,
    quote_volume: 1_120_000_000,
    event_time_ms: BASE_NOW,
  },
  {
    symbol: 'SOLUSDT',
    last_price: 215.4,
    open_price: 204.8,
    high_price: 218.6,
    low_price: 202.1,
    quote_volume: 640_000_000,
    event_time_ms: BASE_NOW,
  },
  {
    symbol: 'BNBUSDT',
    last_price: 668.5,
    open_price: 655.9,
    high_price: 674.0,
    low_price: 651.2,
    quote_volume: 295_000_000,
    event_time_ms: BASE_NOW,
  },
  {
    symbol: 'DOGEUSDT',
    last_price: 0.4182,
    open_price: 0.4261,
    high_price: 0.4315,
    low_price: 0.4095,
    quote_volume: 510_000_000,
    event_time_ms: BASE_NOW,
  },
  {
    symbol: 'XRPUSDT',
    last_price: 2.482,
    open_price: 2.372,
    high_price: 2.519,
    low_price: 2.341,
    quote_volume: 780_000_000,
    event_time_ms: BASE_NOW,
  },
  {
    symbol: 'SUIUSDT',
    last_price: 4.128,
    open_price: 3.867,
    high_price: 4.195,
    low_price: 3.82,
    quote_volume: 340_000_000,
    event_time_ms: BASE_NOW,
  },
];

function makeSparkline(values: number[]): SparklinePoint[] {
  return values.map((value, idx) => ({
    timestamp_ms: BASE_NOW - (values.length - idx) * 86_400_000,
    value,
  }));
}

export const DEMO_WATCHED_TRADERS: WatchedTraderRecord[] = [
  {
    portfolio_id: '5108371059752839168',
    nickname: '鎏渊',
    avatar_url: null,
    tier: 'VipSubSecond',
    alerts_enabled: true,
    phone_call_enabled: true,
    added_at_ms: BASE_NOW - 86_400_000 * 12,
  },
  {
    portfolio_id: '5075281354358777856',
    nickname: '熬鹰资本',
    avatar_url: null,
    tier: 'VipSubSecond',
    alerts_enabled: true,
    phone_call_enabled: true,
    added_at_ms: BASE_NOW - 86_400_000 * 9,
  },
  {
    portfolio_id: '5220353268400908033',
    nickname: '首席操盘手',
    avatar_url: null,
    tier: 'StandardSilent',
    alerts_enabled: true,
    phone_call_enabled: false,
    added_at_ms: BASE_NOW - 86_400_000 * 5,
  },
];

export const DEMO_LOBBY_CARDS: LobbyTraderCard[] = [
  {
    portfolio_id: '5108371059752839168',
    nickname: '鎏渊',
    avatar_url: null,
    current_copy_count: 1000,
    max_copy_count: 1000,
    roi: 186.42,
    pnl: 428_650.8,
    aum: 2_860_000,
    mdd: 8.45,
    win_rate: 78.6,
    sharp_ratio: 3.42,
    tags: ['隐藏仓位已穿透', 'VIP 1s 轮询', '趋势波段'],
    sparkline: makeSparkline([-4.2, -1.5, 6.8, 14.2, 11.9, 24.5, 38.0, 52.4, 48.1, 74.6, 102.3, 134.8, 159.2, 186.42]),
  },
  {
    portfolio_id: '5075281354358777856',
    nickname: '熬鹰资本',
    avatar_url: null,
    current_copy_count: 856,
    max_copy_count: 1000,
    roi: 142.18,
    pnl: 319_420.0,
    aum: 1_945_000,
    mdd: 11.2,
    win_rate: 82.4,
    sharp_ratio: 2.95,
    tags: ['均值回归', '高频接针', 'VIP 1s 轮询'],
    sparkline: makeSparkline([2.1, 8.4, 5.2, 19.6, 31.0, 28.4, 46.2, 63.5, 79.1, 94.0, 112.6, 128.4, 135.0, 142.18]),
  },
  {
    portfolio_id: '5220353268400908033',
    nickname: '首席操盘手',
    avatar_url: null,
    current_copy_count: 642,
    max_copy_count: 800,
    roi: 94.65,
    pnl: 186_230.5,
    aum: 1_320_000,
    mdd: 6.8,
    win_rate: 74.1,
    sharp_ratio: 2.68,
    tags: ['低回撤', '主流币专注'],
    sparkline: makeSparkline([-2.0, 1.4, 7.2, 12.8, 18.5, 22.1, 31.4, 39.8, 47.2, 58.6, 69.4, 78.2, 86.9, 94.65]),
  },
  {
    portfolio_id: '4794150057005208320',
    nickname: 'Btc星辰',
    avatar_url: null,
    current_copy_count: 518,
    max_copy_count: 700,
    roi: 68.34,
    pnl: 124_890.0,
    aum: 980_000,
    mdd: 9.6,
    win_rate: 71.5,
    sharp_ratio: 2.24,
    tags: ['BTC 专精', '严格止损'],
    sparkline: makeSparkline([1.2, -3.4, 4.8, 9.6, 15.2, 19.8, 24.5, 31.2, 29.4, 41.0, 49.8, 56.2, 62.7, 68.34]),
  },
];

export const DEMO_TRADER_SNAPSHOTS: Record<string, TraderFullSnapshot> = {
  '5108371059752839168': {
    portfolio_id: '5108371059752839168',
    nickname: '鎏渊',
    avatar_url: null,
    status: 'Active',
    position_show: false,
    time_range: '30D',
    current_copy_count: 1000,
    max_copy_count: 1000,
    total_copy_count: 4280,
    close_lead_count: 312,
    aum_usdt: 2_860_000,
    copy_aum_usdt: 2_695_000,
    margin_balance_usdt: 165_000,
    copier_pnl_usdt: 1_284_500,
    profit_sharing_rate: 10,
    min_copy_usdt: 100,
    roi_30d: 186.42,
    pnl_30d: 428_650.8,
    mdd_30d: 8.45,
    win_rate_30d: 78.6,
    sharp_ratio: 3.42,
    win_orders: 245,
    total_orders: 312,
    tags: ['隐藏仓位已穿透', 'VIP 1s 轮询'],
    roi_curve: DEMO_LOBBY_CARDS[0].sparkline,
    coin_preferences: [
      { asset: 'BTC', ratio_pct: 62.5 },
      { asset: 'ETH', ratio_pct: 24.0 },
      { asset: 'SOL', ratio_pct: 13.5 },
    ],
    leverage_summary: {
      static_wallet_usdt: 142_800,
      dynamic_equity_usdt: 165_000,
      total_notional_usdt: 1_512_600,
      total_unrealized_pnl_usdt: 22_200,
      nominal_leverage: 10.59,
      effective_leverage: 9.17,
    },
    positions: [
      {
        symbol: 'BTCUSDT',
        side: 'Long',
        qty: 11.5,
        entry_price: 94860.0,
        mark_price: 96420.5,
        unrealized_pnl: 17945.75,
        roe_pct: 32.89,
        leverage: 20,
        leverage_inferred: true,
        is_hidden_penetrated: true,
      },
      {
        symbol: 'ETHUSDT',
        side: 'Long',
        qty: 116.0,
        entry_price: 3583.5,
        mark_price: 3620.25,
        unrealized_pnl: 4263.0,
        roe_pct: 15.38,
        leverage: 15,
        leverage_inferred: true,
        is_hidden_penetrated: true,
      },
    ],
    timeline: [
      {
        id: 'tl-1',
        symbol: 'BTCUSDT',
        side: 'Long',
        action: 'AddPosition',
        start_time_ms: BASE_NOW - 1_200_000,
        end_time_ms: BASE_NOW - 1_191_000,
        fill_count: 4,
        total_qty: 3.5,
        avg_price: 95420.0,
        realized_pnl: 0,
        qty_before: 8.0,
        qty_after: 11.5,
        avg_cost_after: 94860.0,
      },
      {
        id: 'tl-2',
        symbol: 'BTCUSDT',
        side: 'Long',
        action: 'OpenEntry',
        start_time_ms: BASE_NOW - 7_800_000,
        end_time_ms: BASE_NOW - 7_788_000,
        fill_count: 6,
        total_qty: 8.0,
        avg_price: 94615.0,
        realized_pnl: 0,
        qty_before: 0,
        qty_after: 8.0,
        avg_cost_after: 94615.0,
      },
      {
        id: 'tl-3',
        symbol: 'SOLUSDT',
        side: 'Long',
        action: 'FullClose',
        start_time_ms: BASE_NOW - 18_400_000,
        end_time_ms: BASE_NOW - 18_392_000,
        fill_count: 3,
        total_qty: 1200,
        avg_price: 214.8,
        realized_pnl: 11_640.0,
        qty_before: 1200,
        qty_after: 0,
        avg_cost_after: 0,
      },
    ],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: BASE_NOW,
  },
  '5075281354358777856': {
    portfolio_id: '5075281354358777856',
    nickname: '熬鹰资本',
    avatar_url: null,
    status: 'Active',
    position_show: true,
    time_range: '30D',
    current_copy_count: 856,
    max_copy_count: 1000,
    total_copy_count: 3190,
    close_lead_count: 486,
    aum_usdt: 1_945_000,
    copy_aum_usdt: 1_825_000,
    margin_balance_usdt: 120_000,
    copier_pnl_usdt: 892_100,
    profit_sharing_rate: 10,
    min_copy_usdt: 100,
    roi_30d: 142.18,
    pnl_30d: 319_420.0,
    mdd_30d: 11.2,
    win_rate_30d: 82.4,
    sharp_ratio: 2.95,
    win_orders: 401,
    total_orders: 486,
    tags: ['均值回归', '高频接针'],
    roi_curve: DEMO_LOBBY_CARDS[1].sparkline,
    coin_preferences: [
      { asset: 'BTC', ratio_pct: 54.0 },
      { asset: 'SOL', ratio_pct: 29.5 },
      { asset: 'DOGE', ratio_pct: 16.5 },
    ],
    leverage_summary: {
      static_wallet_usdt: 118_500,
      dynamic_equity_usdt: 120_000,
      total_notional_usdt: 681_600,
      total_unrealized_pnl_usdt: 1_500,
      nominal_leverage: 5.75,
      effective_leverage: 5.68,
    },
    positions: [
      {
        symbol: 'BTCUSDT',
        side: 'Short',
        qty: 4.5,
        entry_price: 96980.0,
        mark_price: 96420.5,
        unrealized_pnl: 2517.75,
        roe_pct: 12.98,
        leverage: 10,
        leverage_inferred: false,
        is_hidden_penetrated: false,
      },
      {
        symbol: 'SOLUSDT',
        side: 'Long',
        qty: 1150,
        entry_price: 211.2,
        mark_price: 215.4,
        unrealized_pnl: 4830.0,
        roe_pct: 19.89,
        leverage: 10,
        leverage_inferred: false,
        is_hidden_penetrated: false,
      },
    ],
    timeline: [
      {
        id: 'tl-ay-1',
        symbol: 'BTCUSDT',
        side: 'Short',
        action: 'OpenEntry',
        start_time_ms: BASE_NOW - 2_400_000,
        end_time_ms: BASE_NOW - 2_395_000,
        fill_count: 2,
        total_qty: 4.5,
        avg_price: 96980.0,
        realized_pnl: 0,
        qty_before: 0,
        qty_after: 4.5,
        avg_cost_after: 96980.0,
      },
    ],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: BASE_NOW,
  },
};

export function buildDemoLobbyPage(): LobbyPage {
  return {
    total: DEMO_LOBBY_CARDS.length,
    items: DEMO_LOBBY_CARDS,
  };
}

export function buildDemoDerivativesOverview(symbol: string, period = '5m'): DerivativesOverview {
  const cleanSym = symbol.trim().toUpperCase() || 'BTCUSDT';
  const mark =
    DEMO_TICKS.find((t) => t.symbol === cleanSym)?.last_price ?? 96420.5;

  const oiSeries = Array.from({ length: 24 }, (_, idx) => {
    const oiUsdt = 18_400_000_000 + idx * 62_000_000 + Math.sin(idx * 0.7) * 95_000_000;
    return {
      timestamp_ms: BASE_NOW - (24 - idx) * 300_000,
      open_interest_qty: Number((oiUsdt / mark).toFixed(2)),
      open_interest_usdt: Number(oiUsdt.toFixed(0)),
      change_pct: Number((0.18 + Math.sin(idx * 0.6) * 0.42).toFixed(2)),
    };
  });

  const topLsSeries = Array.from({ length: 24 }, (_, idx) => {
    const longPct = 61.5 + Math.sin(idx * 0.45) * 3.2;
    const shortPct = 100 - longPct;
    return {
      timestamp_ms: BASE_NOW - (24 - idx) * 300_000,
      long_account_pct: Number(longPct.toFixed(2)),
      short_account_pct: Number(shortPct.toFixed(2)),
      long_short_ratio: Number((longPct / shortPct).toFixed(3)),
    };
  });

  const takerSeries = Array.from({ length: 24 }, (_, idx) => {
    const buyVol = 92_000_000 + (idx % 5) * 18_500_000;
    const sellVol = 74_000_000 + ((idx + 2) % 4) * 16_200_000;
    return {
      timestamp_ms: BASE_NOW - (24 - idx) * 300_000,
      buy_vol: buyVol,
      sell_vol: sellVol,
      buy_sell_ratio: Number((buyVol / sellVol).toFixed(3)),
    };
  });

  return {
    symbol: cleanSym,
    period,
    mark_price: mark,
    index_price: Number((mark * 0.9997).toFixed(1)),
    funding_rate_pct: 0.0185,
    next_funding_time_ms: BASE_NOW + 9_420_000,
    current_oi_usdt: 19_860_000_000,
    oi_change_5m_pct: 1.84,
    oi_change_1h_pct: 4.62,
    top_trader_long_pct: 64.18,
    top_trader_short_pct: 35.82,
    top_trader_ls_ratio: 1.792,
    taker_buy_pct: 56.84,
    taker_sell_pct: 43.16,
    taker_bs_ratio: 1.317,
    liq_long_1h_usdt: 4_280_000,
    liq_short_1h_usdt: 14_920_000,
    oi_series: oiSeries,
    top_ls_series: topLsSeries,
    taker_vol_series: takerSeries,
    liquidation_bands: [
      {
        leverage_tier: 100,
        is_short_liquidation: true,
        band_low: mark * 1.007,
        band_high: mark * 1.0105,
        center_price: Number((mark * 1.0088).toFixed(1)),
        intensity_usdt: 86_400_000,
        intensity_pct: 92,
        label: '100x 空头强平磁吸区',
      },
      {
        leverage_tier: 50,
        is_short_liquidation: true,
        band_low: mark * 1.016,
        band_high: mark * 1.021,
        center_price: Number((mark * 1.0185).toFixed(1)),
        intensity_usdt: 124_800_000,
        intensity_pct: 100,
        label: '50x 空头强平磁吸区',
      },
      {
        leverage_tier: 25,
        is_short_liquidation: true,
        band_low: mark * 1.034,
        band_high: mark * 1.041,
        center_price: Number((mark * 1.0375).toFixed(1)),
        intensity_usdt: 74_200_000,
        intensity_pct: 64,
        label: '25x 空头强平磁吸区',
      },
      {
        leverage_tier: 10,
        is_short_liquidation: true,
        band_low: mark * 1.088,
        band_high: mark * 1.098,
        center_price: Number((mark * 1.093).toFixed(1)),
        intensity_usdt: 41_500_000,
        intensity_pct: 38,
        label: '10x 空头强平磁吸区',
      },
      {
        leverage_tier: 100,
        is_short_liquidation: false,
        band_low: mark * 0.9895,
        band_high: mark * 0.993,
        center_price: Number((mark * 0.9912).toFixed(1)),
        intensity_usdt: 94_600_000,
        intensity_pct: 84,
        label: '100x 多头强平磁吸区',
      },
      {
        leverage_tier: 50,
        is_short_liquidation: false,
        band_low: mark * 0.979,
        band_high: mark * 0.9835,
        center_price: Number((mark * 0.9812).toFixed(1)),
        intensity_usdt: 118_200_000,
        intensity_pct: 96,
        label: '50x 多头强平磁吸区',
      },
      {
        leverage_tier: 25,
        is_short_liquidation: false,
        band_low: mark * 0.958,
        band_high: mark * 0.964,
        center_price: Number((mark * 0.961).toFixed(1)),
        intensity_usdt: 68_900_000,
        intensity_pct: 58,
        label: '25x 多头强平磁吸区',
      },
      {
        leverage_tier: 10,
        is_short_liquidation: false,
        band_low: mark * 0.902,
        band_high: mark * 0.912,
        center_price: Number((mark * 0.907).toFixed(1)),
        intensity_usdt: 36_400_000,
        intensity_pct: 31,
        label: '10x 多头强平磁吸区',
      },
    ],
    funding_top_positive: [
      { symbol: 'SUIUSDT', mark_price: 4.128, index_price: 4.125, funding_rate_pct: 0.0842, annualized_pct: 92.2, next_funding_time_ms: BASE_NOW + 9_420_000 },
      { symbol: 'DOGEUSDT', mark_price: 0.4182, index_price: 0.4179, funding_rate_pct: 0.0615, annualized_pct: 67.3, next_funding_time_ms: BASE_NOW + 9_420_000 },
      { symbol: 'SOLUSDT', mark_price: 215.4, index_price: 215.2, funding_rate_pct: 0.0428, annualized_pct: 46.9, next_funding_time_ms: BASE_NOW + 9_420_000 },
      { symbol: 'XRPUSDT', mark_price: 2.482, index_price: 2.48, funding_rate_pct: 0.0312, annualized_pct: 34.2, next_funding_time_ms: BASE_NOW + 9_420_000 },
    ],
    funding_top_negative: [
      { symbol: 'TRBUSDT', mark_price: 68.45, index_price: 68.62, funding_rate_pct: -0.142, annualized_pct: -155.5, next_funding_time_ms: BASE_NOW + 9_420_000 },
      { symbol: 'BLZUSDT', mark_price: 0.1642, index_price: 0.1648, funding_rate_pct: -0.0985, annualized_pct: -107.9, next_funding_time_ms: BASE_NOW + 9_420_000 },
      { symbol: 'API3USDT', mark_price: 2.185, index_price: 2.189, funding_rate_pct: -0.064, annualized_pct: -70.1, next_funding_time_ms: BASE_NOW + 9_420_000 },
      { symbol: 'ARKUSDT', mark_price: 0.692, index_price: 0.693, funding_rate_pct: -0.0512, annualized_pct: -56.1, next_funding_time_ms: BASE_NOW + 9_420_000 },
    ],
    recent_liquidations: DEMO_LIQUIDATIONS,
    coinglass_api_enhanced: false,
    fetched_at_ms: BASE_NOW,
  };
}

export const DEMO_LIQUIDATIONS: LiquidationOrderTick[] = [
  {
    symbol: 'BTCUSDT',
    side: 'BUY',
    price: 96480.0,
    qty: 8.65,
    notional_usdt: 834_552,
    timestamp_ms: BASE_NOW - 35_000,
  },
  {
    symbol: 'ETHUSDT',
    side: 'BUY',
    price: 3628.5,
    qty: 142.0,
    notional_usdt: 515_247,
    timestamp_ms: BASE_NOW - 92_000,
  },
  {
    symbol: 'SOLUSDT',
    side: 'SELL',
    price: 214.1,
    qty: 1680,
    notional_usdt: 359_688,
    timestamp_ms: BASE_NOW - 180_000,
  },
];

export const DEMO_ELF_ANOMALIES: ElfAnomalyItem[] = [
  {
    id: 'elf-demo-1',
    kind: 'RapidPump',
    symbol: 'BTCUSDT',
    is_bullish: true,
    headline: 'BTCUSDT 1分钟闪电拉升 +2.48%',
    detail: '主动买盘连续扫穿 95,800 ~ 96,420 卖墙，已触发语音电话强提醒',
    price: 96420.5,
    delta_pct: 2.48,
    notional_usdt: 18_420_000,
    phone_triggered: true,
    timestamp_ms: BASE_NOW - 28_000,
  },
  {
    id: 'elf-demo-2',
    kind: 'WhaleTrade',
    symbol: 'BTCUSDT',
    is_bullish: true,
    headline: 'BTCUSDT 巨鲸主动市价买入 $2.68M',
    detail: '单笔聚合吃单 27.82 BTC @ 96,355.0 USDT',
    price: 96355.0,
    delta_pct: null,
    notional_usdt: 2_680_596,
    phone_triggered: false,
    timestamp_ms: BASE_NOW - 64_000,
  },
  {
    id: 'elf-demo-3',
    kind: 'LargeLiquidation',
    symbol: 'BTCUSDT',
    is_bullish: true,
    headline: 'BTCUSDT 60秒空头连环爆仓 $1.92M',
    detail: '突破 96,000 关口引发高倍空单密集强平瀑布',
    price: 96280.0,
    delta_pct: 1.92,
    notional_usdt: 1_924_000,
    phone_triggered: true,
    timestamp_ms: BASE_NOW - 115_000,
  },
  {
    id: 'elf-demo-4',
    kind: 'IntegerBreakout',
    symbol: 'BTCUSDT',
    is_bullish: true,
    headline: 'BTCUSDT 放量突破 $96,000 整数大关',
    detail: '24h 成交额同步放大 3.8 倍，上方 50x 空头清算磁吸区位于 98,200',
    price: 96012.0,
    delta_pct: 3.12,
    notional_usdt: null,
    phone_triggered: false,
    timestamp_ms: BASE_NOW - 210_000,
  },
  {
    id: 'elf-demo-5',
    kind: 'OiSurge',
    symbol: 'SOLUSDT',
    is_bullish: true,
    headline: 'SOLUSDT 5分钟持仓量激增 +3.94%',
    detail: '价格与合约未平仓量同步上行，主力多头主动加仓明显',
    price: 215.4,
    delta_pct: 3.94,
    notional_usdt: 46_800_000,
    phone_triggered: false,
    timestamp_ms: BASE_NOW - 340_000,
  },
];

export const DEMO_PRICE_RULES: PriceAlertRule[] = [
  {
    id: 'rule-demo-1',
    symbol: 'BTCUSDT',
    condition: 'CrossAbove',
    target_price: 98000,
    note: '触及 50x 空头清算密集区，注意分批止盈',
    phone_call_enabled: true,
    one_shot: true,
    enabled: true,
    triggered_at_ms: null,
    created_at_ms: BASE_NOW - 3_600_000,
  },
  {
    id: 'rule-demo-2',
    symbol: 'ETHUSDT',
    condition: 'CrossBelow',
    target_price: 3480,
    note: '回踩日内前低支撑接针观察',
    phone_call_enabled: true,
    one_shot: false,
    enabled: true,
    triggered_at_ms: null,
    created_at_ms: BASE_NOW - 7_200_000,
  },
];

export const DEMO_ALERT_RECORDS: StoredAlertRecord[] = [
  {
    event: {
      id: 'al-1',
      category: 'TraderAction',
      severity: 'CriticalPhone',
      cooldown_key: '5108371059752839168:BTCUSDT',
      title: '【VIP 穿透】鎏渊 加仓 BTCUSDT 多单 +3.50 BTC',
      summary: '15s 聚合均价 95,420.0，加仓后总持仓 11.50 BTC（均价 94,860.0，账户有效杠杆 9.17x）',
      symbol: 'BTCUSDT',
      timestamp_ms: BASE_NOW - 1_190_000,
    },
    delivered_channels: ['Popup', 'TTS', 'FeishuWebhook', 'VoicePhonePushPlus'],
  },
  {
    event: {
      id: 'al-2',
      category: 'MarketAnomaly',
      severity: 'CriticalPhone',
      cooldown_key: 'BTCUSDT:RapidPump',
      title: 'BTCUSDT 1分钟闪电拉升 +2.48%',
      summary: '现价 96,420.5 USDT，60s 连环爆仓 $1.92M，已触发冷却保护锁（300s）',
      symbol: 'BTCUSDT',
      timestamp_ms: BASE_NOW - 28_000,
    },
    delivered_channels: ['Popup', 'FeishuWebhook'],
  },
];

export function buildDemoFuturesSnapshot(symbol: string, interval: string): FuturesMarketSnapshot {
  const cleanSym = symbol.trim().toUpperCase() || 'BTCUSDT';
  const refTick = DEMO_TICKS.find((t) => t.symbol === cleanSym) ?? DEMO_TICKS[0];
  const targetClose = refTick.last_price;
  const stepMs =
    interval === '1m'
      ? 60_000
      : interval === '5m'
        ? 300_000
        : interval === '15m'
          ? 900_000
          : interval === '1h'
            ? 3_600_000
            : interval === '4h'
              ? 14_400_000
              : 86_400_000;

  // Deterministic realistic multi-swing candle path ending right at `targetClose`
  const relOffsets = [
    -0.024, -0.022, -0.025, -0.021, -0.018, -0.019, -0.016, -0.013, -0.015, -0.017, -0.014, -0.011,
    -0.009, -0.012, -0.01, -0.007, -0.004, -0.006, -0.008, -0.005, -0.002, -0.004, -0.001, 0.002,
    0.0, -0.003, -0.005, -0.002, 0.001, 0.004, 0.002, -0.001, 0.003, 0.006, 0.004, 0.001,
    -0.002, -0.004, -0.001, 0.003, 0.007, 0.005, 0.008, 0.006, 0.009, 0.007, 0.004, 0.002,
    -0.001, 0.002, 0.005, 0.003, 0.006, 0.009, 0.007, 0.011, 0.008, 0.005, 0.003, 0.006,
    0.004, -0.002, -0.003, 0.0,
  ];

  const klines = relOffsets.map((rel, idx) => {
    const prevRel = idx === 0 ? rel - 0.002 : relOffsets[idx - 1];
    const open = Number((targetClose * (1 + prevRel)).toFixed(2));
    const close = Number((targetClose * (1 + rel)).toFixed(2));
    const bodyMax = Math.max(open, close);
    const bodyMin = Math.min(open, close);
    const wickUp = targetClose * (0.0015 + ((idx * 7) % 5) * 0.0007);
    const wickDn = targetClose * (0.0014 + ((idx * 11) % 5) * 0.0006);
    const high = Number((bodyMax + wickUp).toFixed(2));
    const low = Number((bodyMin - wickDn).toFixed(2));
    const openTime = BASE_NOW - (relOffsets.length - idx) * stepMs;
    const vol = Number((85 + ((idx * 29) % 190) + (Math.abs(rel - prevRel) * 28_000)).toFixed(2));
    return {
      open_time_ms: openTime,
      open,
      high,
      low,
      close,
      volume: vol,
      close_time_ms: openTime + stepMs - 1,
      quote_volume: Number((vol * close).toFixed(2)),
      is_closed: idx < relOffsets.length - 1,
    };
  });

  const tickStep = targetClose >= 1000 ? 2.5 : 0.05;
  let askAcc = 0;
  const asks = Array.from({ length: 10 }, (_, idx) => {
    const qty = Number((0.42 + ((idx * 3) % 7) * 0.68).toFixed(3));
    askAcc = Number((askAcc + qty).toFixed(3));
    return {
      price: Number((targetClose + (idx + 1) * tickStep).toFixed(2)),
      qty,
      total: askAcc,
    };
  });

  let bidAcc = 0;
  const bids = Array.from({ length: 10 }, (_, idx) => {
    const qty = Number((0.55 + ((idx * 5) % 8) * 0.72).toFixed(3));
    bidAcc = Number((bidAcc + qty).toFixed(3));
    return {
      price: Number((targetClose - (idx + 1) * tickStep).toFixed(2)),
      qty,
      total: bidAcc,
    };
  });

  const recentTrades = Array.from({ length: 14 }, (_, idx) => ({
    id: 900_100 + idx,
    symbol: cleanSym,
    price: Number((targetClose + ((idx % 3) - 1) * (tickStep * 0.4)).toFixed(2)),
    qty: Number((0.18 + ((idx * 7) % 11) * 0.24).toFixed(3)),
    is_buyer_maker: idx % 3 === 1,
    timestamp_ms: BASE_NOW - idx * 1_800,
  }));

  return {
    symbol: cleanSym,
    interval,
    spec: {
      symbol: cleanSym,
      base_asset: cleanSym.replace(/USDT$|USDC$/, ''),
      quote_asset: cleanSym.endsWith('USDC') ? 'USDC' : 'USDT',
      tick_size: targetClose >= 1000 ? 0.1 : 0.01,
      step_size: targetClose >= 1000 ? 0.001 : 0.01,
      min_qty: targetClose >= 1000 ? 0.001 : 0.01,
      min_notional: targetClose >= 10000 ? 100 : 20,
      price_precision: targetClose >= 1000 ? 1 : 2,
      quantity_precision: targetClose >= 1000 ? 3 : 2,
    },
    klines,
    depth: {
      symbol: cleanSym,
      asks,
      bids,
      updated_at_ms: BASE_NOW,
    },
    recent_trades: recentTrades,
    fetched_at_ms: BASE_NOW,
  };
}

export const DEMO_SQUARE_POSTS: SquarePost[] = [
  {
    id: 'sq-1001',
    card_type: 'TEXT',
    is_long_article: true,
    title: 'BTC 突破 96,000 后清算结构拆解：上方 98.2k 空头磁吸区与仓位管理节奏',
    body: '从衍生品盘口结构看，刚才 95,800 一线放量突破触发了约 192 万美元空头连环强平，但全网资金费率仍维持在 0.0185% 温和区间，说明散户尚未出现极端追多拥挤。\n\n当前重点关注两个关键价位：\n1. 上方 98,150 ~ 98,400 为 50x 空头强平密集磁吸带（累计约 1.24 亿美元），短线存在继续向上扫流动性的动力；\n2. 下方 94,850 为日内突破回踩换手区，跌破前维持低倍顺势底仓，严禁在磁吸带附近满仓追高。',
    author_id: 'creator-cfb651430e38',
    username: 'Square-Creator-cfb651430e38',
    author_name: '首席操盘手 · 盘口笔记',
    author_avatar: null,
    author_verified: true,
    author_verification_type: 1,
    published_at_sec: Math.floor((BASE_NOW - 900_000) / 1000),
    images: [],
    coin_tags: [
      {
        code: 'BTC',
        futures_symbol: 'BTCUSDT',
        price: '96420.5',
        price_change_pct: 3.68,
        logo_url: null,
      },
      {
        code: 'ETH',
        futures_symbol: 'ETHUSDT',
        price: '3620.25',
        price_change_pct: 3.44,
        logo_url: null,
      },
    ],
    hashtags: ['#BTC走势分析', '#清算地图', '#仓位管理'],
    futures_share: {
      symbol: 'BTCUSDT',
      position_side: 'LONG',
      leverage: 15,
      entry_price: '94615.0',
      mark_price: '96420.5',
      pnl: '+17,945.75',
      return_rate_pct: 28.62,
    },
    quote_post: null,
    like_count: 428,
    comment_count: 64,
    quote_count: 19,
    share_count: 52,
    view_count: 28_640,
    web_link: null,
  },
  {
    id: 'sq-1002',
    card_type: 'TEXT',
    is_long_article: false,
    title: null,
    body: 'SOL 5分钟合约未平仓量（OI）同步放大 +3.94%，大户多空持仓比维持 1.82 偏多结构。回踩 211 ~ 212 区间承接力度较强，继续按三分仓纪律持有底仓，移动止损上移至成本位上方。',
    author_id: 'creator-liuyuan-alpha',
    username: 'LiuyuanMacro',
    author_name: '鎏渊宏观量化',
    author_avatar: null,
    author_verified: true,
    author_verification_type: 1,
    published_at_sec: Math.floor((BASE_NOW - 2_700_000) / 1000),
    images: [],
    coin_tags: [
      {
        code: 'SOL',
        futures_symbol: 'SOLUSDT',
        price: '215.40',
        price_change_pct: 5.18,
        logo_url: null,
      },
    ],
    hashtags: ['#SOL', '#大户持仓比'],
    futures_share: null,
    quote_post: null,
    like_count: 265,
    comment_count: 38,
    quote_count: 9,
    share_count: 27,
    view_count: 15_920,
    web_link: null,
  },
  {
    id: 'sq-1003',
    card_type: 'TEXT',
    is_long_article: false,
    title: null,
    body: '负费率极端榜注意 TRB（-0.142%）与 API3（-0.064%）：空头拥挤度处于近 7 日高位，结算前 15 分钟谨防逼空插针吃费率双向扫损，右侧未出拐点前切勿逆势猜顶。',
    author_id: 'creator-aoying-desk',
    username: 'AoyingDesk',
    author_name: '熬鹰复盘室',
    author_avatar: null,
    author_verified: false,
    author_verification_type: 0,
    published_at_sec: Math.floor((BASE_NOW - 5_400_000) / 1000),
    images: [],
    coin_tags: [
      {
        code: 'BTC',
        futures_symbol: 'BTCUSDT',
        price: '96420.5',
        price_change_pct: 3.68,
        logo_url: null,
      },
    ],
    hashtags: ['#资金费率', '#风控纪律'],
    futures_share: null,
    quote_post: null,
    like_count: 189,
    comment_count: 24,
    quote_count: 6,
    share_count: 15,
    view_count: 11_340,
    web_link: null,
  },
];

export const DEMO_WATCHED_CREATORS: WatchedSquareCreatorRecord[] = [
  {
    author_id: 'creator-cfb651430e38',
    username: 'Square-Creator-cfb651430e38',
    author_name: '首席操盘手 · 盘口笔记',
    avatar_url: null,
    alerts_enabled: true,
    phone_call_enabled: false,
    last_seen_post_id: 'sq-1001',
    last_seen_post_ts: Math.floor((BASE_NOW - 900_000) / 1000),
    added_at_ms: BASE_NOW - 86_400_000 * 7,
  },
  {
    author_id: 'creator-liuyuan-alpha',
    username: 'LiuyuanMacro',
    author_name: '鎏渊宏观量化',
    avatar_url: null,
    alerts_enabled: true,
    phone_call_enabled: false,
    last_seen_post_id: 'sq-1002',
    last_seen_post_ts: Math.floor((BASE_NOW - 2_700_000) / 1000),
    added_at_ms: BASE_NOW - 86_400_000 * 4,
  },
];

export function buildDemoSquareFeed(): SquareFeedPage {
  return {
    posts: DEMO_SQUARE_POSTS,
    has_more: false,
    fetched_at_ms: BASE_NOW,
  };
}

export function buildDemoSquareComments(postId: string): SquareCommentsPage {
  return {
    post_id: postId,
    page_index: 1,
    has_more: false,
    comments: [
      {
        comment_id: 'cmt-1',
        post_id: postId,
        square_uid: 'creator-cfb651430e38',
        nickname: '首席操盘手 · 盘口笔记',
        username: 'Square-Creator-cfb651430e38',
        avatar_url: null,
        verified_type: 1,
        comment: '补充说明：若晚间美盘开盘前先虚破 98.2k 扫完 50x 空头止损又快速收回 97.6k 下方，我会先减半锁住浮盈。',
        like_count: 86,
        reply_count: 5,
        is_author: true,
        is_pinned: true,
        is_ai_reply: false,
        comment_time_label: '10分钟前',
        comment_timestamp_ms: BASE_NOW - 600_000,
        parent_comment_id: null,
        parent_display_name: null,
      },
      {
        comment_id: 'cmt-2',
        post_id: postId,
        square_uid: 'reader-01',
        nickname: '稳健复利Quant',
        username: 'QuantSteady',
        avatar_url: null,
        verified_type: 0,
        comment: '结合 K 线上的清算磁吸带和带单均价线一起看确实直观，不用来回切三个软件了。',
        like_count: 34,
        reply_count: 1,
        is_author: false,
        is_pinned: false,
        is_ai_reply: false,
        comment_time_label: '6分钟前',
        comment_timestamp_ms: BASE_NOW - 360_000,
        parent_comment_id: null,
        parent_display_name: null,
      },
    ],
  };
}
