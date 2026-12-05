import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultBridge } from './bridge/client';
import type {
  AlertEvent,
  AnomalyRuleConfig,
  AppSettings,
  BcmBridge,
  DerivativesOverview,
  ElfAnomalyItem,
  EndpointHealth,
  LiquidationOrderTick,
  PriceAlertRule,
  StoredAlertRecord,
  TickerTick,
  TraderFullSnapshot,
  WatchedTraderRecord,
} from './bridge/types';
import {
  BinanceLogoSvg,
  DepthAskOnlyIcon,
  DepthBidOnlyIcon,
  DepthBothIcon,
  DrawBarIcons,
  MobileTabIcon,
  SettingsHexIcon,
  ThemeMoonIcon,
} from './design-system/icons';
import { AnomalyRadarView } from './features/anomaly-radar/AnomalyRadarView';
import { CopyTradingView } from './features/copy-trading/CopyTradingView';
import { NotificationAndNetDrawer } from './features/settings/NotificationAndNetDrawer';
import { SignalToast } from './windows/alert-overlay/SignalToast';

type NavSection = 'futures' | 'copy' | 'data' | 'square' | 'academy';

const DEFAULT_ANOMALY_CONFIG: AnomalyRuleConfig = {
  rapid_move_1m_pct: 2.2,
  rapid_move_5m_pct: 4.0,
  volume_surge_mult: 3.5,
  whale_trade_usdt: 500_000,
  single_liq_usdt: 100_000,
  cascade_liq_60s_usdt: 500_000,
  extreme_funding_pct: 0.1,
  oi_surge_5m_pct: 3.0,
  symbol_cooldown_secs: 300,
  phone_on_rapid_move: true,
  phone_on_liquidation_cascade: true,
  phone_on_oi_funding: false,
};

const INITIAL_SETTINGS: AppSettings = {
  theme: 'Dark',
  proxy_mode: { kind: 'direct_first_auto' },
  phone_cooldown_secs: 300,
  tts_enabled: true,
  popup_enabled: true,
  feishu_enabled: false,
  wechat_pushplus_enabled: false,
  wxpusher_enabled: false,
  voice_phone_provider: 'PushPlusVoice',
  voice_phone_enabled: false,
};

const TAPE_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'DOGEUSDT', 'XRPUSDT', 'SUIUSDT'];

function formatPrice(val: number): string {
  if (val >= 1000) {
    return val.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }
  if (val >= 10) {
    return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return val.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

function calcChangePct(tick: TickerTick): number {
  if (!tick.open_price || tick.open_price <= 0) return 0;
  return ((tick.last_price - tick.open_price) / tick.open_price) * 100;
}

function speakAlertIfAvailable(ev: AlertEvent) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(`${ev.title}。${ev.summary}`);
    utter.lang = 'zh-CN';
    utter.rate = 1.1;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore environments without speech engine
  }
}

