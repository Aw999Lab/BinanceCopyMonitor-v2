import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultBridge } from './bridge/client';
import type {
  AlertEvent,
  AnomalyRuleConfig,
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  BcmBridge,
  DerivativesOverview,
  ElfAnomalyItem,
  EndpointHealth,
  LiquidationOrderTick,
  LobbyPage,
  PriceAlertRule,
  RuntimeProfileInfo,
  SquarePost,
  StoredAlertRecord,
  TickerTick,
  TraderFullSnapshot,
  WatchedSquareCreatorRecord,
  WatchedTraderRecord,
} from './bridge/types';
import {
  BinanceLogoSvg,
  MobileTabIcon,
  SettingsHexIcon,
  ThemeMoonIcon,
} from './design-system/icons';
import { AcademyView } from './features/academy/AcademyView';
import { AnomalyRadarView } from './features/anomaly-radar/AnomalyRadarView';
import { mergeElfAnomalies, mergeElfAnomaly } from './features/anomaly-radar/elfFeed';
import { CopyTradingView } from './features/copy-trading/CopyTradingView';
import {
  type FuturesDerivativesCacheEntry,
  type FuturesInterval,
  type FuturesMarketCacheEntry,
  type FuturesViewPrefs,
  FuturesWorkspaceView,
} from './features/futures/FuturesWorkspaceView';
import {
  type DrawerTabKind,
  NotificationAndNetDrawer,
} from './features/settings/NotificationAndNetDrawer';
import { SquareView } from './features/square/SquareView';
import {
  AutoStrategyView,
  type StrategyViewCache,
} from './features/strategy/AutoStrategyView';
import { SignalToast } from './windows/alert-overlay/SignalToast';
import { parseFuturesSymbolInput } from './utils/symbolInput';

type NavSection = 'futures' | 'copy' | 'data' | 'square' | 'academy' | 'strategy';

function mergeSquarePosts(
  primary: SquarePost[],
  secondary: SquarePost[],
  limit = 60,
): SquarePost[] {
  const merged = new Map<string, SquarePost>();
  for (const p of [...primary, ...secondary]) {
    if (!merged.has(p.id)) merged.set(p.id, p);
  }
  return Array.from(merged.values()).slice(0, limit);
}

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
  popup_enabled: false,
  feishu_enabled: false,
  wechat_pushplus_enabled: false,
  wxpusher_enabled: false,
  voice_phone_provider: 'PushPlusVoice',
  voice_phone_enabled: false,
  personal_readonly_api_enabled: false,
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

