import { useEffect, useRef, useState } from 'react';
import type {
  BcmBridge,
  LobbyTraderCard,
  SparklinePoint,
  TraderFullSnapshot,
  WatchedTraderRecord,
  WatchTier,
} from '../../bridge/types';
import { HelpTip } from '../../design-system/HelpTip';
import { LeadTraderDetailView } from './LeadTraderDetailView';

interface CopyTradingProps {
  bridge: BcmBridge;
  watched: WatchedTraderRecord[];
  cachedSnapshots: Record<string, TraderFullSnapshot>;
  onRefreshWatched: (list: WatchedTraderRecord[]) => void;
  onCacheSnapshot: (snap: TraderFullSnapshot) => void;
  onSelectTraderForFutures: (portfolioId: string) => void;
}

const PRESET_TRADERS = [
  { id: '5108371059752839168', label: '鎏渊' },
  { id: '5075281354358777856', label: '熬鹰资本' },
  { id: '5220353268400908033', label: '首席操盘手' },
];

function MiniDualSparkline({ points }: { points: SparklinePoint[] }) {
  if (points.length < 2) {
    return <div style={{ width: 92, height: 48 }} />;
  }
  const vals = points.map((p) => p.value);
  const minV = Math.min(0, ...vals);
  const maxV = Math.max(0, ...vals);
  const span = Math.max(1e-4, maxV - minV);
  const toX = (i: number) => 2 + (i / (points.length - 1)) * 88;
  const toY = (v: number) => 44 - ((v - minV) / span) * 40;
  const zeroY = toY(0);

  return (
    <svg width="92" height="48" viewBox="0 0 92 48">
      <line x1="0" y1={zeroY} x2="92" y2={zeroY} stroke="#434C5A" strokeDasharray="2,2" strokeWidth="1" />
      {points.slice(0, -1).map((pt, idx) => {
        const nxt = points[idx + 1];
        const up = (pt.value + nxt.value) / 2 >= 0;
        return (
          <line
            key={idx}
            x1={toX(idx)}
            y1={toY(pt.value)}
            x2={toX(idx + 1)}
            y2={toY(nxt.value)}
            stroke={up ? '#2EBD85' : '#F6465D'}
            strokeWidth="1.8"
          />
        );
      })}
    </svg>
  );
}

