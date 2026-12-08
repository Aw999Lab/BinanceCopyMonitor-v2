import type { LobbyTraderCard } from '../../bridge/types';

export type LobbySortKey = 'PNL' | 'ROI' | 'MDD' | 'AUM';

const TIME_RANGE_LABELS: Record<string, string> = {
  '7D': '7天',
  '30D': '30天',
  '90D': '90天',
};

const SORT_TITLE_PREFIX: Record<LobbySortKey, string> = {
  PNL: '高盈亏排行',
  ROI: '高收益排行',
  MDD: '低回撤排行',
  AUM: '资产规模排行',
};

function finiteOr(value: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function compareDesc(a: number, b: number): number {
  const fa = finiteOr(a, -Infinity);
  const fb = finiteOr(b, -Infinity);
  if (fb > fa) return 1;
  if (fb < fa) return -1;
  return 0;
}

function compareAsc(a: number, b: number): number {
  const fa = finiteOr(a, Infinity);
  const fb = finiteOr(b, Infinity);
  if (fa > fb) return 1;
  if (fa < fb) return -1;
  return 0;
}

/**
 * Normalize unknown/empty sort keys to PNL so callers behave consistently.
 */
export function normalizeLobbySortKey(dataType: string): LobbySortKey {
  if (dataType === 'ROI' || dataType === 'MDD' || dataType === 'AUM') {
    return dataType;
  }
  return 'PNL';
}

/**
 * Build the section heading reflecting either active search or current sort + time window.
 */
export function getLobbySectionTitle(
  dataType: string,
  timeRange: string,
  searchQuery: string,
): string {
  if (searchQuery.trim()) {
    return '搜索结果';
  }
  const sortKey = normalizeLobbySortKey(dataType);
  const timeLabel = TIME_RANGE_LABELS[timeRange] ?? timeRange;
  return `${SORT_TITLE_PREFIX[sortKey]}（${timeLabel}）`;
}

/**
 * Return a new array of lobby cards strictly ordered by the selected sort dimension.
 * MDD sorts ascending (lowest drawdown first), while PNL/ROI/AUM sort descending.
 */
export function sortLobbyCards(
  cards: readonly LobbyTraderCard[],
  dataType: string,
): LobbyTraderCard[] {
  const sortKey = normalizeLobbySortKey(dataType);
  return [...cards].sort((a, b) => {
    switch (sortKey) {
      case 'ROI':
        return compareDesc(a.roi, b.roi) || compareDesc(a.pnl, b.pnl);
      case 'MDD':
        return compareAsc(a.mdd, b.mdd) || compareDesc(a.pnl, b.pnl);
      case 'AUM':
        return compareDesc(a.aum, b.aum) || compareDesc(a.pnl, b.pnl);
      case 'PNL':
      default:
        return compareDesc(a.pnl, b.pnl) || compareDesc(a.roi, b.roi);
    }
  });
}
