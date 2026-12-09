import { useState } from 'react';
import type {
  SparklinePoint,
  TimelineActionKind,
  TraderFullSnapshot,
  WatchedTraderRecord,
  WatchTier,
} from '../../bridge/types';
import { Avatar } from '../../design-system/Avatar';
import { handleTablistKeyDown } from '../../design-system/a11y';
import {
  formatFixed,
  formatLocaleNumber,
  formatPct,
  formatSignedPct,
  isFiniteNumber,
} from '../../utils/priceFormat';
import {
  formatOrderDirection,
  formatPositionSide,
  formatPositionStatus,
  formatTraderTagEntries,
  traderTagColor,
} from './traderDisplay';

interface LeadDetailProps {
  snapshot: TraderFullSnapshot;
  timeRange: string;
  onChangeTimeRange: (r: string) => void;
  watchedRecord: WatchedTraderRecord | undefined;
  onUpsertWatch: (tier: WatchTier, phoneEnabled: boolean) => Promise<void>;
  onRemoveWatch: () => Promise<void>;
  onBack: () => void;
  onJumpToFuturesChart: () => void;
}

const DONUT_COLORS = ['#1E80FF', 'var(--color-PrimaryYellow)', 'var(--color-Buy)', 'var(--color-Sell)', '#8C62FF', 'var(--color-EmphasizeText)'];

function formatUsd(n: unknown): string {
  return formatLocaleNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function actionLabelAndColor(action: TimelineActionKind, side: 'Long' | 'Short'): { text: string; color: string } {
  const s = side === 'Long' ? '多' : '空';
  switch (action) {
    case 'OpenEntry':
      return { text: `首次建${s}`, color: 'var(--color-Buy)' };
    case 'AddPosition':
      return { text: `回调加${s}`, color: 'var(--color-PrimaryYellow)' };
    case 'ReduceTakeProfit':
      return { text: `减${s}止盈`, color: 'var(--color-Buy)' };
    case 'ReduceStopLoss':
      return { text: `减${s}防守`, color: 'var(--color-Sell)' };
    case 'FullClose':
      return { text: `清仓平${s}`, color: 'var(--color-SecondaryText)' };
  }
}

function DualZoneRoiChart({ points }: { points: SparklinePoint[] }) {
  const finitePoints = points.filter((p) => Number.isFinite(p.value));
  if (finitePoints.length < 2) {
    return (
      <div
        style={{
          height: 220,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--color-TertiaryText)',
        }}
      >
        暂无历史曲线数据
      </div>
    );
  }

  let minVal = 0;
  let maxVal = 0;
  for (const pt of finitePoints) {
    if (pt.value < minVal) minVal = pt.value;
    if (pt.value > maxVal) maxVal = pt.value;
  }
  const span = Math.max(1e-4, maxVal - minVal);
  const x0 = 58;
  const x1 = 700;
  const yTop = 24;
  const yBot = 192;

  const toX = (i: number) => x0 + (i / (finitePoints.length - 1)) * (x1 - x0);
  const toY = (v: number) => yBot - ((v - minVal) / span) * (yBot - yTop);
  const zeroY = toY(0);
  const showZeroLabel = Math.abs(zeroY - yTop) >= 14 && Math.abs(zeroY - yBot) >= 14;

  return (
    <svg viewBox="0 0 720 216" style={{ width: '100%', height: 216, marginTop: 10 }}>
      <line x1={x0} y1={yTop} x2={x1} y2={yTop} stroke="var(--color-LineSubtle)" strokeWidth="1" />
      <line
        x1={x0}
        y1={zeroY}
        x2={x1}
        y2={zeroY}
        stroke="var(--color-InputLine)"
        strokeDasharray="3,3"
        strokeWidth="1"
      />
      <line x1={x0} y1={yBot} x2={x1} y2={yBot} stroke="var(--color-LineSubtle)" strokeWidth="1" />
      <text x={x0 - 6} y={yTop + 4} textAnchor="end" fill="#707A8A" fontSize="11">
        {maxVal.toFixed(1)}%
      </text>
      {showZeroLabel && (
        <text x={x0 - 6} y={zeroY + 4} textAnchor="end" fill="#707A8A" fontSize="11">
          0%
        </text>
      )}
      <text x={x0 - 6} y={yBot + 4} textAnchor="end" fill="#707A8A" fontSize="11">
        {minVal.toFixed(1)}%
      </text>
      {finitePoints.slice(0, -1).map((pt, idx) => {
        const next = finitePoints[idx + 1];
        const color = (pt.value + next.value) / 2 >= 0 ? 'var(--color-Buy)' : 'var(--color-Sell)';
        return (
          <line
            key={pt.timestamp_ms + '-' + idx}
            x1={toX(idx)}
            y1={toY(pt.value)}
            x2={toX(idx + 1)}
            y2={toY(next.value)}
            stroke={color}
            strokeWidth="2.2"
          />
        );
      })}
    </svg>
  );
}