export function CopyTradingView({
  bridge,
  watched,
  cachedSnapshots,
  onRefreshWatched,
  onCacheSnapshot,
  onSelectTraderForFutures,
}: CopyTradingProps) {
  const [lobbyTab, setLobbyTab] = useState<'all' | 'watched'>('all');
  const [timeRange, setTimeRange] = useState('30D');
  const [dataType, setDataType] = useState('PNL');
  const [hideFull, setHideFull] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [cards, setCards] = useState<LobbyTraderCard[]>([]);
  const [loadingLobby, setLoadingLobby] = useState(false);
  const [lobbyError, setLobbyError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailRange, setDetailRange] = useState('30D');
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const lobbyReqSeqRef = useRef(0);
  const detailReqSeqRef = useRef(0);

  useEffect(() => {
    const normalized = searchInput.trim().slice(0, 64);
    const timer = window.setTimeout(() => {
      setDebouncedSearch(normalized);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let cancelled = false;
    const reqSeq = ++lobbyReqSeqRef.current;
    setLoadingLobby(true);
    setLobbyError(null);
    void bridge
      .queryCopyLobby({
        page_number: 1,
        page_size: 20,
        time_range: timeRange,
        data_type: dataType,
        nickname: /^\d{15,}$/.test(debouncedSearch) ? '' : debouncedSearch,
        hide_full: hideFull,
      })
      .then((page) => {
        if (!cancelled && reqSeq === lobbyReqSeqRef.current) {
          setCards(page.items);
        }
      })
      .catch((err) => {
        if (!cancelled && reqSeq === lobbyReqSeqRef.current) {
          setLobbyError(String(err));
        }
      })
      .finally(() => {
        if (!cancelled && reqSeq === lobbyReqSeqRef.current) {
          setLoadingLobby(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, timeRange, dataType, hideFull, debouncedSearch]);

  const handleBackToLobby = () => {
    // Invalidate any in-flight detail fetch so stale responses cannot mutate lobby/next detail state.
    detailReqSeqRef.current += 1;
    setSelectedId(null);
    setDetailRange('30D');
    setLoadingDetail(false);
    setDetailError(null);
  };

  const openTraderDetail = async (portfolioId: string, range = '30D') => {
    const seq = ++detailReqSeqRef.current;
    setSelectedId(portfolioId);
    setDetailRange(range);
    setLoadingDetail(true);
    setDetailError(null);
    try {
      const snap = await bridge.getTraderSnapshot(portfolioId, range);
      if (seq !== detailReqSeqRef.current) return;
      onCacheSnapshot(snap);
    } catch (err) {
      if (seq !== detailReqSeqRef.current) return;
      const cached = cachedSnapshots[portfolioId];
      if (cached && cached.time_range && cached.time_range !== range) {
        setDetailRange(cached.time_range);
      }
      setDetailError(String(err));
    } finally {
      if (seq === detailReqSeqRef.current) {
        setLoadingDetail(false);
      }
    }
  };

  if (selectedId) {
    const activeSnap = cachedSnapshots[selectedId];
    const watchedRec = watched.find((w) => w.portfolio_id === selectedId);

    if (loadingDetail && !activeSnap) {
      return (
        <div className="ct-container">
          <button type="button" className="bn-btn-gray" onClick={handleBackToLobby}>
            ← 返回大厅
          </button>
          <div style={{ marginTop: 24, color: 'var(--color-SecondaryText)' }}>
            正在穿透回放近 60 天成交与历史仓位记录...
          </div>
        </div>
      );
    }

    if (detailError && !activeSnap) {
      return (
        <div className="ct-container">
          <button type="button" className="bn-btn-gray" onClick={handleBackToLobby}>
            ← 返回大厅
          </button>
          <div style={{ marginTop: 24, color: 'var(--color-Sell)' }}>
            获取带单主页失败：{detailError}
          </div>
        </div>
      );
    }

    if (activeSnap) {
      return (
        <>
          {detailError && (
            <div
              role="alert"
              style={{
                maxWidth: 1248,
                margin: '12px auto 0',
                padding: '8px 14px',
                borderRadius: 8,
                background: 'var(--color-DepthSellBg)',
                border: '1px solid var(--color-Sell)',
                color: 'var(--color-Sell)',
                fontSize: 12,
              }}
            >
              切换周期刷新失败：{detailError}
            </div>
          )}
          <LeadTraderDetailView
            snapshot={activeSnap}
            timeRange={detailRange}
            onChangeTimeRange={(nextRange) => {
              void openTraderDetail(selectedId, nextRange);
            }}
            watchedRecord={watchedRec}
            onUpsertWatch={async (tier: WatchTier, phoneEnabled: boolean) => {
              const nextList = await bridge.upsertWatchedTrader({
                portfolio_id: activeSnap.portfolio_id,
                nickname: activeSnap.nickname,
                avatar_url: activeSnap.avatar_url,
                tier,
                alerts_enabled: true,
                phone_call_enabled: phoneEnabled,
                added_at_ms: watchedRec?.added_at_ms ?? Date.now(),
              });
              onRefreshWatched(nextList);
            }}
            onRemoveWatch={async () => {
              const nextList = await bridge.removeWatchedTrader(activeSnap.portfolio_id);
              onRefreshWatched(nextList);
            }}
            onBack={handleBackToLobby}
            onJumpToFuturesChart={() => onSelectTraderForFutures(activeSnap.portfolio_id)}
          />
        </>
      );
    }

    // Keep detail container mounted if selectedId is active without a cached snapshot yet.
    return (
      <div className="ct-container">
        <button type="button" className="bn-btn-gray" onClick={handleBackToLobby}>
          ← 返回大厅
        </button>
        <div style={{ marginTop: 24, color: 'var(--color-SecondaryText)' }}>
          正在穿透回放近 60 天成交与历史仓位记录...
        </div>
      </div>
    );
  }

  const handleToggleCardWatch = async (card: LobbyTraderCard, isWatched: boolean) => {
    const nextList = isWatched
      ? await bridge.removeWatchedTrader(card.portfolio_id)
      : await bridge.upsertWatchedTrader({
          portfolio_id: card.portfolio_id,
          nickname: card.nickname,
          avatar_url: card.avatar_url,
          tier: 'StandardSilent',
          alerts_enabled: true,
          phone_call_enabled: false,
          added_at_ms: Date.now(),
        });
    onRefreshWatched(nextList);
  };

  const renderTraderCard = (card: LobbyTraderCard) => {
    const isWatched = watched.some((w) => w.portfolio_id === card.portfolio_id);
    return (
      <div
        key={card.portfolio_id}
        className="ct-card"
        onClick={() => void openTraderDetail(card.portfolio_id)}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: '50%',
                background: '#29313D',
                border: '1.5px solid #D89F00',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                color: 'var(--color-BtnBg)',
                overflow: 'hidden',
              }}
            >
              {card.avatar_url ? (
                <img
                  src={card.avatar_url}
                  alt={card.nickname}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : (
                card.nickname.slice(0, 1)
              )}
            </div>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>{card.nickname}</div>
              <div
                style={{
                  color: 'var(--color-TertiaryText)',
                  fontSize: 11,
                  marginTop: 2,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5z" />
                </svg>
                <span>
                  {card.current_copy_count}/{card.max_copy_count}
                </span>
                {isWatched && (
                  <span style={{ color: 'var(--color-PrimaryYellow)', marginLeft: 4 }}>
                    ● 监控中
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {card.tags.length > 0 && (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {card.tags.map((t) => (
              <span key={t} className="micro-badge">
                {t}
              </span>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ color: 'var(--color-TertiaryText)', fontSize: 11 }}>
              收益率 ({timeRange})
            </div>
            <div
              style={{
                fontSize: 20,
                fontWeight: 700,
                color: card.roi >= 0 ? 'var(--color-Buy)' : 'var(--color-Sell)',
                lineHeight: '24px',
              }}
            >
              {card.roi >= 0 ? '+' : ''}
              {card.roi.toFixed(2)}%
            </div>
            <div style={{ color: 'var(--color-SecondaryText)', fontSize: 11 }}>
              PnL {card.pnl >= 0 ? '+' : ''}
              {card.pnl.toLocaleString('en-US', { maximumFractionDigits: 0 })} U
            </div>
          </div>
          <MiniDualSparkline points={card.sparkline} />
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 6,
            paddingTop: 10,
            borderTop: '1px solid var(--color-LineSubtle)',
            fontSize: 11,
          }}
        >
          <div>
            <div style={{ color: 'var(--color-TertiaryText)' }}>AUM</div>
            <b>{(card.aum / 10000).toFixed(1)}万U</b>
          </div>
          <div>
            <div style={{ color: 'var(--color-TertiaryText)' }}>最大回撤</div>
            <b>{card.mdd.toFixed(1)}%</b>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ color: 'var(--color-TertiaryText)' }}>夏普</div>
            <b>{card.sharp_ratio !== null ? card.sharp_ratio.toFixed(2) : '--'}</b>
          </div>
        </div>

        <div className="ct-card-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="bn-btn-gray"
            style={{ height: 34, fontWeight: 600 }}
            onClick={() => void handleToggleCardWatch(card, isWatched)}
          >
            {isWatched ? '已监控' : '加入监控'}
          </button>
          <button
            type="button"
            className="bn-btn-yellow"
            style={{ height: 34 }}
            onClick={() => void openTraderDetail(card.portfolio_id)}
          >
            穿透详情
          </button>
        </div>
      </div>
    );
  };

  const hasSecondaryGroup = cards.length > 4 && !debouncedSearch && (dataType === 'PNL' || dataType === 'ROI');
  const primaryTitle = dataType === 'ROI' ? '高收益' : '高盈亏';
  const secondaryTitle = dataType === 'ROI' ? '高盈亏' : '高收益';
  const primaryCards = hasSecondaryGroup ? cards.slice(0, 4) : cards;
  const secondaryCards = hasSecondaryGroup
    ? [...cards.slice(4)].sort((a, b) => (dataType === 'ROI' ? b.pnl - a.pnl : b.roi - a.roi))
    : [];

  return (
    <div className="ct-container ct-lobby">
      <div className="ct-hero">
        <div>
          <div className="ct-hero-title">合约跟单交易</div>
          <div className="ct-hero-sub" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span>公开仓位直读 + 隐藏仓位通过 60 天成交与历史平仓记录自动回放穿透 · 三层真实杠杆透视</span>
            <HelpTip
              label="三层真实杠杆"
              text="同时展示带单员的①账户动态权益有效杠杆、②静态本金名义杠杆、③单币种持仓杠杆；避免被“面板 50x”或历史浮盈掩盖真实爆仓风险。"
            />
          </div>
        </div>

        <div className="ct-hero-card">
          <div className="ct-hero-card-head">
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-PrimaryText)' }}>
                热门带单员直达穿透
              </div>
              <div style={{ fontSize: 12, color: 'var(--color-SecondaryText)', marginTop: 3 }}>
                一键查看真实有效杠杆与 60 天操作时间线
              </div>
            </div>
            <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <rect x="2" y="2" width="32" height="32" rx="8" fill="#29313D" />
              <path d="M9 23L15 17L19 20L27 12" stroke="#FCD535" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M22 12H27V17" stroke="#2EBD85" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <div className="ct-presets-bar" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            {PRESET_TRADERS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="bn-tiny-btn"
                onClick={() => void openTraderDetail(p.id)}
              >
                {`直达: ${p.label}`}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="bn-line-tabs ct-tabs-bar" style={{ paddingLeft: 0, paddingRight: 0 }}>
        <button
          type="button"
          className={`bn-line-tab ${lobbyTab === 'all' ? 'active' : ''}`}
          onClick={() => setLobbyTab('all')}
        >
          全部公域项目
        </button>
        <button
          type="button"
          className={`bn-line-tab ${lobbyTab === 'watched' ? 'active' : ''}`}
          onClick={() => setLobbyTab('watched')}
        >
          我的监控 ({watched.length})
        </button>
      </div>

      {lobbyTab === 'all' ? (
        <>
          <div className="ct-filter-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <select
                className="ct-select"
                value={timeRange}
                onChange={(e) => setTimeRange(e.target.value)}
              >
                <option value="7D">7天</option>
                <option value="30D">30天</option>
                <option value="90D">90天</option>
              </select>
              <select
                className="ct-select"
                value={dataType}
                onChange={(e) => setDataType(e.target.value)}
              >
                <option value="PNL">盈亏额</option>
                <option value="ROI">收益率</option>
                <option value="MDD">最大回撤</option>
                <option value="AUM">资产规模</option>
              </select>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={hideFull}
                  onChange={(e) => setHideFull(e.target.checked)}
                  style={{ accentColor: '#FCD535' }}
                />
                <span>隐藏满员项目</span>
              </label>
            </div>

            <div className="ct-search-wrap" style={{ display: 'flex', gap: 8 }}>
              <div
                className="bn-field ct-search-field"
                style={{ width: 260, height: 38, background: 'var(--color-BasicBg)', borderColor: 'var(--color-Line)' }}
              >
                <input
                  placeholder="搜索交易员昵称或粘贴 Portfolio ID"
                  maxLength={64}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value.slice(0, 64))}
                  onKeyDown={(e) => {
                    const trimmed = searchInput.trim();
                    if (e.key === 'Enter' && /^\d{15,}$/.test(trimmed)) {
                      void openTraderDetail(trimmed);
                    }
                  }}
                />
              </div>
              {/^\d{15,}$/.test(searchInput.trim()) && (
                <button
                  type="button"
                  className="bn-btn-yellow"
                  style={{ height: 38 }}
                  onClick={() => void openTraderDetail(searchInput.trim())}
                >
                  直达穿透
                </button>
              )}
            </div>
          </div>

          {lobbyError && (
            <div className="ct-empty-msg" style={{ color: 'var(--color-Sell)', marginBottom: 14 }}>
              大厅加载异常：{lobbyError}
            </div>
          )}

          {primaryCards.length > 0 && (
            <section aria-label={primaryTitle}>
              <h2 className="ct-section-title">{primaryTitle}</h2>
              <div className="ct-cards-grid num">
                {primaryCards.map(renderTraderCard)}
              </div>
            </section>
          )}

          {secondaryCards.length > 0 && (
            <section aria-label={secondaryTitle}>
              <h2 className="ct-section-title">{secondaryTitle}</h2>
              <div className="ct-cards-grid num">
                {secondaryCards.map(renderTraderCard)}
              </div>
            </section>
          )}

          {!loadingLobby && cards.length === 0 && !lobbyError && (
            <div className="ct-empty-msg" style={{ color: 'var(--color-TertiaryText)' }}>
              未查询到符合筛选条件的带单项目
            </div>
          )}
        </>
      ) : (
        <div className="ct-table-wrap" style={{ marginTop: 16 }}>
          <table className="bn-tbl num">
            <thead>
              <tr>
                <th>带单员</th>
                <th>监控档位</th>
                <th>持仓数</th>
                <th>名义 / 实际杠杆</th>
                <th>电话叫醒</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {watched.map((w) => {
                const snap = cachedSnapshots[w.portfolio_id];
                const nom = snap?.leverage_summary.nominal_leverage;
                const eff = snap?.leverage_summary.effective_leverage;
                return (
                  <tr key={w.portfolio_id}>
                    <td>
                      <b
                        style={{ color: 'var(--color-PrimaryYellow)', cursor: 'pointer' }}
                        onClick={() => void openTraderDetail(w.portfolio_id)}
                      >
                        {w.nickname} →
                      </b>
                    </td>
                    <td>
                      <span className="micro-badge">
                        {w.tier === 'VipSubSecond' ? '重点 (1s)' : '观察池 (15s)'}
                      </span>
                    </td>
                    <td>{snap ? `${snap.positions.length} 个仓位` : '待同步'}</td>
                    <td>
                      {nom !== undefined && nom !== null ? `${nom.toFixed(2)}x` : '--'} /{' '}
                      <b style={{ color: 'var(--color-Buy)' }}>
                        {eff !== undefined && eff !== null ? `${eff.toFixed(2)}x` : '--'}
                      </b>
                    </td>
                    <td>{w.phone_call_enabled ? '已开启' : '关闭'}</td>
                    <td>
                      <button
                        type="button"
                        className="bn-tiny-btn"
                        onClick={() => void openTraderDetail(w.portfolio_id)}
                      >
                        穿透详情与时间线
                      </button>
                    </td>
                  </tr>
                );
              })}
              {watched.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ color: 'var(--color-TertiaryText)', padding: 24 }}>
                    尚未添加监控带单员，可在大厅点击任意交易员或粘贴 Portfolio ID 加入重点监控。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
