use bcm_core::KlineBar;

/// Computes exponential moving average series using Wilder/standard alpha `2/(period+1)`.
pub fn ema_series(values: &[f64], period: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; values.len()];
    if period == 0 || values.len() < period {
        return out;
    }
    let init: f64 = values[..period].iter().sum::<f64>() / period as f64;
    out[period - 1] = Some(init);
    let mult = 2.0 / (period as f64 + 1.0);
    let mut prev = init;
    for (idx, &v) in values.iter().enumerate().skip(period) {
        let next = (v - prev) * mult + prev;
        out[idx] = Some(next);
        prev = next;
    }
    out
}

/// Computes simple moving average ending at `end_idx` (inclusive).
pub fn sma_at(values: &[f64], end_idx: usize, period: usize) -> Option<f64> {
    if period == 0 || end_idx + 1 < period || end_idx >= values.len() {
        return None;
    }
    let slice = &values[end_idx + 1 - period..=end_idx];
    Some(slice.iter().sum::<f64>() / period as f64)
}

/// Computes Average True Range (Wilder smoothing) across `bars`.
pub fn atr_series(bars: &[KlineBar], period: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; bars.len()];
    if period == 0 || bars.len() <= period {
        return out;
    }
    let mut trs = Vec::with_capacity(bars.len());
    trs.push(bars[0].high - bars[0].low);
    for i in 1..bars.len() {
        let prev_close = bars[i - 1].close;
        let tr = (bars[i].high - bars[i].low)
            .max((bars[i].high - prev_close).abs())
            .max((bars[i].low - prev_close).abs());
        trs.push(tr);
    }
    let first: f64 = trs[1..=period].iter().sum::<f64>() / period as f64;
    out[period] = Some(first);
    let mut prev = first;
    for i in (period + 1)..bars.len() {
        let next = (prev * (period as f64 - 1.0) + trs[i]) / period as f64;
        out[i] = Some(next);
        prev = next;
    }
    out
}

/// Computes Wilder RSI series on bar closes.
pub fn rsi_series(bars: &[KlineBar], period: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; bars.len()];
    if period == 0 || bars.len() <= period {
        return out;
    }
    let mut avg_gain = 0.0_f64;
    let mut avg_loss = 0.0_f64;
    for i in 1..=period {
        let diff = bars[i].close - bars[i - 1].close;
        if diff > 0.0 {
            avg_gain += diff;
        } else {
            avg_loss += -diff;
        }
    }
    avg_gain /= period as f64;
    avg_loss /= period as f64;
    out[period] = Some(rsi_from_avgs(avg_gain, avg_loss));

    for i in (period + 1)..bars.len() {
        let diff = bars[i].close - bars[i - 1].close;
        let gain = diff.max(0.0);
        let loss = (-diff).max(0.0);
        avg_gain = (avg_gain * (period as f64 - 1.0) + gain) / period as f64;
        avg_loss = (avg_loss * (period as f64 - 1.0) + loss) / period as f64;
        out[i] = Some(rsi_from_avgs(avg_gain, avg_loss));
    }
    out
}

fn rsi_from_avgs(avg_gain: f64, avg_loss: f64) -> f64 {
    if avg_loss <= 1e-12 {
        return if avg_gain <= 1e-12 { 50.0 } else { 100.0 };
    }
    let rs = avg_gain / avg_loss;
    100.0 - (100.0 / (1.0 + rs))
}

/// Computes Bollinger Bands `(lower, middle, upper)` at `end_idx` using population std dev.
pub fn bollinger_at(bars: &[KlineBar], end_idx: usize, period: usize, mult: f64) -> Option<(f64, f64, f64)> {
    if period == 0 || end_idx + 1 < period || end_idx >= bars.len() {
        return None;
    }
    let slice = &bars[end_idx + 1 - period..=end_idx];
    let mean = slice.iter().map(|b| b.close).sum::<f64>() / period as f64;
    let var = slice
        .iter()
        .map(|b| {
            let d = b.close - mean;
            d * d
        })
        .sum::<f64>()
        / period as f64;
    let std_dev = var.sqrt();
    Some((mean - mult * std_dev, mean, mean + mult * std_dev))
}

/// Computes Donchian high/low strictly over the *previous* `lookback` bars before `end_idx`.
pub fn donchian_prev(bars: &[KlineBar], end_idx: usize, lookback: usize) -> Option<(f64, f64)> {
    if lookback == 0 || end_idx < lookback || end_idx >= bars.len() {
        return None;
    }
    let slice = &bars[end_idx - lookback..end_idx];
    let mut low = f64::INFINITY;
    let mut high = f64::NEG_INFINITY;
    for b in slice {
        if b.low < low {
            low = b.low;
        }
        if b.high > high {
            high = b.high;
        }
    }
    Some((low, high))
}