export function LeadTraderDetailView({
  snapshot,
  timeRange,
  onChangeTimeRange,
  watchedRecord,
  onUpsertWatch,
  onRemoveWatch,
  onBack,
  onJumpToFuturesChart,
}: LeadDetailProps) {
  const [bottomTab, setBottomTab] = useState<'positions' | 'timeline' | 'pos_hist' | 'orders'>(
    'positions',
  );

  const nomLev = snapshot.leverage_summary.nominal_leverage;
  const effLev = snapshot.leverage_summary.effective_leverage;
  const levPrefix = snapshot.position_show ? '' : '~';

  const totalCoinWeight =
    snapshot.coin_preferences.reduce(
      (acc, c) => acc + (isFiniteNumber(c.ratio_pct) && c.ratio_pct > 0 ? c.ratio_pct : 0),
      0,
    ) || 100;
  let cumulativeDash = 0;

  const localizedTags = formatTraderTagEntries(snapshot.tags);

  return (
    <div className="ct-container">
      <button
        type="button"
        data-testid="ct-back-to-list"
        onClick={onBack}
        style={{
          background: 'none',
          border: 'none',
          color: 'var(--color-SecondaryText)',
          cursor: 'pointer',
          fontSize: 14,
          minHeight: 36,
          padding: '6px 10px 6px 0',
          display: 'inline-flex',
          alignItems: 'center',
          marginBottom: 10,
        }}
      >
        ← 返回带单列表
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <span style={{ fontSize: 16, fontWeight: 700 }}>合约跟单</span>
        <span style={{ color: 'var(--color-Line)' }}>|</span>
        <span className="bn-pill-tab active">公域</span>
        {snapshot.status === 'Closed' && (
          <span className="micro-badge" style={{ color: 'var(--color-Sell)' }}>
            项目已关闭
          </span>
        )}
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', minWidth: 260, flex: '1 1 260px' }}>
          <Avatar name={snapshot.nickname} url={snapshot.avatar_url} size={64} borderWidth={2} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 22, fontWeight: 700, overflowWrap: 'anywhere' }}>{snapshot.nickname}</span>
              <span className="micro-badge" style={{ color: 'var(--color-PrimaryYellow)' }}>
                {snapshot.position_show ? '公开实盘' : '隐藏穿透'}
              </span>
              {localizedTags.map((tag) => (
                <span
                  key={tag.label}
                  className="micro-badge"
                  title={tag.title}
                  style={
                    traderTagColor(tag.tone)
                      ? { color: traderTagColor(tag.tone) }
                      : undefined
                  }
                >
                  {tag.label}
                </span>
              ))}
            </div>
            <div
              className="num"
              style={{
                display: 'flex',
                gap: 18,
                marginTop: 10,
                color: 'var(--color-TertiaryText)',
                flexWrap: 'wrap',
              }}
            >
              <span>
                跟单人数{' '}
                <b
                  style={{
                    color:
                      snapshot.current_copy_count >= snapshot.max_copy_count &&
                      snapshot.max_copy_count > 0
                        ? 'var(--color-Sell)'
                        : 'var(--color-PrimaryText)',
                  }}
                >
                  {snapshot.current_copy_count}/{snapshot.max_copy_count}
                </b>
              </span>
              <span>
                总跟单人数 <b style={{ color: 'var(--color-PrimaryText)' }}>{snapshot.total_copy_count}</b>
              </span>
              <span>
                历史关闭项目 <b style={{ color: 'var(--color-PrimaryText)' }}>{snapshot.close_lead_count}</b>
              </span>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 210, flex: '0 1 auto' }}>
          {!watchedRecord ? (
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="bn-btn-yellow"
                style={{ flex: 1 }}
                onClick={() => void onUpsertWatch('VipSubSecond', true)}
              >
                加入重点监控 (1s)
              </button>
              <button
                type="button"
                className="bn-btn-gray"
                onClick={() => void onUpsertWatch('StandardSilent', false)}
              >
                观察池
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={
                    watchedRecord.tier === 'VipSubSecond' ? 'bn-btn-yellow' : 'bn-btn-gray'
                  }
                  style={{ flex: 1 }}
                  onClick={() =>
                    void onUpsertWatch(
                      watchedRecord.tier === 'VipSubSecond' ? 'StandardSilent' : 'VipSubSecond',
                      watchedRecord.phone_call_enabled,
                    )
                  }
                >
                  {watchedRecord.tier === 'VipSubSecond' ? '重点监控中 (1s)' : '观察池 (15s)'}
                </button>
                <button type="button" className="bn-btn-gray" onClick={() => void onRemoveWatch()}>
                  取消监控
                </button>
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={watchedRecord.phone_call_enabled}
                  onChange={(e) => void onUpsertWatch(watchedRecord.tier, e.target.checked)}
                  style={{ accentColor: '#FCD535' }}
                />
                <span style={{ color: 'var(--color-SecondaryText)' }}>开平仓触发国内语音电话直呼</span>
              </label>
            </div>
          )}
          <button
            type="button"
            className="bn-btn-gray"
            style={{ width: '100%' }}
            onClick={onJumpToFuturesChart}
          >
            在合约K线叠图与算仓查看
          </button>
        </div>
      </div>

      {/* Exact 384px + 792px Two-Row Grid */}
      <div className="ld-grid num">
        <div className="ld-card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 18,
            }}
          >
            <span style={{ fontSize: 18, fontWeight: 700 }}>项目表现</span>
            <select
              className="ct-select"
              style={{ height: 30, fontSize: 12 }}
              value={timeRange}
              onChange={(e) => onChangeTimeRange(e.target.value)}
            >
              <option value="7D">7 天</option>
              <option value="30D">30 天</option>
              <option value="90D">90 天</option>
            </select>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 18 }}>
            <div>
              <div className="dashed-lbl">收益率</div>
              <div
                style={{
                  fontSize: 20,
                  fontWeight: 700,
                  color: isFiniteNumber(snapshot.roi_30d)
                    ? snapshot.roi_30d >= 0
                      ? 'var(--color-Buy)'
                      : 'var(--color-Sell)'
                    : 'var(--color-SecondaryText)',
                  marginTop: 4,
                }}
              >
                {formatSignedPct(snapshot.roi_30d, 2)}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="dashed-lbl" style={{ marginLeft: 'auto' }}>
                盈亏
              </div>
              <div
                style={{
                  fontSize: 20,
                  fontWeight: 700,
                  color: isFiniteNumber(snapshot.pnl_30d)
                    ? snapshot.pnl_30d >= 0
                      ? 'var(--color-Buy)'
                      : 'var(--color-Sell)'
                    : 'var(--color-SecondaryText)',
                  marginTop: 4,
                }}
              >
                {isFiniteNumber(snapshot.pnl_30d) && snapshot.pnl_30d >= 0 ? '+' : ''}
                {formatUsd(snapshot.pnl_30d)}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 13, fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="dashed-lbl">跟单者盈亏</span>
              <b
                style={{
                  color: isFiniteNumber(snapshot.copier_pnl_usdt)
                    ? snapshot.copier_pnl_usdt >= 0
                      ? 'var(--color-Buy)'
                      : 'var(--color-Sell)'
                    : 'var(--color-SecondaryText)',
                }}
              >
                {isFiniteNumber(snapshot.copier_pnl_usdt)
                  ? `${snapshot.copier_pnl_usdt >= 0 ? '+' : ''}${formatUsd(snapshot.copier_pnl_usdt)} USDT`
                  : '--'}
              </b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="dashed-lbl">夏普比率</span>
              <b>{formatFixed(snapshot.sharp_ratio, 2)}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="dashed-lbl">最大回撤</span>
              <b>{formatPct(snapshot.mdd_30d, 2)}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="dashed-lbl">胜率</span>
              <b>{formatPct(snapshot.win_rate_30d, 2)}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="dashed-lbl">获胜仓位</span>
              <b>{snapshot.win_orders}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="dashed-lbl">总仓位数量</span>
              <b>{snapshot.total_orders}</b>
            </div>
          </div>
        </div>

        <div className="ld-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="bn-pill-tab active" style={{ height: 30, padding: '0 14px', fontSize: 13 }}>
              收益率走势
            </span>
            <span style={{ color: 'var(--color-TertiaryText)' }}>{timeRange}</span>
          </div>
          <DualZoneRoiChart points={snapshot.roi_curve} />
        </div>

        <div className="ld-card">
          <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 18 }}>带单员总览</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 13, fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
              <span className="dashed-lbl">资产管理规模</span>
              <b style={{ marginLeft: 'auto', textAlign: 'right' }}>{formatUsd(snapshot.aum_usdt)} USDT</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
              <span className="dashed-lbl">跟单者总资产</span>
              <b style={{ marginLeft: 'auto', textAlign: 'right' }}>{formatUsd(snapshot.copy_aum_usdt)} USDT</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
              <span className="dashed-lbl">带单保证金余额 (实时净值)</span>
              <b style={{ marginLeft: 'auto', textAlign: 'right' }}>{formatUsd(snapshot.margin_balance_usdt)} USDT</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
              <span className="dashed-lbl">名义杠杆 (总仓位÷静态本金)</span>
              <b style={{ color: 'var(--color-PrimaryYellow)', marginLeft: 'auto', textAlign: 'right' }}>
                {isFiniteNumber(nomLev)
                  ? `${levPrefix}${nomLev.toFixed(2)}x`
                  : snapshot.positions.length > 0
                    ? '纯浮盈 (∞)'
                    : '0.00x'}
              </b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
              <span className="dashed-lbl">实际动态杠杆 (总仓位÷实时净值)</span>
              <b
                style={{
                  color:
                    (!isFiniteNumber(effLev) && snapshot.positions.length > 0) ||
                    (isFiniteNumber(effLev) && effLev >= 10)
                      ? 'var(--color-Sell)'
                      : 'var(--color-Buy)',
                  marginLeft: 'auto',
                  textAlign: 'right',
                }}
              >
                {isFiniteNumber(effLev)
                  ? `${levPrefix}${effLev.toFixed(2)}x`
                  : snapshot.positions.length > 0
                    ? '高危 (∞)'
                    : '0.00x'}
              </b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
              <span className="dashed-lbl">分润比例</span>
              <b style={{ marginLeft: 'auto', textAlign: 'right' }}>{formatPct(snapshot.profit_sharing_rate, 2)}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 12 }}>
              <span className="dashed-lbl">最小跟单金额</span>
              <b style={{ marginLeft: 'auto', textAlign: 'right' }}>
                {isFiniteNumber(snapshot.min_copy_usdt) ? `${snapshot.min_copy_usdt.toFixed(0)} USDT` : '--'}
              </b>
            </div>
          </div>
        </div>

        <div className="ld-card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 18,
            }}
          >
            <span style={{ fontSize: 18, fontWeight: 700 }}>资产偏好</span>
            <span style={{ color: 'var(--color-TertiaryText)' }}>{timeRange}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-around', flexWrap: 'wrap', gap: 16 }}>
            <svg width="156" height="156" viewBox="0 0 42 42">
              <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="var(--color-Input)" strokeWidth="6" />
              {snapshot.coin_preferences.slice(0, 6).map((coin, idx) => {
                const safeRatio = isFiniteNumber(coin.ratio_pct) && coin.ratio_pct > 0 ? coin.ratio_pct : 0;
                const pct = (safeRatio / totalCoinWeight) * 100;
                const offset = 25 - cumulativeDash;
                cumulativeDash += pct;
                return (
                  <circle
                    key={coin.asset}
                    cx="21"
                    cy="21"
                    r="15.915"
                    fill="transparent"
                    stroke={DONUT_COLORS[idx % DONUT_COLORS.length]}
                    strokeWidth="6"
                    strokeDasharray={`${pct} ${100 - pct}`}
                    strokeDashoffset={offset}
                  />
                );
              })}
            </svg>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 24px', fontSize: 12 }}>
              {snapshot.coin_preferences.slice(0, 6).map((coin, idx) => (
                <div key={coin.asset}>
                  <div
                    style={{
                      width: 12,
                      height: 3,
                      background: DONUT_COLORS[idx % DONUT_COLORS.length],
                      marginBottom: 4,
                    }}
                  />
                  <b>
                    {coin.asset} {formatPct(coin.ratio_pct, 2)}
                  </b>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom 40px Tabs: Penetrated Positions + Visual Operation Timeline */}
      <div
        style={{
          marginTop: 24,
          background: 'var(--color-BasicBg)',
          border: '1px solid var(--color-Line)',
          borderRadius: 16,
          overflow: 'hidden',
        }}
      >
        <div
          className="bn-line-tabs"
          role="tablist"
          aria-label="带单员详情标签页"
          onKeyDown={handleTablistKeyDown}
        >
          <button
            type="button"
            role="tab"
            aria-selected={bottomTab === 'positions'}
            tabIndex={bottomTab === 'positions' ? 0 : -1}
            className={`bn-line-tab ${bottomTab === 'positions' ? 'active' : ''}`}
            onClick={() => setBottomTab('positions')}
          >
            仓位 ({snapshot.positions.length} · {snapshot.position_show ? '公开' : '隐藏已穿透'})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bottomTab === 'timeline'}
            tabIndex={bottomTab === 'timeline' ? 0 : -1}
            className={`bn-line-tab ${bottomTab === 'timeline' ? 'active' : ''}`}
            onClick={() => setBottomTab('timeline')}
          >
            操作时间线 ({snapshot.timeline.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bottomTab === 'pos_hist'}
            tabIndex={bottomTab === 'pos_hist' ? 0 : -1}
            className={`bn-line-tab ${bottomTab === 'pos_hist' ? 'active' : ''}`}
            onClick={() => setBottomTab('pos_hist')}
          >
            仓位历史记录 ({snapshot.position_history.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bottomTab === 'orders'}
            tabIndex={bottomTab === 'orders' ? 0 : -1}
            className={`bn-line-tab ${bottomTab === 'orders' ? 'active' : ''}`}
            onClick={() => setBottomTab('orders')}
          >
            最新操作记录 ({snapshot.recent_orders.length})
          </button>
        </div>

        {bottomTab === 'positions' && (
          <div className="bn-table-scroll">
            <table className="bn-tbl num">
              <thead>
                <tr>
                  <th>合约</th>
                  <th>方向</th>
                  <th>面板杠杆</th>
                  <th>持仓数量</th>
                  <th>开仓均价</th>
                  <th>标记价格</th>
                  <th>未实现盈亏 (回报率)</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.positions.map((pos) => (
                  <tr key={pos.symbol + '-' + pos.side}>
                    <td>
                      <b>{pos.symbol}</b> <span className="micro-badge">永续</span>
                    </td>
                    <td style={{ color: pos.side === 'Long' ? 'var(--color-Buy)' : 'var(--color-Sell)' }}>
                      {pos.side === 'Long' ? '做多' : '做空'}
                    </td>
                    <td>
                      {isFiniteNumber(pos.leverage)
                        ? `${pos.leverage_inferred ? '~' : ''}${pos.leverage}x`
                        : '--'}
                    </td>
                    <td style={{ color: pos.side === 'Long' ? 'var(--color-Buy)' : 'var(--color-Sell)' }}>
                      {pos.side === 'Long' ? '+' : '-'}
                      {formatFixed(pos.qty, 3)}
                    </td>
                    <td>{formatUsd(pos.entry_price)}</td>
                    <td>{formatUsd(pos.mark_price)}</td>
                    <td
                      style={{
                        color: isFiniteNumber(pos.unrealized_pnl)
                          ? pos.unrealized_pnl >= 0
                            ? 'var(--color-Buy)'
                            : 'var(--color-Sell)'
                          : 'var(--color-SecondaryText)',
                        fontWeight: 600,
                      }}
                    >
                      {isFiniteNumber(pos.unrealized_pnl)
                        ? `${pos.unrealized_pnl >= 0 ? '+' : ''}${formatUsd(pos.unrealized_pnl)} USDT`
                        : '--'}{' '}
                      ({formatSignedPct(pos.roe_pct, 1)})
                    </td>
                  </tr>
                ))}
                {snapshot.positions.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ color: 'var(--color-TertiaryText)', padding: 24 }}>
                      当前空仓（近 60 天公开成交回放与历史仓位校准均无未平仓头寸）
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {bottomTab === 'timeline' && (
          <div className="num" style={{ padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 12 }}>
            {snapshot.timeline.map((node) => {
              const badge = actionLabelAndColor(node.action, node.side);
              const timeStr = isFiniteNumber(node.end_time_ms) && node.end_time_ms > 0
                ? new Date(node.end_time_ms).toLocaleString('zh-CN', { hour12: false })
                : '--';
              return (
                <div
                  key={node.id}
                  style={{
                    background: 'var(--color-CardBg)',
                    border: '1px solid var(--color-Line)',
                    borderRadius: 10,
                    padding: '14px 18px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <div>
                    <span className="micro-badge" style={{ color: badge.color, fontWeight: 700 }}>
                      {badge.text}
                      {node.fill_count > 1 ? ` (合并${node.fill_count}笔成交)` : ''}
                    </span>
                    <b style={{ marginLeft: 8, fontSize: 14 }}>{node.symbol} 永续</b>
                    <div style={{ color: 'var(--color-SecondaryText)', marginTop: 5 }}>
                      {timeStr} · 成交数量 {formatFixed(node.total_qty, 3)} @ 均价 {formatUsd(node.avg_price)}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    {isFiniteNumber(node.realized_pnl) && Math.abs(node.realized_pnl) > 1e-4 ? (
                      <b
                        style={{
                          fontSize: 14,
                          color: node.realized_pnl >= 0 ? 'var(--color-Buy)' : 'var(--color-Sell)',
                        }}
                      >
                        已锁盈亏 {node.realized_pnl >= 0 ? '+' : ''}
                        {formatUsd(node.realized_pnl)} USDT
                      </b>
                    ) : (
                      <b>持仓 {formatFixed(node.qty_before, 3)} → {formatFixed(node.qty_after, 3)}</b>
                    )}
                    <div style={{ color: 'var(--color-TertiaryText)', marginTop: 3 }}>
                      动作后仓位 {formatFixed(node.qty_after, 3)}
                      {isFiniteNumber(node.avg_cost_after) && node.avg_cost_after > 0
                        ? ` · 持仓均价 ${formatUsd(node.avg_cost_after)}`
                        : ''}
                    </div>
                  </div>
                </div>
              );
            })}
            {snapshot.timeline.length === 0 && (
              <div style={{ color: 'var(--color-TertiaryText)' }}>暂无近期操作记录</div>
            )}
          </div>
        )}

        {bottomTab === 'pos_hist' && (
          <div className="bn-table-scroll">
            <table className="bn-tbl num">
              <thead>
                <tr>
                  <th>合约</th>
                  <th>方向</th>
                  <th>杠杆</th>
                  <th>开仓均价</th>
                  <th>平仓均价</th>
                  <th>平仓盈亏</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.position_history.map((ph, idx) => (
                  <tr key={ph.symbol + '-' + ph.opened_ms + '-' + idx}>
                    <td><b>{ph.symbol}</b></td>
                    <td>{formatPositionSide(ph.side)}</td>
                    <td>{isFiniteNumber(ph.leverage) ? `${ph.leverage}x` : '--'}</td>
                    <td>{formatUsd(ph.avg_cost)}</td>
                    <td>{formatUsd(ph.avg_close_price)}</td>
                    <td
                      style={{
                        color: isFiniteNumber(ph.closing_pnl)
                          ? ph.closing_pnl >= 0
                            ? 'var(--color-Buy)'
                            : 'var(--color-Sell)'
                          : 'var(--color-SecondaryText)',
                      }}
                    >
                      {isFiniteNumber(ph.closing_pnl)
                        ? `${ph.closing_pnl >= 0 ? '+' : ''}${formatUsd(ph.closing_pnl)} USDT`
                        : '--'}
                    </td>
                    <td><span className="micro-badge">{formatPositionStatus(ph.status)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {bottomTab === 'orders' && (
          <div className="bn-table-scroll">
            <table className="bn-tbl num">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>合约</th>
                  <th>方向</th>
                  <th>成交数量</th>
                  <th>成交均价</th>
                  <th>实现盈亏</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.recent_orders.map((ord, idx) => (
                  <tr key={ord.symbol + '-' + ord.order_update_time_ms + '-' + idx}>
                    <td>
                      {isFiniteNumber(ord.order_update_time_ms) && ord.order_update_time_ms > 0
                        ? new Date(ord.order_update_time_ms).toLocaleString('zh-CN', { hour12: false })
                        : '--'}
                    </td>
                    <td><b>{ord.symbol}</b></td>
                    <td>{formatOrderDirection(ord.side, ord.position_side)}</td>
                    <td>{formatFixed(ord.executed_qty, 4)}</td>
                    <td>{formatUsd(ord.avg_price)}</td>
                    <td
                      style={{
                        color: isFiniteNumber(ord.total_pnl) && ord.total_pnl >= 0
                          ? 'var(--color-Buy)'
                          : 'var(--color-Sell)',
                      }}
                    >
                      {isFiniteNumber(ord.total_pnl) && ord.total_pnl !== 0
                        ? `${ord.total_pnl >= 0 ? '+' : ''}${formatUsd(ord.total_pnl)}`
                        : '--'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
