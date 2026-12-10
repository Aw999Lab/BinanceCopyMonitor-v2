import type { TraderFullSnapshot } from '../../bridge/types';
import { formatFixed, formatLocaleNumber, isFiniteNumber } from '../../utils/priceFormat';

export type TraderTagTone = 'neutral' | 'caution' | 'risk';

export interface LocalizedTraderTag {
  label: string;
  title: string;
  tone: TraderTagTone;
}

interface TagMeta {
  label: string;
  title: string;
  tone: TraderTagTone;
}

const TRADER_TAG_META: Record<string, TagMeta> = {
  API_KEY_TRADE: {
    label: 'API 实盘',
    title: 'API 实盘：通过 API 接口自动或量化执行策略交易',
    tone: 'neutral',
  },
  API: {
    label: 'API 实盘',
    title: 'API 实盘：通过 API 接口自动或量化执行策略交易',
    tone: 'neutral',
  },
  TRADFI: {
    label: '传统金融合约',
    title: '传统金融合约：交易覆盖黄金、外汇、股指等传统金融资产永续合约',
    tone: 'neutral',
  },
  HIGH_LEVERAGE: {
    label: '高杠杆风险',
    title: '高杠杆风险：近期开仓杠杆偏高，净值波动与强平风险较高',
    tone: 'risk',
  },
  高杠杆: {
    label: '高杠杆风险',
    title: '高杠杆风险：近期开仓杠杆偏高，净值波动与强平风险较高',
    tone: 'risk',
  },
  高杠杆风险: {
    label: '高杠杆风险',
    title: '高杠杆风险：近期开仓杠杆偏高，净值波动与强平风险较高',
    tone: 'risk',
  },
  MEDIUM_LEVERAGE: {
    label: '10x-20x 杠杆',
    title: '中高杠杆：常用 10 倍至 20 倍杠杆进行合约交易',
    tone: 'caution',
  },
  '10X_TO_20X_LEVERAGE': {
    label: '10x-20x 杠杆',
    title: '中高杠杆：常用 10 倍至 20 倍杠杆进行合约交易',
    tone: 'caution',
  },
  '10X_20X_LEVERAGE': {
    label: '10x-20x 杠杆',
    title: '中高杠杆：常用 10 倍至 20 倍杠杆进行合约交易',
    tone: 'caution',
  },
  '10_20X_LEVERAGE': {
    label: '10x-20x 杠杆',
    title: '中高杠杆：常用 10 倍至 20 倍杠杆进行合约交易',
    tone: 'caution',
  },
  '10_倍至_20_倍杠杆': {
    label: '10x-20x 杠杆',
    title: '中高杠杆：常用 10 倍至 20 倍杠杆进行合约交易',
    tone: 'caution',
  },
  '10倍至20倍杠杆': {
    label: '10x-20x 杠杆',
    title: '中高杠杆：常用 10 倍至 20 倍杠杆进行合约交易',
    tone: 'caution',
  },
  LOW_LEVERAGE: {
    label: '低杠杆',
    title: '低杠杆：常用较低杠杆倍数，仓位风险相对可控',
    tone: 'neutral',
  },
  低杠杆: {
    label: '低杠杆',
    title: '低杠杆：常用较低杠杆倍数，仓位风险相对可控',
    tone: 'neutral',
  },
  MOST_RESILIENT: {
    label: '高韧性/抗回撤',
    title: '高韧性/抗回撤：在剧烈行情下回撤控制与修复能力较强',
    tone: 'neutral',
  },
  极具韧性: {
    label: '高韧性/抗回撤',
    title: '高韧性/抗回撤：在剧烈行情下回撤控制与修复能力较强',
    tone: 'neutral',
  },
  WHALE_MANAGER: {
    label: '大额资金带单',
    title: '大额资金带单：管理或自有带单资金规模较大的头部交易员',
    tone: 'neutral',
  },
  WHALE: {
    label: '大额资金带单',
    title: '大额资金带单：管理或自有带单资金规模较大的头部交易员',
    tone: 'neutral',
  },
  高净值人士: {
    label: '大额资金带单',
    title: '大额资金带单：管理或自有带单资金规模较大的头部交易员',
    tone: 'neutral',
  },
  TOP_PERFORMER: {
    label: '绩优带单',
    title: '绩优带单：近阶段综合收益表现位居榜单前列',
    tone: 'neutral',
  },
  MONEY_MAKER: {
    label: '盈利达人',
    title: '盈利达人：累计带单盈利能力突出的交易员',
    tone: 'neutral',
  },
  MASTER: {
    label: '大师带单',
    title: '大师带单：历史带单经验丰富的交易员',
    tone: 'neutral',
  },
  EXPERT: {
    label: '专家带单',
    title: '专家带单：具备较高策略成熟度的交易员',
    tone: 'neutral',
  },
  NEW_TRADER: {
    label: '新锐带单',
    title: '新锐带单：近期表现突出的新晋带单员',
    tone: 'neutral',
  },
  NEW_TALENT: {
    label: '新锐带单',
    title: '新锐带单：近期表现突出的新晋带单员',
    tone: 'neutral',
  },
  STEADY: {
    label: '稳健型',
    title: '稳健型：收益曲线相对平稳、风险控制偏保守',
    tone: 'neutral',
  },
  STEADY_EDDY: {
    label: '稳健型',
    title: '稳健型：收益曲线相对平稳、风险控制偏保守',
    tone: 'neutral',
  },
  CONSERVATIVE: {
    label: '稳健型',
    title: '稳健型：收益曲线相对平稳、风险控制偏保守',
    tone: 'neutral',
  },
  AGGRESSIVE: {
    label: '激进型',
    title: '激进型：收益弹性较高但波动与回撤也更大',
    tone: 'caution',
  },
  LOW_RISK: {
    label: '低风险',
    title: '低风险：历史回撤与杠杆水平整体偏低',
    tone: 'neutral',
  },
  MEDIUM_RISK: {
    label: '中风险',
    title: '中风险：具备一定杠杆与净值波动特征',
    tone: 'caution',
  },
  HIGH_RISK: {
    label: '高风险',
    title: '高风险：策略波动或杠杆较高，需注意仓位配比',
    tone: 'risk',
  },
  LOW_DRAWDOWN: {
    label: '低回撤',
    title: '低回撤：历史最大回撤控制表现较好',
    tone: 'neutral',
  },
  HIGH_WIN_RATE: {
    label: '高胜率',
    title: '高胜率：历史平仓胜率处于较高水平',
    tone: 'neutral',
  },
  HIGH_FREQUENCY: {
    label: '高频交易',
    title: '高频交易：交易频次较高，偏向短线或高频策略',
    tone: 'neutral',
  },
  SMART_MONEY: {
    label: '聪明钱',
    title: '聪明钱：具备较高胜率或资金择时优势的交易员',
    tone: 'neutral',
  },
};

