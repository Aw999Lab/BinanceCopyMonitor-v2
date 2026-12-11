import type { PositionComparisonReport } from '../../bridge/types';
import { HelpTip } from '../../design-system/HelpTip';
import { interactiveRowProps } from '../../design-system/a11y';
import {
  formatCompactDollar,
  formatFixed,
  formatPct,
  formatSignedPct,
  formatSmartPrice,
  formatSmartQty,
  isFiniteNumber,
} from '../../utils/priceFormat';
import { mapSymbolToUsdmChart } from '../../utils/symbolInput';

export interface PersonalComparePanelProps {
  personalReadonlyApiEnabled: boolean;
  comparisonReport: PositionComparisonReport | null;
  compareError: string | null;
  comparingPersonal: boolean;
  hasTargetComparePid: boolean;
  activeBenchNickname: string | null;
  copyRatio: number;
  onRunPersonalComparison: () => void;
  onChangeSymbol: (symbol: string) => void;
  onOpenDrawer: (tab?: 'notify' | 'network' | 'api') => void;
  onNavigateCopy?: () => void;
}

export function PersonalComparePanel({
  personalReadonlyApiEnabled,
  comparisonReport,
  compareError,
  comparingPersonal,
  hasTargetComparePid,
  activeBenchNickname,
  copyRatio,
  onRunPersonalComparison,
  onChangeSymbol,
  onOpenDrawer,
  onNavigateCopy,
}: PersonalComparePanelProps) {
  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      {!personalReadonlyApiEnabled ? (
        <div
          style={{
            background: 'var(--color-CardBg)',
            border: '1px solid var(--color-Line)',
            borderRadius: 8,
            padding: 14,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <b style={{ fontSize: 13 }}>个人只读 API 仓位对照默认关闭</b>
            <span style={{ color: 'var(--color-SecondaryText)', fontSize: 12 }}>
              仅在主动开启并配置只读 API Key 后，才会在本机加密沙盒内拉取您的个人持仓并与带单员做等比偏差核对。
            </span>
          </div>
          <button
            type="button"
            className="bn-btn-yellow"
            onClick={() => onOpenDrawer('api')}
          >
            配置只读个人 API
          </button>
        </div>
      ) : (
        <>
          <div
            className="num"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>
                对标带单员：<b>{comparisonReport?.trader_nickname ?? activeBenchNickname ?? '--'}</b>
              </span>
              <span>
                目标比例：<b>{Math.round(copyRatio * 100)}%</b>
              </span>
              {comparisonReport && (
                <>
                  <span>
                    个人权益 / 杠杆：
                    <b>
                      {formatCompactDollar(comparisonReport.personal_margin_balance_usdt)} ·{' '}
                      {isFiniteNumber(comparisonReport.personal_effective_leverage) ? (
                        `${formatFixed(comparisonReport.personal_effective_leverage, 2)}x`
                      ) : comparisonReport.rows.some(
                          (r) => isFiniteNumber(r.personal_qty) && r.personal_qty > 0,
                        ) ? (
                        <span style={{ color: 'var(--color-Sell)' }}>极高风险 (净值不足)</span>
                      ) : (
                        '--'
                      )}
                    </b>
                  </span>
                  <span>
                    带单权益 / 杠杆：
                    <b>
                      {formatCompactDollar(comparisonReport.trader_margin_balance_usdt)} ·{' '}
                      {isFiniteNumber(comparisonReport.trader_effective_leverage) ? (
                        `${formatFixed(comparisonReport.trader_effective_leverage, 2)}x`
                      ) : comparisonReport.rows.some(
                          (r) => isFiniteNumber(r.trader_qty) && r.trader_qty > 0,
                        ) ? (
                        <span style={{ color: 'var(--color-PrimaryYellow)' }}>极高风险 (净值不足)</span>
                      ) : (
                        '--'
                      )}
                    </b>
                  </span>
                  <span style={{ color: comparisonReport.warning_count > 0 ? 'var(--color-Sell)' : 'var(--color-Buy)', fontWeight: 700 }}>
                    已对齐 {comparisonReport.matched_count} · 偏差警报 {comparisonReport.warning_count}
                  </span>
                </>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="bn-btn-yellow"
                disabled={comparingPersonal}
                onClick={onRunPersonalComparison}
              >
                {comparingPersonal ? '对照中...' : '刷新个人持仓对照'}
              </button>
              <button
                type="button"
                className="bn-btn-gray"
                onClick={() => onOpenDrawer('api')}
              >
                API 设置
              </button>
            </div>
          </div>

          {compareError && (
            <div
              role="alert"
              style={{
                padding: '8px 10px',
                borderRadius: 6,
                background: 'var(--color-DepthSellBg)',
                border: '1px solid var(--color-Sell)',
                color: 'var(--color-Sell)',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <span>{compareError}</span>
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <button
                  type="button"
                  className="bn-tiny-btn"
                  disabled={comparingPersonal}
                  onClick={onRunPersonalComparison}
                >
                  重试
                </button>
                <button
                  type="button"
                  className="bn-tiny-btn"
                  onClick={() => onOpenDrawer('network')}
                >
                  打开免梯网络
                </button>
              </span>
            </div>
          )}

          {comparisonReport?.data_warning && (
            <div
              role="status"
              style={{
                padding: '8px 10px',
                borderRadius: 6,
                background: 'rgba(252, 213, 53, 0.1)',
                border: '1px solid rgba(252, 213, 53, 0.35)',
                color: 'var(--color-PrimaryYellow)',
                fontSize: 12,
                lineHeight: '18px',
              }}
            >
              降级提示：{comparisonReport.data_warning}
            </div>
          )}

          <div className="bn-table-scroll">
            <table className="bn-tbl num">
              <thead>
                <tr>
                  <th>合约</th>
                  <th>方向</th>
                  <th>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <span>状态</span>
                      <HelpTip
                        label="持仓偏差状态"
                        text="已对齐：仓位比例一致；漏跟缺口：带单已开而您未跟；防漏平：带单员已平仓但您仍持有，需防忘记平仓；超配重仓/欠配少跟：实际仓位高于或低于目标比例；净值待核对：带单或个人保证金余额不足，暂无法核对等比占比。"
                      />
                    </span>
                  </th>
                  <th className="num-col">带单仓位 (占比)</th>
                  <th className="num-col">个人仓位 (占比)</th>
                  <th className="num-col">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <span>占比偏差</span>
                      <HelpTip
                        label="占比偏差"
                        text="对比您的个人持仓占比与带单员目标跟单比例之间的差异：超出为超配重仓，不足为欠配少跟。"
                      />
                    </span>
                  </th>
                  <th className="num-col">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <span>均价滑点</span>
                      <HelpTip
                        label="均价滑点"
                        text="对比我方持仓开仓均价与带单员开仓均价的成交偏离：正数表示成交价差于带单员（做多买贵/做空卖低），负数表示优于带单员。"
                      />
                    </span>
                  </th>
                  <th>诊断建议</th>
                </tr>
              </thead>
              <tbody>
                {(comparisonReport?.rows ?? []).map((row) => {
                  const targetSym = mapSymbolToUsdmChart(row.symbol) ?? row.symbol.toUpperCase();
                  const statusBadge =
                    row.status === 'Matched'
                      ? { text: '已对齐', color: 'var(--color-Buy)', bg: 'var(--color-DepthBuyBg)' }
                      : row.status === 'DirectionConflict'
                        ? { text: '方向相反', color: 'var(--color-Sell)', bg: 'var(--color-DepthSellBg)' }
                        : row.status === 'MissingCopy'
                          ? { text: '漏跟缺口', color: 'var(--color-PrimaryYellow)', bg: 'var(--color-Input)' }
                          : row.status === 'ExtraPersonal'
                            ? { text: '防漏平', color: 'var(--color-Sell)', bg: 'var(--color-DepthSellBg)' }
                            : row.status === 'MarginUnavailable'
                              ? { text: '净值待核对', color: 'var(--color-PrimaryYellow)', bg: 'var(--color-Input)' }
                              : row.status === 'OverAllocated'
                                ? { text: '超配重仓', color: 'var(--color-Sell)', bg: 'var(--color-DepthSellBg)' }
                                : { text: '欠配少跟', color: 'var(--color-PrimaryYellow)', bg: 'var(--color-Input)' };
                  const diffColor =
                    row.status === 'Matched'
                      ? 'var(--color-Buy)'
                      : row.status === 'MissingCopy' ||
                          row.status === 'UnderAllocated' ||
                          row.status === 'MarginUnavailable'
                        ? 'var(--color-PrimaryYellow)'
                        : 'var(--color-Sell)';
                  return (
                    <tr
                      key={`${row.symbol}-${row.side}`}
                      {...interactiveRowProps(`切换至 ${targetSym} 合约图`, () =>
                        onChangeSymbol(targetSym),
                      )}
                    >
                      <td>
                        <b>{row.symbol}</b>
                      </td>
                      <td
                        style={{
                          color: row.side === 'Long' ? 'var(--color-Buy)' : 'var(--color-Sell)',
                          fontWeight: 600,
                        }}
                      >
                        {row.side === 'Long' ? '做多' : '做空'}
                      </td>
                      <td>
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: 4,
                            fontSize: 11,
                            fontWeight: 700,
                            color: statusBadge.color,
                            background: statusBadge.bg,
                          }}
                        >
                          {statusBadge.text}
                        </span>
                      </td>
                      <td className="num-col">
                        {isFiniteNumber(row.trader_qty) && row.trader_qty > 0
                          ? `${formatSmartQty(row.trader_qty, row.symbol)} (${formatPct(row.trader_weight_pct, 1)})`
                          : '--'}
                      </td>
                      <td className="num-col">
                        {isFiniteNumber(row.personal_qty) && row.personal_qty > 0 ? (
                          <div>
                            <div>
                              {formatSmartQty(row.personal_qty, row.symbol)} ({formatPct(row.personal_weight_pct, 1)})
                            </div>
                            {(typeof row.personal_isolated === 'boolean' ||
                              (isFiniteNumber(row.personal_liquidation_price) &&
                                row.personal_liquidation_price > 0)) && (
                              <div style={{ fontSize: 11, color: 'var(--color-TertiaryText)', marginTop: 2 }}>
                                {typeof row.personal_isolated === 'boolean'
                                  ? row.personal_isolated
                                    ? '逐仓'
                                    : '全仓'
                                  : ''}
                                {typeof row.personal_isolated === 'boolean' &&
                                isFiniteNumber(row.personal_liquidation_price) &&
                                row.personal_liquidation_price > 0
                                  ? ' · '
                                  : ''}
                                {isFiniteNumber(row.personal_liquidation_price) &&
                                row.personal_liquidation_price > 0
                                  ? `强平 ${formatSmartPrice(row.personal_liquidation_price, undefined, row.symbol)}`
                                  : ''}
                              </div>
                            )}
                          </div>
                        ) : (
                          '--'
                        )}
                      </td>
                      <td
                        className="num-col"
                        style={{
                          color: diffColor,
                          fontWeight: 600,
                        }}
                      >
                        {formatSignedPct(row.weight_diff_pct, 1)}
                      </td>
                      <td className="num-col">
                        {formatSignedPct(row.entry_slippage_pct, 2)}
                      </td>
                      <td style={{ color: 'var(--color-SecondaryText)', maxWidth: 260 }}>
                        {row.summary}
                      </td>
                    </tr>
                  );
                })}
                {!comparisonReport && !compareError && (
                  <tr>
                    <td colSpan={8} style={{ color: 'var(--color-SecondaryText)', padding: '16px 12px' }}>
                      {comparingPersonal ? (
                        '正在拉取个人只读持仓并与对标带单员计算仓位偏差...'
                      ) : !hasTargetComparePid ? (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            flexWrap: 'wrap',
                          }}
                        >
                          <span>
                            尚未选定对标带单员：请先在「跟单交易」将带单员加入监控，或在右侧计算器选择对标带单员。
                          </span>
                          {onNavigateCopy && (
                            <button
                              type="button"
                              className="bn-btn-yellow"
                              style={{ height: 28, fontSize: 12 }}
                              onClick={onNavigateCopy}
                            >
                              前往跟单交易
                            </button>
                          )}
                        </div>
                      ) : (
                        '就绪：点击上方「刷新个人持仓对照」立即核对仓位方向与占比偏差。'
                      )}
                    </td>
                  </tr>
                )}
                {comparisonReport && comparisonReport.rows.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ color: 'var(--color-TertiaryText)' }}>
                      双方当前均无活跃合约持仓。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