/// Computes Wilder ADX at `end_idx` using `period` (typically 14).
pub fn adx_at(bars: &[KlineBar], end_idx: usize, period: usize) -> Option<f64> {
    if period < 2 || end_idx < period * 2 || end_idx >= bars.len() {
        return None;
    }
    let len = end_idx + 1;
    let mut tr = Vec::with_capacity(len);
    let mut pdm = Vec::with_capacity(len);
    let mut mdm = Vec::with_capacity(len);
    tr.push(0.0);
    pdm.push(0.0);
    mdm.push(0.0);
    for i in 1..len {
        let up_move = bars[i].high - bars[i - 1].high;
        let down_move = bars[i - 1].low - bars[i].low;
        pdm.push(if up_move > down_move && up_move > 0.0 {
            up_move
        } else {
            0.0
        });
        mdm.push(if down_move > up_move && down_move > 0.0 {
            down_move
        } else {
            0.0
        });
        let true_range = (bars[i].high - bars[i].low)
            .max((bars[i].high - bars[i - 1].close).abs())
            .max((bars[i].low - bars[i - 1].close).abs());
        tr.push(true_range);
    }

    let mut sm_tr: f64 = tr[1..=period].iter().sum();
    let mut sm_p: f64 = pdm[1..=period].iter().sum();
    let mut sm_m: f64 = mdm[1..=period].iter().sum();

    let mut dxs = Vec::with_capacity(len);
    dxs.push(dx_value(sm_tr, sm_p, sm_m));
    for i in (period + 1)..len {
        sm_tr = sm_tr - (sm_tr / period as f64) + tr[i];
        sm_p = sm_p - (sm_p / period as f64) + pdm[i];
        sm_m = sm_m - (sm_m / period as f64) + mdm[i];
        dxs.push(dx_value(sm_tr, sm_p, sm_m));
    }
    if dxs.len() < period {
        return None;
    }
    let mut adx: f64 = dxs[..period].iter().sum::<f64>() / period as f64;
    for &dx in dxs.iter().skip(period) {
        adx = (adx * (period as f64 - 1.0) + dx) / period as f64;
    }
    Some(adx)
}

/// Computes Wilder ADX series across `bars` in O(N) time, matching `adx_at(&bars[..=i], i, period)` for every index `i`.
pub fn adx_series(bars: &[KlineBar], period: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; bars.len()];
    if period < 2 || bars.len() <= period * 2 {
        return out;
    }
    let len = bars.len();
    let mut tr = Vec::with_capacity(len);
    let mut pdm = Vec::with_capacity(len);
    let mut mdm = Vec::with_capacity(len);
    tr.push(0.0);
    pdm.push(0.0);
    mdm.push(0.0);
    for i in 1..len {
        let up_move = bars[i].high - bars[i - 1].high;
        let down_move = bars[i - 1].low - bars[i].low;
        pdm.push(if up_move > down_move && up_move > 0.0 {
            up_move
        } else {
            0.0
        });
        mdm.push(if down_move > up_move && down_move > 0.0 {
            down_move
        } else {
            0.0
        });
        let true_range = (bars[i].high - bars[i].low)
            .max((bars[i].high - bars[i - 1].close).abs())
            .max((bars[i].low - bars[i - 1].close).abs());
        tr.push(true_range);
    }

    let mut sm_tr: f64 = tr[1..=period].iter().sum();
    let mut sm_p: f64 = pdm[1..=period].iter().sum();
    let mut sm_m: f64 = mdm[1..=period].iter().sum();

    let mut dxs = Vec::with_capacity(len - period);
    dxs.push(dx_value(sm_tr, sm_p, sm_m));
    for i in (period + 1)..len {
        sm_tr = sm_tr - (sm_tr / period as f64) + tr[i];
        sm_p = sm_p - (sm_p / period as f64) + pdm[i];
        sm_m = sm_m - (sm_m / period as f64) + mdm[i];
        dxs.push(dx_value(sm_tr, sm_p, sm_m));
    }
    if dxs.len() <= period {
        return out;
    }
    let mut adx: f64 = dxs[..period].iter().sum::<f64>() / period as f64;
    for (offset, &dx) in dxs.iter().enumerate().skip(period) {
        adx = (adx * (period as f64 - 1.0) + dx) / period as f64;
        let bar_idx = offset + period;
        out[bar_idx] = Some(adx);
    }
    out
}

fn dx_value(sm_tr: f64, sm_p: f64, sm_m: f64) -> f64 {
    if sm_tr <= 1e-12 {
        return 0.0;
    }
    let pdi = 100.0 * sm_p / sm_tr;
    let mdi = 100.0 * sm_m / sm_tr;
    let denom = pdi + mdi;
    if denom <= 1e-12 {
        0.0
    } else {
        100.0 * (pdi - mdi).abs() / denom
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn make_bar(ts: i64, o: f64, h: f64, l: f64, c: f64) -> KlineBar {
        KlineBar {
            open_time_ms: ts,
            open: o,
            high: h,
            low: l,
            close: c,
            volume: 1000.0,
            close_time_ms: ts + 60_000,
            quote_volume: 1000.0 * c,
            is_closed: true,
        }
    }

    #[test]
    fn test_indicators_compute_trending_adx_rsi_ema_and_bollinger() {
        let mut bars = Vec::new();
        for i in 0..45 {
            let base = 100.0 + (i as f64) * 2.0;
            bars.push(make_bar(i * 60_000, base - 0.5, base + 1.5, base - 1.0, base + 0.8));
        }
        let closes: Vec<f64> = bars.iter().map(|b| b.close).collect();
        let ema10 = ema_series(&closes, 10);
        let atr14 = atr_series(&bars, 14);
        let rsi14 = rsi_series(&bars, 14);
        let adx = adx_at(&bars, bars.len() - 1, 14).expect("adx");
        let (lo, mid, hi) = bollinger_at(&bars, bars.len() - 1, 20, 2.0).expect("bb");
        let (d_lo, d_hi) = donchian_prev(&bars, bars.len() - 1, 20).expect("donchian");

        assert!(ema10.last().unwrap().unwrap() > 160.0);
        assert!(atr14.last().unwrap().unwrap() > 1.5);
        assert!(rsi14.last().unwrap().unwrap() > 75.0);
        assert!(adx > 30.0, "Steady uptrend ADX should exceed 30, got {adx}");
        assert!(lo < mid && mid < hi);
        assert!(d_hi > d_lo);
    }
}