function mergeIncomingTraderSnapshot(
  prev: Record<string, TraderFullSnapshot>,
  snap: TraderFullSnapshot,
  preserveDifferentRangeMetrics: boolean,
): Record<string, TraderFullSnapshot> {
  const existing = prev[snap.portfolio_id];
  if (existing && snap.fetched_at_ms < existing.fetched_at_ms) {
    if (preserveDifferentRangeMetrics || existing.time_range === snap.time_range) {
      return prev;
    }
  }
  if (
    preserveDifferentRangeMetrics &&
    existing &&
    snap.status !== 'Closed' &&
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
}

export function App({ bridge = defaultBridge }: { bridge?: BcmBridge }) {
  const isOverlayWindow =
    typeof window !== 'undefined' && window.location.hash === '#alert-overlay';

  const [settings, setSettings] = useState<AppSettings>(INITIAL_SETTINGS);
  const settingsRef = useRef<AppSettings>(INITIAL_SETTINGS);
  const settingsHydratedRef = useRef(false);
  const settingsDirtyRef = useRef(false);
  const pendingThemeOverrideRef = useRef<AppSettings['theme'] | null>(null);
  const settingsSaveSeqRef = useRef(0);
  const [section, setSection] = useState<NavSection>('futures');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTabKind>('notify');
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [runtimeProfile, setRuntimeProfile] = useState<RuntimeProfileInfo>({
    profile: null,
    sandbox: false,
    has_alert_overlay: false,
  });
  const runtimeProfileRef = useRef<RuntimeProfileInfo>({
    profile: null,
    sandbox: false,
    has_alert_overlay: false,
  });
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [tickMap, setTickMap] = useState<Record<string, TickerTick>>({});
  const [activeToast, setActiveToast] = useState<AlertEvent | null>(null);
  const [alertHistory, setAlertHistory] = useState<StoredAlertRecord[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointHealth[]>([]);
  const [watchedTraders, setWatchedTraders] = useState<WatchedTraderRecord[]>([]);
  const [traderSnapshots, setTraderSnapshots] = useState<Record<string, TraderFullSnapshot>>({});
  const [cachedCopyLobby, setCachedCopyLobby] = useState<LobbyPage | null>(null);
  const [benchmarkTraderId, setBenchmarkTraderId] = useState<string | null>(null);
  const [elfAnomalies, setElfAnomalies] = useState<ElfAnomalyItem[]>([]);
  const [liveLiqs, setLiveLiqs] = useState<LiquidationOrderTick[]>([]);
  const [priceRules, setPriceRules] = useState<PriceAlertRule[]>([]);
  const [anomalyConfig, setAnomalyConfig] = useState<AnomalyRuleConfig>(DEFAULT_ANOMALY_CONFIG);
  const [btcDerivatives, setBtcDerivatives] = useState<DerivativesOverview | null>(null);
  const [bottomTab, setBottomTab] = useState<'alerts' | 'watched_positions' | 'personal_compare'>(
    'alerts',
  );
  const [activeSymbol, setActiveSymbol] = useState<string>('BTCUSDT');
  const [futuresInterval, setFuturesInterval] = useState<FuturesInterval>('15m');
  const futuresMarketCacheRef = useRef<Record<string, FuturesMarketCacheEntry>>({});
  const futuresDerivCacheRef = useRef<Record<string, FuturesDerivativesCacheEntry>>({});
  const futuresViewPrefsRef = useRef<Partial<FuturesViewPrefs>>({});
  const strategyCacheRef = useRef<StrategyViewCache>({
    state: null,
    secretStatus: null,
    reports: [],
    selectedReportPreset: 'RegimeAdaptive',
    btSymbol: 'BTCUSDT',
    btInterval: '15m',
  });
  const [watchedSquareCreators, setWatchedSquareCreators] = useState<WatchedSquareCreatorRecord[]>([]);
  const [squareBookmarks, setSquareBookmarks] = useState<SquarePost[]>([]);
  const [cachedSquarePosts, setCachedSquarePosts] = useState<SquarePost[]>([]);
  const [liveSquarePosts, setLiveSquarePosts] = useState<SquarePost[]>([]);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  );

  useEffect(() => {
    if (isOverlayWindow || typeof document === 'undefined') return;
    document.body.setAttribute('data-section', section);
  }, [isOverlayWindow, section]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(max-width: 767px)');
    const onChange = (ev: MediaQueryListEvent) => setIsMobile(ev.matches);
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (isOverlayWindow || section !== 'square') return;
    let active = true;
    void bridge
      .listCachedSquarePosts(60)
      .then((rows) => {
        if (!active || rows.length === 0) return;
        setCachedSquarePosts((prev) => mergeSquarePosts(rows, prev, 60));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bridge, isOverlayWindow, section]);

  useEffect(() => {
    let mounted = true;
    let unlistenTicks: (() => void) | undefined;
    let unlistenAlerts: (() => void) | undefined;
    let unlistenSilentAlerts: (() => void) | undefined;
    let unlistenSnapshots: (() => void) | undefined;
    let unlistenElf: (() => void) | undefined;
    let unlistenLiq: (() => void) | undefined;
    let unlistenDeriv: (() => void) | undefined;
    let unlistenSquarePost: (() => void) | undefined;
    let unlistenUpdateProgress: (() => void) | undefined;
    let unlistenSettingsUpdated: (() => void) | undefined;

    if (isOverlayWindow) {
      void bridge
        .getSettings()
        .then((s) => {
          if (!mounted) return;
          document.documentElement.setAttribute(
            'data-theme',
            s.theme === 'Light' ? 'light' : 'dark',
          );
          settingsRef.current = s;
          setSettings(s);
        })
        .catch(() => {});

      void bridge.onSettingsUpdated?.((s) => {
        if (!mounted) return;
        document.documentElement.setAttribute(
          'data-theme',
          s.theme === 'Light' ? 'light' : 'dark',
        );
        settingsRef.current = s;
        setSettings(s);
      }).then((fn) => {
        unlistenSettingsUpdated = fn;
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
        unlistenSettingsUpdated?.();
        unlistenAlerts?.();
        unlistenSilentAlerts?.();
      };
    }

    void bridge
      .getSettings()
      .then((s) => {
        if (!mounted) return;
        settingsHydratedRef.current = true;
        const pendingTheme = pendingThemeOverrideRef.current;
        if (pendingTheme !== null) {
          pendingThemeOverrideRef.current = null;
          const merged: AppSettings = { ...s, theme: pendingTheme };
          settingsDirtyRef.current = true;
          settingsRef.current = merged;
          setSettings(merged);
          document.documentElement.setAttribute(
            'data-theme',
            merged.theme === 'Light' ? 'light' : 'dark',
          );
          void bridge.saveSettings(merged).catch(() => {});
          return;
        }
        if (!settingsDirtyRef.current) {
          document.documentElement.setAttribute(
            'data-theme',
            s.theme === 'Light' ? 'light' : 'dark',
          );
          settingsRef.current = s;
          setSettings(s);
        }
      })
      .catch(() => {});

    void Promise.all([
      bridge.getInitialTicks(),
      bridge.listAlerts(10),
      bridge.getEndpointHealth(),
      bridge.listWatchedTraders(),
      bridge.getCachedTraderSnapshots(),
      bridge.listElfAnomalies(60),
      bridge.listPriceAlertRules(),
      bridge.getAnomalyRuleConfig(),
      bridge.listWatchedSquareCreators(),
      bridge.listSquareBookmarks(),
      bridge.listCachedSquarePosts(60),
      bridge.getCachedCopyLobby().catch(() => null),
    ]).then(([initial, rows, eps, watched, snaps, elfs, pRules, aCfg, sqCreators, sqBookmarks, sqCached, cachedLobby]) => {
      if (!mounted) return;
      const nextTicks: Record<string, TickerTick> = {};
      for (const t of initial) {
        nextTicks[t.symbol] = t;
      }
      const nextSnaps: Record<string, TraderFullSnapshot> = {};
      for (const sn of snaps) {
        nextSnaps[sn.portfolio_id] = sn;
      }
      setTickMap((prev) => ({ ...nextTicks, ...prev }));
      setAlertHistory(rows);
      setEndpoints(eps);
      setWatchedTraders(watched);
      setTraderSnapshots((prev) => ({ ...nextSnaps, ...prev }));
      setElfAnomalies((prev) => mergeElfAnomalies(elfs, prev, 120));
      setPriceRules(pRules);
      setAnomalyConfig(aCfg);
      setWatchedSquareCreators(sqCreators);
      setSquareBookmarks(sqBookmarks);
      setCachedSquarePosts((prev) => mergeSquarePosts(prev, sqCached, 60));
      if (cachedLobby) setCachedCopyLobby(cachedLobby);
      if (watched.length > 0) {
        setBenchmarkTraderId((prev) => prev ?? watched[0].portfolio_id);
      }
    }).catch(() => {});

    // Fetch live BTC derivatives overview independently so slow network calls never block theme/settings hydration.
    void bridge
      .getDerivativesOverview('BTCUSDT', '5m')
      .then((btcOv) => {
        if (mounted && btcOv) setBtcDerivatives(btcOv);
      })
      .catch(() => {});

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
      if (settingsRef.current.popup_enabled && !runtimeProfileRef.current.has_alert_overlay) {
        setActiveToast(ev);
      }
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
      setActiveToast((prev) =>
        prev && settingsRef.current.popup_enabled && !runtimeProfileRef.current.has_alert_overlay
          ? ev
          : null,
      );
      void bridge.listAlerts(10).then((rows) => {
        if (mounted) setAlertHistory(rows);
      });
    }).then((fn) => {
      unlistenSilentAlerts = fn;
    });

    void bridge.onTraderSnapshotUpdated((snap) => {
      if (!mounted) return;
      setTraderSnapshots((prev) => mergeIncomingTraderSnapshot(prev, snap, true));
    }).then((fn) => {
      unlistenSnapshots = fn;
    });

    void bridge.onElfAnomalyEvent((item) => {
      if (!mounted) return;
      setElfAnomalies((prev) => mergeElfAnomaly(prev, item, 120));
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

    void bridge.onSquareNewPost((post) => {
      if (!mounted) return;
      setLiveSquarePosts((prev) => [post, ...prev.filter((p) => p.id !== post.id)].slice(0, 60));
    }).then((fn) => {
      unlistenSquarePost = fn;
    });

    void bridge.onAppUpdateProgress((progress) => {
      if (!mounted) return;
      setUpdateProgress(progress);
    }).then((fn) => {
      unlistenUpdateProgress = fn;
    });

    void bridge
      .getRuntimeProfile()
      .then((prof) => {
        if (!mounted) return;
        runtimeProfileRef.current = prof;
        setRuntimeProfile(prof);
        if (!prof.sandbox) {
          void bridge
            .checkAppUpdate()
            .then((info) => {
              if (!mounted) return;
              setUpdateInfo(info);
            })
            .catch(() => {
              // Silent background update checks never disrupt trading startup.
            });
        }
      })
      .catch(() => {
        if (!mounted) return;
        void bridge
          .checkAppUpdate()
          .then((info) => {
            if (!mounted) return;
            setUpdateInfo(info);
          })
          .catch(() => {
            // Silent background update checks never disrupt trading startup.
          });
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
      unlistenSquarePost?.();
      unlistenUpdateProgress?.();
    };
  }, [bridge, isOverlayWindow]);

  const btcTick: TickerTick | undefined = tickMap['BTCUSDT'];

  useEffect(() => {
    if (isOverlayWindow) return;
    if (!settings.popup_enabled || runtimeProfile.has_alert_overlay) {
      if (activeToast) setActiveToast(null);
      return;
    }
    if (!activeToast) return;
    const timer = window.setTimeout(() => {
      setActiveToast(null);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [activeToast, isOverlayWindow, runtimeProfile.has_alert_overlay, settings.popup_enabled]);

  const applyThemeAttribute = (theme: AppSettings['theme']) => {
    document.documentElement.setAttribute(
      'data-theme',
      theme === 'Light' ? 'light' : 'dark',
    );
  };

  const handleSaveSettings = async (next: AppSettings) => {
    const seq = ++settingsSaveSeqRef.current;
    await bridge.saveSettings(next);
    settingsDirtyRef.current = true;
    settingsHydratedRef.current = true;
    pendingThemeOverrideRef.current = null;
    if (seq === settingsSaveSeqRef.current) {
      settingsRef.current = next;
      setSettings(next);
      applyThemeAttribute(next.theme);
    } else {
      const merged: AppSettings = { ...next, theme: settingsRef.current.theme };
      settingsRef.current = merged;
      setSettings(merged);
      applyThemeAttribute(merged.theme);
      void bridge.saveSettings(merged).catch(() => {});
    }
  };

  const handleToggleTheme = async () => {
    const current = settingsRef.current;
    const baseTheme = pendingThemeOverrideRef.current ?? current.theme;
    const nextTheme = baseTheme === 'Dark' ? 'Light' : 'Dark';
    const next: AppSettings = { ...current, theme: nextTheme };
    ++settingsSaveSeqRef.current;
    settingsRef.current = next;
    setSettings(next);
    applyThemeAttribute(nextTheme);
    if (!settingsHydratedRef.current) {
      // Defer disk persistence until initial getSettings() hydrates so we never clobber saved user settings with INITIAL_SETTINGS.
      pendingThemeOverrideRef.current = nextTheme;
      return;
    }
    settingsDirtyRef.current = true;
    try {
      await bridge.saveSettings(next);
    } catch {
      // Keep immediate visual theme switch responsive even if backend persistence fails transiently.
    }
  };

  const handleTriggerDemo = async () => {
    await bridge.triggerDemoAlert();
    const rows = await bridge.listAlerts(10);
    setAlertHistory(rows);
  };

  const openDrawer = (tab: DrawerTabKind = 'notify') => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const info = await bridge.checkAppUpdate();
      setUpdateInfo(info);
    } catch (err) {
      setUpdateError(String(err));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    setInstallingUpdate(true);
    setUpdateError(null);
    setUpdateProgress({ downloaded_bytes: 0, total_bytes: null, percent: 0 });
    try {
      await bridge.installAppUpdate();
    } catch (err) {
      setUpdateError(String(err));
      setInstallingUpdate(false);
    }
  };

  const bestHealthyEndpoint = useMemo(() => {
    const healthy = endpoints.filter((e) => e.healthy);
    if (healthy.length === 0) return null;
    return [...healthy].sort(
      (a, b) => (a.latency_ms ?? Number.MAX_SAFE_INTEGER) - (b.latency_ms ?? Number.MAX_SAFE_INTEGER),
    )[0];
  }, [endpoints]);

  const allEndpointsUnhealthy = endpoints.length > 0 && endpoints.every((e) => !e.healthy);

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
              <button
                type="button"
                className={`bn-nav-item ${section === 'strategy' ? 'active' : ''}`}
                onClick={() => setSection('strategy')}
              >
                AI 策略
              </button>
            </nav>
          )}
        </div>

        <div className="bn-h-right">
          {isMobile && (
            <button
              type="button"
              className="bn-tiny-btn"
              style={
                section === 'strategy'
                  ? { borderColor: 'var(--color-PrimaryYellow)', color: 'var(--color-PrimaryYellow)' }
                  : undefined
              }
              onClick={() => setSection('strategy')}
            >
              AI策略
            </button>
          )}
          {runtimeProfile.sandbox && (
            <span
              className="micro-badge"
              style={{ color: 'var(--color-PrimaryYellow)', borderColor: 'var(--color-PrimaryYellow)' }}
              title={runtimeProfile.profile ? `沙箱配置: ${runtimeProfile.profile}` : '试用分身模式'}
            >
              试用分身
            </span>
          )}
          {!runtimeProfile.sandbox && updateInfo?.update_available && updateInfo.latest_version && (
            <button
              type="button"
              className="bn-btn-yellow num"
              style={{ height: 24, padding: '0 10px', fontSize: 12, borderRadius: 4 }}
              onClick={() => openDrawer('update')}
            >
              更新 v{updateInfo.latest_version}
            </button>
          )}
          <button
            type="button"
            className="bn-tiny-btn"
            onClick={() => void handleTriggerDemo()}
          >
            {isMobile ? '模拟信号' : '模拟信号弹窗'}
          </button>
          <button
            type="button"
            className="util-icon"
            aria-label="通知与语音电话配置"
            title="通知与语音电话配置"
            onClick={() => openDrawer('notify')}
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

      {section === 'futures' && (
        <div className="ticker-tape num">
          {TAPE_SYMBOLS.map((sym) => {
            const item = tickMap[sym];
            if (!item) {
              return (
                <button
                  key={sym}
                  type="button"
                  className={`ticker-tape-btn ${activeSymbol === sym ? 'active' : ''}`}
                  style={{ color: 'var(--color-TertiaryText)' }}
                  onClick={() => {
                    setActiveSymbol(sym);
                    setSection('futures');
                  }}
                >
                  {sym} --
                </button>
              );
            }
            const pct = calcChangePct(item);
            const up = pct >= 0;
            return (
              <button
                key={sym}
                type="button"
                className={`ticker-tape-btn ${activeSymbol === sym ? 'active' : ''}`}
                onClick={() => {
                  setActiveSymbol(sym);
                  setSection('futures');
                }}
              >
                <b style={{ color: 'var(--color-SecondaryText)', marginRight: 4 }}>{sym}</b>
                <span style={{ color: up ? 'var(--color-Buy)' : 'var(--color-Sell)', marginRight: 4 }}>
                  {formatPrice(item.last_price)}
                </span>
                <span style={{ color: up ? 'var(--color-Buy)' : 'var(--color-Sell)' }}>
                  {up ? '+' : ''}
                  {pct.toFixed(2)}%
                </span>
              </button>
            );
          })}
        </div>
      )}

      {section === 'futures' && (
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol={activeSymbol}
          onChangeSymbol={setActiveSymbol}
          interval={futuresInterval}
          onChangeInterval={setFuturesInterval}
          getCachedMarket={(key) => futuresMarketCacheRef.current[key]}
          onCacheMarket={(key, entry) => {
            futuresMarketCacheRef.current[key] = entry;
          }}
          getCachedDerivatives={(sym) => futuresDerivCacheRef.current[sym]}
          onCacheDerivatives={(sym, entry) => {
            futuresDerivCacheRef.current[sym] = entry;
          }}
          initialViewPrefs={futuresViewPrefsRef.current}
          onChangeViewPrefs={(prefs) => {
            futuresViewPrefsRef.current = prefs;
          }}
          tickMap={tickMap}
          alertHistory={alertHistory}
          watchedTraders={watchedTraders}
          traderSnapshots={traderSnapshots}
          benchmarkTraderId={benchmarkTraderId}
          onChangeBenchmarkTrader={setBenchmarkTraderId}
          elfAnomalies={elfAnomalies}
          btcDerivatives={btcDerivatives}
          onBtcDerivativesLoaded={setBtcDerivatives}
          bottomTab={bottomTab}
          onChangeBottomTab={setBottomTab}
          onNavigateCopy={() => setSection('copy')}
          onNavigateData={() => setSection('data')}
          onOpenDrawer={(tab) => openDrawer(tab ?? 'notify')}
        />
      )}

      {section === 'copy' && (
        <CopyTradingView
          bridge={bridge}
          watched={watchedTraders}
          cachedSnapshots={traderSnapshots}
          cachedLobby={cachedCopyLobby}
          onCacheLobby={setCachedCopyLobby}
          onRefreshWatched={(next) => {
            setWatchedTraders(next);
            if (next.length > 0 && !benchmarkTraderId) {
              setBenchmarkTraderId(next[0].portfolio_id);
            }
          }}
          onCacheSnapshot={(snap) =>
            setTraderSnapshots((prev) => mergeIncomingTraderSnapshot(prev, snap, false))
          }
          onSelectTraderForFutures={(pid) => {
            setBenchmarkTraderId(pid);
            const firstPosSym = traderSnapshots[pid]?.positions[0]?.symbol;
            const validPosSym = firstPosSym ? parseFuturesSymbolInput(firstPosSym) : null;
            if (validPosSym) {
              setActiveSymbol(validPosSym);
            }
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
          initialBtcOverview={btcDerivatives}
        />
      )}

      {section === 'square' && (
        <SquareView
          bridge={bridge}
          watchedCreators={watchedSquareCreators}
          bookmarks={squareBookmarks}
          cachedPosts={cachedSquarePosts}
          liveNewPosts={liveSquarePosts}
          onRefreshWatchedCreators={setWatchedSquareCreators}
          onRefreshBookmarks={setSquareBookmarks}
          onCachePosts={(posts) =>
            setCachedSquarePosts((prev) => mergeSquarePosts(posts, prev, 60))
          }
          onJumpToFuturesChart={(sym) => {
            setActiveSymbol(parseFuturesSymbolInput(sym) ?? 'BTCUSDT');
            setSection('futures');
          }}
        />
      )}

      {section === 'academy' && (
        <AcademyView onNavigateTarget={(target) => setSection(target)} />
      )}

      {section === 'strategy' && (
        <AutoStrategyView
          bridge={bridge}
          initialCache={strategyCacheRef.current}
          onCacheUpdate={(next) => {
            strategyCacheRef.current = next;
          }}
        />
      )}

      {!isMobile ? (
        section === 'futures' && (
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
        )
      ) : (
        <nav className="m-tabbar" aria-label="手机端底部导航">
          <button
            type="button"
            className={`m-tab ${section === 'data' ? 'active' : ''}`}
            aria-current={section === 'data' ? 'page' : undefined}
            onClick={() => setSection('data')}
          >
            <MobileTabIcon kind="data" />
            <span>异动电话</span>
          </button>
          <button
            type="button"
            className={`m-tab ${section === 'copy' ? 'active' : ''}`}
            aria-current={section === 'copy' ? 'page' : undefined}
            onClick={() => setSection('copy')}
          >
            <MobileTabIcon kind="copy" />
            <span>跟单穿透</span>
          </button>
          <button
            type="button"
            className={`m-tab ${section === 'futures' ? 'active' : ''}`}
            aria-current={section === 'futures' ? 'page' : undefined}
            onClick={() => setSection('futures')}
          >
            <MobileTabIcon kind="futures" />
            <span>合约</span>
          </button>
          <button
            type="button"
            className={`m-tab ${section === 'square' ? 'active' : ''}`}
            aria-current={section === 'square' ? 'page' : undefined}
            onClick={() => setSection('square')}
          >
            <MobileTabIcon kind="square" />
            <span>广场</span>
          </button>
          <button
            type="button"
            className={`m-tab ${section === 'academy' ? 'active' : ''}`}
            aria-current={section === 'academy' ? 'page' : undefined}
            onClick={() => setSection('academy')}
          >
            <MobileTabIcon kind="academy" />
            <span>学院</span>
          </button>
        </nav>
      )}

      {activeToast && settings.popup_enabled && !runtimeProfile.has_alert_overlay && (
        <SignalToast event={activeToast} onDismiss={() => setActiveToast(null)} />
      )}

      <NotificationAndNetDrawer
        open={drawerOpen}
        initialTab={drawerTab}
        onClose={() => setDrawerOpen(false)}
        settings={settings}
        onSaveSettings={handleSaveSettings}
        bridge={bridge}
        updateInfo={runtimeProfile.sandbox ? null : updateInfo}
        checkingUpdate={checkingUpdate}
        installingUpdate={installingUpdate}
        updateProgress={updateProgress}
        updateError={updateError}
        onCheckUpdate={handleCheckUpdate}
        onInstallUpdate={handleInstallUpdate}
      />
    </div>
  );
}