const POSITION_STATUS_LABELS: Record<string, string> = {
  PARTIALLY_CLOSED: '部分平仓',
  ALL_CLOSED: '全部平仓',
  CLOSED: '已平仓',
  OPEN: '持仓中',
  ACTIVE: '进行中',
};

function normalizeTagKey(rawTag: string): string {
  return rawTag.trim().replace(/[\s_-]+/g, '_').toUpperCase();
}

/** Maps upstream Binance copy-trading tag keys/enums to natural Simplified Chinese metadata. */
export function formatTraderTagMeta(rawTag: string): LocalizedTraderTag | null {
  const trimmed = rawTag.trim();
  if (!trimmed) return null;
  const meta = TRADER_TAG_META[normalizeTagKey(trimmed)];
  if (meta) return meta;
  return { label: trimmed, title: trimmed, tone: 'neutral' };
}

/** Maps upstream Binance copy-trading tag keys/enums to natural Simplified Chinese labels. */
export function formatTraderTag(rawTag: string): string {
  return formatTraderTagMeta(rawTag)?.label ?? '';
}

/** Formats and deduplicates a trader's tag list while preserving order. */
export function formatTraderTags(tags: readonly string[]): string[] {
  return formatTraderTagEntries(tags).map((t) => t.label);
}

/** Formats and deduplicates a trader's tag entries with hover tooltips and risk tones. */
export function formatTraderTagEntries(tags: readonly string[]): LocalizedTraderTag[] {
  const seen = new Set<string>();
  const result: LocalizedTraderTag[] = [];
  for (const raw of tags) {
    const meta = formatTraderTagMeta(raw);
    if (!meta || seen.has(meta.label)) continue;
    seen.add(meta.label);
    result.push(meta);
  }
  return result;
}

export function traderTagColor(tone: TraderTagTone): string | undefined {
  if (tone === 'risk') return 'var(--color-Sell)';
  if (tone === 'caution') return 'var(--color-PrimaryYellow)';
  return undefined;
}

