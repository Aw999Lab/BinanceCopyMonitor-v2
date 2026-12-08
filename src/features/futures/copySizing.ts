import type {
  CopySizingInput,
  CopySizingResult,
  SymbolTradeSpec,
  TraderPosition,
} from '../../bridge/types';

export function defaultSymbolTradeSpec(symbol: string): SymbolTradeSpec {
  const sym = symbol.trim().toUpperCase();
  const quoteAsset = sym.endsWith('USDC') ? 'USDC' : 'USDT';
  const baseAsset = sym.replace(/(USDT|USDC)$/, '') || sym;
  if (sym === 'BTCUSDT' || sym === 'BTCUSDC') {
    return {
      symbol: sym,
      base_asset: baseAsset,
      quote_asset: quoteAsset,
      tick_size: 0.1,
      step_size: 0.001,
      min_qty: 0.001,
      min_notional: 50,
      price_precision: 1,
      quantity_precision: 3,
    };
  }
  if (sym === 'ETHUSDT' || sym === 'ETHUSDC') {
    return {
      symbol: sym,
      base_asset: baseAsset,
      quote_asset: quoteAsset,
      tick_size: 0.01,
      step_size: 0.001,
      min_qty: 0.001,
      min_notional: 20,
      price_precision: 2,
      quantity_precision: 3,
    };
  }
  if (
    sym === 'SOLUSDT' ||
    sym === 'BNBUSDT' ||
    sym === 'CLUSDT' ||
    sym === 'MUUSDT' ||
    sym === 'SNDKUSDT'
  ) {
    return {
      symbol: sym,
      base_asset: baseAsset,
      quote_asset: quoteAsset,
      tick_size: 0.01,
      step_size: 0.01,
      min_qty: 0.01,
      min_notional: 5,
      price_precision: 2,
      quantity_precision: 2,
    };
  }
  if (sym === 'DOGEUSDT') {
    return {
      symbol: sym,
      base_asset: baseAsset,
      quote_asset: quoteAsset,
      tick_size: 0.00001,
      step_size: 1,
      min_qty: 1,
      min_notional: 5,
      price_precision: 5,
      quantity_precision: 0,
    };
  }
  if (sym === 'XRPUSDT' || sym === 'SUIUSDT') {
    return {
      symbol: sym,
      base_asset: baseAsset,
      quote_asset: quoteAsset,
      tick_size: 0.0001,
      step_size: 0.1,
      min_qty: 0.1,
      min_notional: 5,
      price_precision: 4,
      quantity_precision: 1,
    };
  }
  if (sym === '1000PEPEUSDT') {
    return {
      symbol: sym,
      base_asset: baseAsset,
      quote_asset: quoteAsset,
      tick_size: 0.0000001,
      step_size: 1,
      min_qty: 1,
      min_notional: 5,
      price_precision: 7,
      quantity_precision: 0,
    };
  }
  return {
    symbol: sym,
    base_asset: baseAsset,
    quote_asset: quoteAsset,
    tick_size: 0.001,
    step_size: 0.1,
    min_qty: 0.1,
    min_notional: 5,
    price_precision: 3,
    quantity_precision: 1,
  };
}

export function quantizeToStep(value: number, step: number, precision: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const factor = 10 ** Math.min(10, Math.max(0, precision));
  if (!Number.isFinite(step) || step <= 0) {
    return Math.floor(value * factor) / factor;
  }
  const steps = Math.floor(value / step + 1e-12);
  const quantized = steps * step;
  return Math.round(quantized * factor) / factor;
}

export function calculateCopySizing(
  input: CopySizingInput,
  spec: SymbolTradeSpec,
): CopySizingResult {
  if (
    !Number.isFinite(input.user_capital_usdt) ||
    input.user_capital_usdt <= 0 ||
    !Number.isFinite(input.ref_price) ||
    input.ref_price <= 0 ||
    !Number.isFinite(input.copy_ratio) ||
    input.copy_ratio <= 0
  ) {
    return {
      suggested_qty: 0,
      suggested_notional_usdt: 0,
      stop_loss_risk_usdt: 0,
      stop_loss_capital_pct: 0,
      effective_ratio_leverage: 0,
      below_min_notional: true,
      warning: '请输入大于 0 的参考本金与有效行情价格',
    };
  }

  let targetLeverage: number;
  if (
    input.trader_position_notional_usdt !== null &&
    Number.isFinite(input.trader_position_notional_usdt) &&
    input.trader_position_notional_usdt > 0 &&
    Number.isFinite(input.trader_margin_balance_usdt) &&
    input.trader_margin_balance_usdt > 0
  ) {
    targetLeverage = input.trader_position_notional_usdt / input.trader_margin_balance_usdt;
  } else if (
    Number.isFinite(input.trader_effective_leverage) &&
    input.trader_effective_leverage > 0
  ) {
    targetLeverage = input.trader_effective_leverage;
  } else {
    targetLeverage = 1;
  }

  const rawNotional = input.user_capital_usdt * input.copy_ratio * targetLeverage;
  const rawQty = rawNotional / input.ref_price;
  const suggestedQty = quantizeToStep(rawQty, spec.step_size, spec.quantity_precision);
  const suggestedNotional = suggestedQty * input.ref_price;

  const slPct =
    Number.isFinite(input.stop_loss_pct) && input.stop_loss_pct > 0 ? input.stop_loss_pct : 0;
  const stopLossRisk = suggestedNotional * (slPct / 100);
  const stopLossCapPct = (stopLossRisk / input.user_capital_usdt) * 100;
  const effectiveRatioLev = suggestedNotional / input.user_capital_usdt;

  const belowMinNotional =
    suggestedQty < spec.min_qty || suggestedNotional < spec.min_notional;
  const warning = belowMinNotional
    ? `低于 ${spec.symbol} 最小下单要求 (最小数量 ${spec.min_qty} ${spec.base_asset} / 最小名义价值 ${spec.min_notional} USDT)，请调高本金或跟单比例`
    : null;

  return {
    suggested_qty: suggestedQty,
    suggested_notional_usdt: suggestedNotional,
    stop_loss_risk_usdt: stopLossRisk,
    stop_loss_capital_pct: stopLossCapPct,
    effective_ratio_leverage: effectiveRatioLev,
    below_min_notional: belowMinNotional,
    warning,
  };
}

export function estimatePositionLiquidationPrice(
  pos: TraderPosition,
  effectiveLeverage: number | null,
): number | null {
  if (!Number.isFinite(pos.entry_price) || pos.entry_price <= 0) {
    return null;
  }
  const lev =
    pos.leverage !== null && Number.isFinite(pos.leverage) && pos.leverage > 0
      ? pos.leverage
      : effectiveLeverage !== null && Number.isFinite(effectiveLeverage) && effectiveLeverage > 0
        ? effectiveLeverage
        : null;
  if (lev === null) return null;
  const mmr = 0.004;
  const dist = Math.max(1 / lev - mmr, 0.002);
  if (pos.side === 'Long') {
    return Math.max(0, pos.entry_price * (1 - dist));
  }
  return pos.entry_price * (1 + dist);
}