export function App({ bridge = defaultBridge }: { bridge?: BcmBridge }) {
  const isOverlayWindow =
    typeof window !== 'undefined' && window.location.hash === '#alert-overlay';

  const [settings, setSettings] = useState<AppSettings>(INITIAL_SETTINGS);
  const settingsRef = useRef<AppSettings>(INITIAL_SETTINGS);
  const [section, setSection] = useState<NavSection>('futures');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tickMap, setTickMap] = useState<Record<string, TickerTick>>({});
  const [activeToast, setActiveToast] = useState<AlertEvent | null>(null);
  const [alertHistory, setAlertHistory] = useState<StoredAlertRecord[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointHealth[]>([]);
  const [watchedTraders, setWatchedTraders] = useState<WatchedTraderRecord[]>([]);
  const [traderSnapshots, setTraderSnapshots] = useState<Record<string, TraderFullSnapshot>>({});
  const [benchmarkTraderId, setBenchmarkTraderId] = useState<string | null>(null);
  const [elfAnomalies, setElfAnomalies] = useState<ElfAnomalyItem[]>([]);
  const [liveLiqs, setLiveLiqs] = useState<LiquidationOrderTick[]>([]);
  const [priceRules, setPriceRules] = useState<PriceAlertRule[]>([]);
  const [anomalyConfig, setAnomalyConfig] = useState<AnomalyRuleConfig>(DEFAULT_ANOMALY_CONFIG);
  const [btcDerivatives, setBtcDerivatives] = useState<DerivativesOverview | null>(null);
  const [bottomTab, setBottomTab] = useState<'alerts' | 'watched_positions'>('alerts');
  const [copyRatio, setCopyRatio] = useState<number>(0.5);
  const [capitalInput, setCapitalInput] = useState<string>('10000');
  const [showTraderOverlay, setShowTraderOverlay] = useState(true);
  const [showLiqOverlay, setShowLiqOverlay] = useState(true);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(max-width: 767px)');
    const onChange = (ev: MediaQueryListEvent) => setIsMobile(ev.matches);
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    let mounted = true;
    let unlistenTicks: (() => void) | undefined;
    let unlistenAlerts: (() => void) | undefined;
    let unlistenSilentAlerts: (() => void) | undefined;
    let unlistenSnapshots: (() => void) | undefined;
    let unlistenElf: (() => void) | undefined;
    let unlistenLiq: (() => void) | undefined;
    let unlistenDeriv: (() => void) | undefined;

    if (isOverlayWindow) {
      void bridge.getSettings().then((s) => {
        if (!mounted) return;
        document.documentElement.setAttribute(
          'data-theme',
          s.theme === 'Light' ? 'light' : 'dark',
        );
        settingsRef.current = s;
        setSettings(s);
      });

      void bridge.onAlertEvent((ev) => {
        if (mounted) setActiveToast(ev);
      }).then((fn) => {
        unlistenAlerts = fn;
      });

      void bridge.onAlertToastSilentUpdate((ev) => {
        if (mounted) setActiveToast(ev);
      }).then((fn) => {
        unlistenSilentAlerts = fn;
      });

      return () => {
        mounted = false;
        unlistenAlerts?.();
        unlistenSilentAlerts?.();
      };
    }

    void Promise.all([
      bridge.getSettings(),
      bridge.getInitialTicks(),
      bridge.listAlerts(10),
      bridge.getEndpointHealth(),
      bridge.listWatchedTraders(),
      bridge.getCachedTraderSnapshots(),
      bridge.listElfAnomalies(60),
      bridge.listPriceAlertRules(),
      bridge.getAnomalyRuleConfig(),
      bridge.getDerivativesOverview('BTCUSDT', '5m').catch(() => null),
    ]).then(([s, initial, rows, eps, watched, snaps, elfs, pRules, aCfg, btcOv]) => {
      if (!mounted) return;
      const nextTicks: Record<string, TickerTick> = {};
      for (const t of initial) {
        nextTicks[t.symbol] = t;
      }
      const nextSnaps: Record<string, TraderFullSnapshot> = {};
      for (const sn of snaps) {
        nextSnaps[sn.portfolio_id] = sn;
      }
      document.documentElement.setAttribute(
        'data-theme',
        s.theme === 'Light' ? 'light' : 'dark',
      );
      settingsRef.current = s;
      setSettings(s);
      setTickMap((prev) => ({ ...nextTicks, ...prev }));
      setAlertHistory(rows);
      setEndpoints(eps);
      setWatchedTraders(watched);
      setTraderSnapshots((prev) => ({ ...nextSnaps, ...prev }));
      setElfAnomalies(elfs);
      setPriceRules(pRules);
      setAnomalyConfig(aCfg);
      if (btcOv) setBtcDerivatives(btcOv);
      if (watched.length > 0) {
        setBenchmarkTraderId((prev) => prev ?? watched[0].portfolio_id);
      }
    });

    void bridge.onTickerBatch((batch) => {
      if (!mounted) return;
      setTickMap((prev) => {
        const copy = { ...prev };
        for (const t of batch) {
          copy[t.symbol] = t;
        }
        return copy;
      });
    }).then((fn) => {
      unlistenTicks = fn;
    });

    void bridge.onAlertEvent((ev) => {
      if (!mounted) return;
      setActiveToast(ev);
      if (settingsRef.current.tts_enabled) {
        speakAlertIfAvailable(ev);
      }
      void bridge.listAlerts(10).then((rows) => {
        if (mounted) setAlertHistory(rows);
      });
    }).then((fn) => {
      unlistenAlerts = fn;
    });

    void bridge.onAlertToastSilentUpdate((ev) => {
      if (!mounted) return;
      setActiveToast((prev) => (prev ? ev : null));
      void bridge.listAlerts(10).then((rows) => {
        if (mounted) setAlertHistory(rows);
      });
    }).then((fn) => {
      unlistenSilentAlerts = fn;
    });

    void bridge.onTraderSnapshotUpdated((snap) => {
      if (!mounted) return;
      setTraderSnapshots((prev) => {
        const existing = prev[snap.portfolio_id];
        if (
          existing &&
          existing.time_range &&
          snap.time_range &&
          existing.time_range !== snap.time_range
        ) {
          return {
            ...prev,
            [snap.portfolio_id]: {
              ...existing,
              status: snap.status,
              current_copy_count: snap.current_copy_count,
              max_copy_count: snap.max_copy_count,
              aum_usdt: snap.aum_usdt,
              copy_aum_usdt: snap.copy_aum_usdt,
              margin_balance_usdt: snap.margin_balance_usdt,
              leverage_summary: snap.leverage_summary,
              positions: snap.positions,
              timeline: snap.timeline,
              recent_orders: snap.recent_orders,
              position_history: snap.position_history,
              fetched_at_ms: snap.fetched_at_ms,
            },
          };
        }
        return { ...prev, [snap.portfolio_id]: snap };
      });
    }).then((fn) => {
      unlistenSnapshots = fn;
    });

    void bridge.onElfAnomalyEvent((item) => {
      if (!mounted) return;
      setElfAnomalies((prev) => [item, ...prev.filter((p) => p.id !== item.id)].slice(0, 120));
      if (item.kind === 'PriceTargetHit') {
        void bridge.listPriceAlertRules().then((nextRules) => {
          if (mounted) setPriceRules(nextRules);
        });
      }
    }).then((fn) => {
      unlistenElf = fn;
    });

    void bridge.onLiquidationTick((liq) => {
      if (!mounted) return;
      setLiveLiqs((prev) => [liq, ...prev].slice(0, 60));
    }).then((fn) => {
      unlistenLiq = fn;
    });

    void bridge.onDerivativesOverviewUpdated((ov) => {
      if (!mounted) return;
      if (ov.symbol === 'BTCUSDT') {
        setBtcDerivatives(ov);
      }
    }).then((fn) => {
      unlistenDeriv = fn;
    });

    return () => {
      mounted = false;
      unlistenTicks?.();
      unlistenAlerts?.();
      unlistenSilentAlerts?.();
      unlistenSnapshots?.();
      unlistenElf?.();
      unlistenLiq?.();
      unlistenDeriv?.();
    };
  }, [bridge, isOverlayWindow]);

  const btcTick: TickerTick | undefined = tickMap['BTCUSDT'];

  useEffect(() => {
    if (isOverlayWindow) return;
    const cvs = canvasRef.current;
    if (!cvs || typeof cvs.getContext !== 'function') return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = cvs.getContext('2d');
    } catch {
      return;
    }
    if (!ctx) return;

    const width = cvs.clientWidth || 760;
    const height = cvs.clientHeight || 430;
    cvs.width = width;
    cvs.height = height;

    const isLight = settings.theme === 'Light';
    ctx.fillStyle = isLight ? '#FFFFFF' : '#181A20';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = isLight ? 'rgba(0,0,0,0.05)' : 'rgba(193,204,219,0.06)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 5; i += 1) {
      const y = (height / 6) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    if (showLiqOverlay) {
      ctx.fillStyle = 'rgba(252, 213, 53, 0.12)';
      ctx.fillRect(0, 38, width - 56, 20);
      ctx.fillStyle = '#F0B90B';
      ctx.font = '11px Arial';
      const topShort = btcDerivatives?.liquidation_bands
        .filter((b) => b.is_short_liquidation)
        .sort((a, b) => b.intensity_usdt - a.intensity_usdt)[0];
      const liqText = topShort
        ? `CoinGlass ${topShort.label} $${topShort.band_low.toLocaleString('en-US', { maximumFractionDigits: 1 })} - $${topShort.band_high.toLocaleString('en-US', { maximumFractionDigits: 1 })}`
        : 'CoinGlass 清算密集磁吸带实时估算同步中...';
      ctx.fillText(liqText, 14, 52);
    }

    const candles = 34;
    const stepX = (width - 70) / candles;
    for (let i = 0; i < candles; i += 1) {
      const bull = i % 3 !== 0;
      const x = 16 + i * stepX;
      const baseY = height - 110 - i * 4.8 + Math.sin(i * 0.7) * 18;
      const bodyH = 10 + (i % 5) * 5;
      ctx.strokeStyle = bull ? '#2EBD85' : '#F6465D';
      ctx.fillStyle = bull ? '#2EBD85' : '#F6465D';
      ctx.beginPath();
      ctx.moveTo(x + stepX * 0.35, baseY - 8);
      ctx.lineTo(x + stepX * 0.35, baseY + bodyH + 8);
      ctx.stroke();
      ctx.fillRect(x + stepX * 0.1, baseY, Math.max(4, stepX * 0.5), bodyH);
    }

    if (showTraderOverlay) {
      const avgY = height * 0.54;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = '#FCD535';
      ctx.beginPath();
      ctx.moveTo(0, avgY);
      ctx.lineTo(width - 56, avgY);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#FCD535';
      ctx.font = '11px Arial';
      const benchSnap = benchmarkTraderId ? traderSnapshots[benchmarkTraderId] : undefined;
      const benchPos = benchSnap?.positions.find((p) => p.symbol === 'BTCUSDT') ?? benchSnap?.positions[0];
      const benchEff = benchSnap?.leverage_summary.effective_leverage;
      const overlayLabel = benchSnap && benchPos
        ? `重点监控 [${benchSnap.nickname}] ${benchPos.symbol} 均价线 ${benchPos.entry_price.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} (实际动态杠杆 ${benchEff !== null && benchEff !== undefined ? `~${benchEff.toFixed(2)}x` : '高危 ∞'})`
        : '重点监控带单员均价叠图就绪 (加入监控后实时映射开仓均价线)';
      ctx.fillText(overlayLabel, 14, avgY - 6);
    }
  }, [btcTick?.last_price, settings.theme, showTraderOverlay, showLiqOverlay, section, isOverlayWindow, benchmarkTraderId, traderSnapshots, btcDerivatives]);

  const handleSaveSettings = async (next: AppSettings) => {
    await bridge.saveSettings(next);
    settingsRef.current = next;
    setSettings(next);
    document.documentElement.setAttribute(
      'data-theme',
      next.theme === 'Light' ? 'light' : 'dark',
    );
  };

  const handleToggleTheme = async () => {
    const nextTheme = settings.theme === 'Dark' ? 'Light' : 'Dark';
    await handleSaveSettings({ ...settings, theme: nextTheme });
  };

  const handleTriggerDemo = async () => {
    await bridge.triggerDemoAlert();
    const rows = await bridge.listAlerts(10);
    setAlertHistory(rows);
  };

  const bestHealthyEndpoint = useMemo(() => {
    const healthy = endpoints.filter((e) => e.healthy);
    if (healthy.length === 0) return null;
    return [...healthy].sort(
      (a, b) => (a.latency_ms ?? Number.MAX_SAFE_INTEGER) - (b.latency_ms ?? Number.MAX_SAFE_INTEGER),
    )[0];
  }, [endpoints]);

  const allEndpointsUnhealthy = endpoints.length > 0 && endpoints.every((e) => !e.healthy);
  const hasLiveTicks = Object.keys(tickMap).length > 0;

  if (isOverlayWindow) {
    const fallbackAlert: AlertEvent = activeToast ?? {
      id: 'overlay-ready',
      category: 'SystemTest',
      severity: 'CriticalPhone',
      cooldown_key: 'ready',
      title: '置顶信号悬浮窗已就绪',
      summary: '监控到带单员开平仓或短线精灵异动时将毫秒级置顶弹出。',
      symbol: 'BTCUSDT',
      timestamp_ms: Date.now(),
    };
    return (
      <SignalToast
        event={fallbackAlert}
        standalone
        onDismiss={() => void bridge.dismissOverlay()}
      />
    );
  }

  const btcPct = btcTick ? calcChangePct(btcTick) : 0;
  const btcRefPrice = btcTick?.last_price ?? 0;
  const activeBenchSnap = benchmarkTraderId ? traderSnapshots[benchmarkTraderId] : undefined;
  const benchmarkEffLev = activeBenchSnap?.leverage_summary.effective_leverage ?? 0;
  const capitalNum = Math.max(0, Number(capitalInput.replace(/,/g, '')) || 0);
  const suggestedNotional = capitalNum * benchmarkEffLev * copyRatio;
  const suggestedBtcQty = btcRefPrice > 0 ? suggestedNotional / btcRefPrice : 0;
  const allWatchedPositions = watchedTraders.flatMap((w) => {
    const sn = traderSnapshots[w.portfolio_id];
    if (!sn) return [];
    return sn.positions.map((pos) => ({
      portfolioId: w.portfolio_id,
      nickname: sn.nickname || w.nickname,
      effectiveLev: sn.leverage_summary.effective_leverage,
      pos,
    }));
  });

  const asks = btcTick
    ? [0.6, 0.5, 0.4, 0.3, 0.2, 0.1].map((offset, idx) => ({
        price: btcTick.last_price + offset * 5,
        qty: 0.38 + idx * 0.27,
        total: 1.2 + (6 - idx) * 0.65,
        pct: 22 + (6 - idx) * 11,
      }))
    : [];

  const bids = btcTick
    ? [0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((offset, idx) => ({
        price: btcTick.last_price - offset * 5,
        qty: 0.52 + idx * 0.31,
        total: 0.9 + (idx + 1) * 0.72,
        pct: 20 + (idx + 1) * 12,
      }))
    : [];

  return (
    <div>
      <header className="bn-header">
        <div className="bn-h-left">
          <button
            type="button"
            className="bn-futures-logo"
            onClick={() => setSection('futures')}
          >
            <BinanceLogoSvg size={24} />
            <div className="bn-logo-stack">
              <span className="bn-logo-top">BINANCE</span>
              <span className="bn-logo-bot">FUTURES</span>
            </div>
          </button>

          {!isMobile && (
            <nav className="bn-nav" aria-label="主导航">
              <button
                type="button"
                className={`bn-nav-item ${section === 'futures' ? 'active' : ''}`}
                onClick={() => setSection('futures')}
              >
                合约
              </button>
              <button
                type="button"
                className={`bn-nav-item ${section === 'copy' ? 'active' : ''}`}
                onClick={() => setSection('copy')}
              >
                跟单交易
              </button>
              <button
                type="button"
                className={`bn-nav-item ${section === 'data' ? 'active' : ''}`}
                onClick={() => setSection('data')}
              >
                数据与异动
              </button>
              <button
                type="button"
                className={`bn-nav-item ${section === 'square' ? 'active' : ''}`}
                onClick={() => setSection('square')}
              >
                广场
              </button>
              <button
                type="button"
                className={`bn-nav-item ${section === 'academy' ? 'active' : ''}`}
                onClick={() => setSection('academy')}
              >
                学院
              </button>
            </nav>
          )}
        </div>

        <div className="bn-h-right">
          <button
            type="button"
            className="bn-tiny-btn"
            onClick={() => void handleTriggerDemo()}
          >
            模拟信号弹窗
          </button>
          <button
            type="button"
            className="util-icon"
            aria-label="通知与语音电话配置"
            title="通知与语音电话配置"
            onClick={() => setDrawerOpen(true)}
          >
            <SettingsHexIcon />
          </button>
          <button
            type="button"
            className="util-icon"
            aria-label="切换主题"
            title="切换深浅色主题"
            onClick={() => void handleToggleTheme()}
          >
            <ThemeMoonIcon />
          </button>
        </div>
      </header>

      <div className="ticker-tape num">
        {TAPE_SYMBOLS.map((sym) => {
          const item = tickMap[sym];
          if (!item) {
            return (
              <span key={sym} style={{ color: 'var(--color-TertiaryText)' }}>
                {sym} --
              </span>
            );
          }
          const pct = calcChangePct(item);
          const up = pct >= 0;
          return (
            <span key={sym}>
              <b style={{ color: 'var(--color-SecondaryText)', marginRight: 4 }}>{sym}</b>
              <span style={{ color: up ? 'var(--color-Buy)' : 'var(--color-Sell)', marginRight: 4 }}>
                {formatPrice(item.last_price)}
              </span>
              <span style={{ color: up ? 'var(--color-Buy)' : 'var(--color-Sell)' }}>
                {up ? '+' : ''}
                {pct.toFixed(2)}%
              </span>
            </span>
          );
        })}
      </div>

      {section === 'futures' && (
        <main className="futures-workspace">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <div className="f-panel">
              <div className="sym-header num">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 18, fontWeight: 700 }}>BTCUSDT</span>
                  <span className="micro-badge">永续</span>
                </div>
                <div>
                  <div
                    style={{
                      fontSize: 20,
                      fontWeight: 700,
                      color: btcTick
                        ? btcPct >= 0
                          ? 'var(--color-Buy)'
                          : 'var(--color-Sell)'
                        : 'var(--color-TertiaryText)',
                      lineHeight: '22px',
                    }}
                  >
                    {btcTick ? formatPrice(btcTick.last_price) : '--'}
                  </div>
                  <div
                    style={{
                      fontSize: 11,
                      color: btcTick
                        ? btcPct >= 0
                          ? 'var(--color-Buy)'
                          : 'var(--color-Sell)'
                        : 'var(--color-TertiaryText)',
                    }}
                  >
                    {btcTick ? `${btcPct >= 0 ? '+' : ''}${btcPct.toFixed(2)}%` : '等待实时行情'}
                  </div>
                </div>
                <div className="sym-stat">
                  <span className="sym-stat-k">24h最高价</span>
                  <span className="sym-stat-v">{btcTick ? formatPrice(btcTick.high_price) : '--'}</span>
                </div>
                <div className="sym-stat">
                  <span className="sym-stat-k">24h最低价</span>
                  <span className="sym-stat-v">{btcTick ? formatPrice(btcTick.low_price) : '--'}</span>
                </div>
                <div className="sym-stat">
                  <span className="sym-stat-k dashed-lbl">24h成交额(USDT)</span>
                  <span className="sym-stat-v">
                    {btcTick ? `${(btcTick.quote_volume / 1e8).toFixed(2)}亿` : '--'}
                  </span>
                </div>
                <div className="sym-stat">
                  <span className="sym-stat-k dashed-lbl">语音电话防骚扰锁</span>
                  <span className="sym-stat-v" style={{ color: 'var(--color-PrimaryYellow)' }}>
                    {settings.phone_cooldown_secs}s 冷却
                  </span>
                </div>
              </div>

              <div
                style={{
                  height: 34,
                  padding: '0 12px',
                  borderBottom: '1px solid var(--color-LineSubtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="bn-pill-tab active">
                    图表
                  </button>
                  <button type="button" className="bn-pill-tab" onClick={() => setSection('data')}>
                    交易数据
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={showTraderOverlay}
                      onChange={(e) => setShowTraderOverlay(e.target.checked)}
                      style={{ accentColor: '#FCD535' }}
                    />
                    <span style={{ color: 'var(--color-SecondaryText)' }}>带单员买卖点与均价线</span>
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={showLiqOverlay}
                      onChange={(e) => setShowLiqOverlay(e.target.checked)}
                      style={{ accentColor: '#FCD535' }}
                    />
                    <span style={{ color: 'var(--color-SecondaryText)' }}>CoinGlass 清算密集带</span>
                  </label>
                </div>
              </div>

              <div className="chart-body">
                <div className="draw-bar">
                  <DrawBarIcons />
                </div>
                <div style={{ position: 'relative', width: '100%', height: '100%' }}>
                  <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
                </div>
              </div>
            </div>

            <div className="f-panel" style={{ minHeight: 165 }}>
              <div
                style={{
                  height: 36,
                  padding: '0 12px',
                  borderBottom: '1px solid var(--color-LineSubtle)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <button
                  type="button"
                  className={`bn-pill-tab ${bottomTab === 'alerts' ? 'active' : ''}`}
                  onClick={() => setBottomTab('alerts')}
                >
                  最近信号与电话触发日志 ({alertHistory.length})
                </button>
                <button
                  type="button"
                  className={`bn-pill-tab ${bottomTab === 'watched_positions' ? 'active' : ''}`}
                  onClick={() => setBottomTab('watched_positions')}
                >
                  监控带单持仓 ({allWatchedPositions.length})
                </button>
              </div>
              {bottomTab === 'alerts' ? (
                <table className="bn-tbl num">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>标的</th>
                      <th>事件标题</th>
                      <th>摘要</th>
                      <th>已投递通道</th>
                    </tr>
                  </thead>
                  <tbody>
                    {alertHistory.map((item) => (
                      <tr key={item.event.id}>
                        <td>{new Date(item.event.timestamp_ms).toLocaleTimeString('zh-CN', { hour12: false })}</td>
                        <td><b>{item.event.symbol ?? 'SYS'}</b></td>
                        <td style={{ color: 'var(--color-PrimaryYellow)', fontWeight: 600 }}>{item.event.title}</td>
                        <td>{item.event.summary}</td>
                        <td>{item.delivered_channels.join(', ') || '本机置顶弹窗'}</td>
                      </tr>
                    ))}
                    {alertHistory.length === 0 && (
                      <tr>
                        <td colSpan={5} style={{ color: 'var(--color-TertiaryText)' }}>
                          暂无历史信号，可点击右上角“模拟信号弹窗”或打开通知中枢拨打测试电话验证全链路。
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="bn-tbl num">
                  <thead>
                    <tr>
                      <th>带单员</th>
                      <th>合约</th>
                      <th>方向 · 面板杠杆</th>
                      <th>持仓数量</th>
                      <th>开仓均价</th>
                      <th>标记价格</th>
                      <th>未实现盈亏 (ROE)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allWatchedPositions.map((row) => (
                      <tr key={`${row.portfolioId}-${row.pos.symbol}-${row.pos.side}`}>
                        <td style={{ fontWeight: 600 }}>{row.nickname}</td>
                        <td>
                          <b>{row.pos.symbol}</b>{' '}
                          {row.pos.is_hidden_penetrated && (
                            <span className="bn-badge-tag">隐藏已穿透</span>
                          )}
                        </td>
                        <td
                          style={{
                            color: row.pos.side === 'Long' ? 'var(--color-Buy)' : 'var(--color-Sell)',
                            fontWeight: 600,
                          }}
                        >
                          {row.pos.side === 'Long' ? '做多' : '做空'}{' '}
                          {row.pos.leverage
                            ? `${row.pos.leverage_inferred ? '~' : ''}${row.pos.leverage}x`
                            : '全仓'}
                        </td>
                        <td
                          style={{
                            color: row.pos.side === 'Long' ? 'var(--color-Buy)' : 'var(--color-Sell)',
                          }}
                        >
                          {row.pos.side === 'Long' ? '+' : '-'}
                          {row.pos.qty.toLocaleString('en-US', {
                            minimumFractionDigits: 3,
                            maximumFractionDigits: 4,
                          })}
                        </td>
                        <td>{row.pos.entry_price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</td>
                        <td>{row.pos.mark_price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</td>
                        <td
                          style={{
                            color: row.pos.unrealized_pnl >= 0 ? 'var(--color-Buy)' : 'var(--color-Sell)',
                            fontWeight: 600,
                          }}
                        >
                          {row.pos.unrealized_pnl >= 0 ? '+' : ''}
                          {row.pos.unrealized_pnl.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT (
                          {row.pos.roe_pct >= 0 ? '+' : ''}
                          {row.pos.roe_pct.toFixed(2)}%)
                        </td>
                      </tr>
                    ))}
                    {allWatchedPositions.length === 0 && (
                      <tr>
                        <td colSpan={7} style={{ color: 'var(--color-TertiaryText)' }}>
                          暂无监控带单持仓，可在“跟单交易”页将带单员加入重点监控。
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          <div className="mid-ob-col" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div className="f-panel" style={{ paddingBottom: 6 }}>
              <div
                style={{
                  height: 34,
                  padding: '0 12px',
                  borderBottom: '1px solid var(--color-LineSubtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <span className="bn-pill-tab active">订单簿</span>
              </div>
              <div
                style={{
                  height: 30,
                  padding: '0 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <DepthBothIcon />
                  <DepthBidOnlyIcon />
                  <DepthAskOnlyIcon />
                </div>
                <span className="num" style={{ fontWeight: 600 }}>0.1</span>
              </div>
              <div className="ob-row" style={{ color: 'var(--color-TertiaryText)', fontSize: 11 }}>
                <span>价格(USDT)</span>
                <span style={{ textAlign: 'right' }}>数量(BTC)</span>
                <span style={{ textAlign: 'right' }}>合计</span>
              </div>
              <div className="num">
                {asks.map((row) => (
                  <div key={row.price} className="ob-row">
                    <div
                      className="ob-bar"
                      style={{ width: `${row.pct}%`, background: 'var(--color-DepthSellBg)' }}
                    />
                    <span style={{ color: 'var(--color-Sell)', zIndex: 1 }}>{formatPrice(row.price)}</span>
                    <span style={{ textAlign: 'right', zIndex: 1 }}>{row.qty.toFixed(3)}</span>
                    <span style={{ textAlign: 'right', zIndex: 1 }}>{row.total.toFixed(2)}</span>
                  </div>
                ))}
              </div>
              <div
                className="num"
                style={{
                  height: 36,
                  padding: '0 12px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 17,
                  fontWeight: 700,
                  color: btcTick
                    ? btcPct >= 0
                      ? 'var(--color-Buy)'
                      : 'var(--color-Sell)'
                    : 'var(--color-TertiaryText)',
                }}
              >
                {btcTick ? formatPrice(btcTick.last_price) : '--'}
              </div>
              <div className="num">
                {bids.map((row) => (
                  <div key={row.price} className="ob-row">
                    <div
                      className="ob-bar"
                      style={{ width: `${row.pct}%`, background: 'var(--color-DepthBuyBg)' }}
                    />
                    <span style={{ color: 'var(--color-Buy)', zIndex: 1 }}>{formatPrice(row.price)}</span>
                    <span style={{ textAlign: 'right', zIndex: 1 }}>{row.qty.toFixed(3)}</span>
                    <span style={{ textAlign: 'right', zIndex: 1 }}>{row.total.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="f-panel" style={{ flex: 1, padding: '8px 12px', overflowY: 'auto' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <span style={{ fontWeight: 600 }}>市场异动 (短线精灵)</span>
                <button
                  type="button"
                  className="bn-tiny-btn"
                  onClick={() => setSection('data')}
                >
                  全部异动
                </button>
              </div>
              <div className="num" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {elfAnomalies.slice(0, 6).map((item) => (
                  <div
                    key={item.id}
                    style={{
                      padding: '4px 6px',
                      borderRadius: 4,
                      background: 'var(--color-CardBg)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                      <b style={{ color: item.is_bullish ? 'var(--color-Buy)' : 'var(--color-Sell)' }}>
                        {item.symbol}
                      </b>
                      <span style={{ color: 'var(--color-TertiaryText)' }}>
                        {new Date(item.timestamp_ms).toLocaleTimeString('zh-CN', { hour12: false })}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 11,
                        color: item.is_bullish ? 'var(--color-Buy)' : 'var(--color-Sell)',
                      }}
                    >
                      {item.headline}
                    </div>
                  </div>
                ))}
                {elfAnomalies.length === 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span><b>BTCUSDT</b> 实时异动扫描</span>
                    <span style={{ color: hasLiveTicks ? 'var(--color-Buy)' : 'var(--color-TertiaryText)' }}>
                      {hasLiveTicks ? '监控活跃' : '等待行情流...'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="f-panel" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <span className="bn-tiny-btn" style={{ display: 'inline-flex', alignItems: 'center' }}>全仓</span>
              <span className="bn-tiny-btn num" style={{ display: 'inline-flex', alignItems: 'center' }}>10x</span>
              <span className="bn-tiny-btn" style={{ display: 'inline-flex', alignItems: 'center' }}>双</span>
            </div>

            <div style={{ fontWeight: 700, fontSize: 13 }}>按带单员实际杠杆比例算仓</div>
            <div>
              <div style={{ color: 'var(--color-TertiaryText)', marginBottom: 4 }}>我的参考本金</div>
              <div className="bn-field num">
                <input
                  aria-label="我的参考本金"
                  value={capitalInput}
                  onChange={(e) => setCapitalInput(e.target.value)}
                />
                <span>USDT</span>
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--color-TertiaryText)' }}>
                <span>跟单比例</span>
                <span className="num" style={{ color: 'var(--color-PrimaryText)' }}>
                  {Math.round(copyRatio * 100)}%
                </span>
              </div>
              <div className="diamond-slider">
                {[0.25, 0.5, 0.75, 1.0, 1.25].map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-label={`跟单比例 ${r}`}
                    className={`d-stop ${copyRatio >= r ? 'active' : ''}`}
                    onClick={() => setCopyRatio(r)}
                  />
                ))}
              </div>
            </div>

            <div
              className="num"
              style={{
                background: 'var(--color-CardBg)',
                borderRadius: 8,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--color-TertiaryText)' }}>
                  对标{activeBenchSnap ? ` (${activeBenchSnap.nickname})` : '实际动态杠杆'}
                </span>
                <b style={{ color: 'var(--color-Buy)' }}>~{benchmarkEffLev.toFixed(2)}x</b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--color-TertiaryText)' }}>建议折算数量</span>
                <b style={{ color: 'var(--color-BtnBg)' }}>
                  {btcTick ? `${suggestedBtcQty.toFixed(3)} BTC` : '--'}
                </b>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--color-TertiaryText)' }}>折合名义仓位</span>
                <span>{suggestedNotional.toLocaleString('en-US', { maximumFractionDigits: 2 })} USDT</span>
              </div>
            </div>

            <button
              type="button"
              className="bn-btn-yellow"
              style={{ width: '100%', height: 36 }}
              onClick={() => setDrawerOpen(true)}
            >
              配置飞书 / 微信 / 语音电话直呼
            </button>
          </div>
        </main>
      )}

      {section === 'copy' && (
        <CopyTradingView
          bridge={bridge}
          watched={watchedTraders}
          cachedSnapshots={traderSnapshots}
          onRefreshWatched={(next) => {
            setWatchedTraders(next);
            if (next.length > 0 && !benchmarkTraderId) {
              setBenchmarkTraderId(next[0].portfolio_id);
            }
          }}
          onCacheSnapshot={(snap) =>
            setTraderSnapshots((prev) => ({ ...prev, [snap.portfolio_id]: snap }))
          }
          onSelectTraderForFutures={(pid) => {
            setBenchmarkTraderId(pid);
            setBottomTab('watched_positions');
            setSection('futures');
          }}
        />
      )}

      {section === 'data' && (
        <AnomalyRadarView
          bridge={bridge}
          elfItems={elfAnomalies}
          liveLiqs={liveLiqs}
          rules={priceRules}
          ruleConfig={anomalyConfig}
          voicePhoneEnabled={settings.voice_phone_enabled}
          onOpenSettingsDrawer={() => setDrawerOpen(true)}
          onRefreshRules={setPriceRules}
          onRefreshConfig={setAnomalyConfig}
          onOverviewLoaded={setBtcDerivatives}
        />
      )}

      {section !== 'futures' && section !== 'copy' && section !== 'data' && (
        <main style={{ maxWidth: 1200, margin: '24px auto', padding: '0 16px 64px' }}>
          <div
            style={{
              background: 'var(--color-BasicBg)',
              border: '1px solid var(--color-Line)',
              borderRadius: 16,
              padding: 24,
            }}
          >
            <h2 style={{ fontSize: 20, fontWeight: 700 }}>
              {section === 'square' && '1:1 币安广场纯浏览终端 · 支持查看完整短帖与公开评论区 (M5 实装模块)'}
              {section === 'academy' && '币安交易学院 · 12 课仓位风控实战演练 (M6 实装模块)'}
            </h2>
            <p style={{ color: 'var(--color-SecondaryText)', marginTop: 8 }}>
              当前 M1–M3 已完成免梯多域名网络、跟单隐藏穿透与操作时间线、币coin短线精灵 × CoinGlass 衍生品筹码墙及国内直呼语音电话预警。
            </p>
          </div>
        </main>
      )}

      {!isMobile ? (
        <footer className="bn-footer num">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {allEndpointsUnhealthy ? (
              <span style={{ color: 'var(--color-Sell)' }}>● 网络连接异常 (点击右上角诊断节点)</span>
            ) : (
              <span style={{ color: 'var(--color-Buy)' }}>
                ● 系统连接稳定
                {bestHealthyEndpoint && bestHealthyEndpoint.latency_ms !== null
                  ? ` (${bestHealthyEndpoint.via_proxy ? '代理连通' : '免梯直连'} ${bestHealthyEndpoint.latency_ms}ms)`
                  : ''}
              </span>
            )}
            <span>
              BTCUSDT{' '}
              <span style={{ color: btcTick ? 'var(--color-Buy)' : 'var(--color-TertiaryText)' }}>
                {btcTick ? formatPrice(btcTick.last_price) : '--'}
              </span>
            </span>
          </div>
          <div style={{ display: 'flex', gap: 16 }}>
            <span>
              语音电话直呼: {settings.voice_phone_enabled ? '已开启' : '待启用'}
            </span>
            <span>冷却锁: {settings.phone_cooldown_secs}s</span>
          </div>
        </footer>
      ) : (
        <nav className="m-tabbar" aria-label="手机端底部导航">
          <button
            type="button"
            className={`m-tab ${section === 'data' ? 'active' : ''}`}
            onClick={() => setSection('data')}
          >
            <MobileTabIcon kind="data" />
            <span>异动电话</span>
          </button>
          <button
            type="button"
            className={`m-tab ${section === 'copy' ? 'active' : ''}`}
            onClick={() => setSection('copy')}
          >
            <MobileTabIcon kind="copy" />
            <span>跟单穿透</span>
          </button>
          <button
            type="button"
            className={`m-tab ${section === 'futures' ? 'active' : ''}`}
            onClick={() => setSection('futures')}
          >
            <MobileTabIcon kind="futures" />
            <span>合约</span>
          </button>
          <button
            type="button"
            className={`m-tab ${section === 'square' ? 'active' : ''}`}
            onClick={() => setSection('square')}
          >
            <MobileTabIcon kind="square" />
            <span>广场</span>
          </button>
          <button
            type="button"
            className={`m-tab ${section === 'academy' ? 'active' : ''}`}
            onClick={() => setSection('academy')}
          >
            <MobileTabIcon kind="academy" />
            <span>学院</span>
          </button>
        </nav>
      )}

      {activeToast && settings.popup_enabled && (
        <SignalToast event={activeToast} onDismiss={() => setActiveToast(null)} />
      )}

      <NotificationAndNetDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        settings={settings}
        onSaveSettings={handleSaveSettings}
        bridge={bridge}
      />
    </div>
  );
}