/** Localizes upstream position history side labels (`Long`/`Short`). */
export function formatPositionSide(side: string): string {
  const key = side.trim().toUpperCase();
  if (key === 'LONG') return '做多';
  if (key === 'SHORT') return '做空';
  return side.trim() || '--';
}

/** Localizes upstream position history status badges (`Partially Closed`/`All Closed`). */
export function formatPositionStatus(status: string): string {
  const trimmed = status.trim();
  if (!trimmed) return '--';
  const key = trimmed.replace(/[\s-]+/g, '_').toUpperCase();
  return POSITION_STATUS_LABELS[key] ?? trimmed;
}

/** Localizes raw order fill direction (`BUY`/`SELL` + `LONG`/`SHORT`/`BOTH`). */
export function formatOrderDirection(side: string, positionSide: string): string {
  const sKey = side.trim().toUpperCase();
  const pKey = positionSide.trim().toUpperCase();
  const sideLabel = sKey === 'BUY' ? '买入' : sKey === 'SELL' ? '卖出' : side.trim();
  const posLabel =
    pKey === 'LONG'
      ? '做多'
      : pKey === 'SHORT'
        ? '做空'
        : pKey === 'BOTH'
          ? ''
          : positionSide.trim();
  return posLabel ? `${sideLabel} (${posLabel})` : sideLabel;
}

export interface LeverageSummaryDisplay {
  nominalText: string;
  effectiveText: string;
  nominalColor: string;
  effectiveColor: string;
}

/**
 * Formats nominal and effective leverage consistently across CopyTradingView's watched table
 * and LeadTraderDetailView, highlighting house-money (`∞`) and high-risk (`>= 10x`) states.
 */
export function formatLeverageSummaryDisplay(
  snap: TraderFullSnapshot | undefined,
): LeverageSummaryDisplay {
  if (!snap) {
    return {
      nominalText: '--',
      effectiveText: '--',
      nominalColor: 'var(--color-SecondaryText)',
      effectiveColor: 'var(--color-SecondaryText)',
    };
  }
  const hasPositions = snap.positions.length > 0;
  const prefix = !snap.position_show && hasPositions ? '~' : '';
  const nom = snap.leverage_summary.nominal_leverage;
  const eff = snap.leverage_summary.effective_leverage;

  const nominalText = isFiniteNumber(nom)
    ? `${prefix}${formatFixed(nom, 2)}x`
    : hasPositions
      ? '纯浮盈 (∞)'
      : '0.00x';

  const isInfiniteEff = !isFiniteNumber(eff) && hasPositions;
  const isHighRiskEff = isInfiniteEff || (isFiniteNumber(eff) && eff >= 10);
  const effectiveText = isFiniteNumber(eff)
    ? `${prefix}${formatFixed(eff, 2)}x`
    : hasPositions
      ? '高危 (∞)'
      : '0.00x';

  return {
    nominalText,
    effectiveText,
    nominalColor: 'var(--color-PrimaryYellow)',
    effectiveColor: isHighRiskEff ? 'var(--color-Sell)' : 'var(--color-Buy)',
  };
}

/** Localizes API time-range codes (`7D`/`30D`/`90D`) into Simplified Chinese labels (`7天`/`30天`/`90天`). */
export function formatTimeRangeZh(range: string | null | undefined, spaced = false): string {
  const norm = (range ?? '').trim().toUpperCase();
  const sep = spaced ? ' ' : '';
  switch (norm) {
    case '7D':
      return `7${sep}天`;
    case '30D':
      return `30${sep}天`;
    case '90D':
      return `90${sep}天`;
    default:
      return range?.trim() || `30${sep}天`;
  }
}

/** Formats lobby trader AUM without collapsing sub-10k accounts into `0.0万U`. */
export function formatLobbyAum(aum: unknown): string {
  if (!isFiniteNumber(aum)) return '--';
  if (Math.abs(aum) >= 10_000) {
    return `${formatFixed(aum / 10_000, 1)}万U`;
  }
  if (aum > 0 && aum < 1) {
    return '<1 U';
  }
  return `${formatLocaleNumber(aum, { maximumFractionDigits: 0 })} U`;
}

/** Returns the effective positions freshness timestamp, falling back to `fetched_at_ms` for legacy snapshots. */
export function snapshotPositionsFetchedAt(
  snap: Pick<TraderFullSnapshot, 'fetched_at_ms' | 'positions_fetched_at_ms'>,
): number {
  return snap.positions_fetched_at_ms && snap.positions_fetched_at_ms > 0
    ? snap.positions_fetched_at_ms
    : snap.fetched_at_ms;
}

