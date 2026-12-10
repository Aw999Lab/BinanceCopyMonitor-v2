use bcm_core::KlineBar;

/// Computes exponential moving average series using Wilder/standard alpha `2/(period+1)`.
pub fn ema_series(values: &[f64], period: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; values.len()];
    if period == 0 || values.len() < period {
        return out;
    }
    let mult = 2.0 / (period as f64 + 1.0);
    let mut prev: Option<f64> = None;
    let mut run_sum = 0.0_f64;
    let mut run_len = 0_usize;
    for (idx, &v) in values.iter().enumerate() {
        if !v.is_finite() {
            prev = None;
            run_sum = 0.0;
            run_len = 0;
            continue;
        }
        if let Some(p) = prev {
            let next = (v - p) * mult + p;
            if next.is_finite() {
                out[idx] = Some(next);
                prev = Some(next);
            } else {
                prev = None;
                run_sum = 0.0;
                run_len = 0;
            }
        } else {
            run_sum += v;
            run_len += 1;
            if run_len == period {
                let init = run_sum / period as f64;
                if init.is_finite() {
                    out[idx] = Some(init);
                    prev = Some(init);
                } else {
                    run_sum = 0.0;
                    run_len = 0;
                }
            }
        }
    }
    out
}

/// Computes simple moving average ending at `end_idx` (inclusive).
pub fn sma_at(values: &[f64], end_idx: usize, period: usize) -> Option<f64> {
    if period == 0 || end_idx >= values.len() || end_idx + 1 < period {
        return None;
    }
    let slice = &values[end_idx + 1 - period..=end_idx];
    if !slice.iter().all(|v| v.is_finite()) {
        return None;
    }
    Some(slice.iter().sum::<f64>() / period as f64)
}

/// Computes Average True Range (Wilder smoothing) across `bars`.
pub fn atr_series(bars: &[KlineBar], period: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; bars.len()];
    if period == 0 || bars.len() <= period {
        return out;
    }
    let mut trs = Vec::with_capacity(bars.len());
    let first_tr = if bars[0].high.is_finite() && bars[0].low.is_finite() {
        bars[0].high - bars[0].low
    } else {
        f64::NAN
    };
    trs.push(first_tr);
    for i in 1..bars.len() {
        let prev_close = bars[i - 1].close;
        if !bars[i].high.is_finite() || !bars[i].low.is_finite() || !prev_close.is_finite() {
            trs.push(f64::NAN);
            continue;
        }
        let tr = (bars[i].high - bars[i].low)
            .max((bars[i].high - prev_close).abs())
            .max((bars[i].low - prev_close).abs());
        trs.push(tr);
    }

    let mut prev: Option<f64> = None;
    let mut run_sum = 0.0_f64;
    let mut run_len = 0_usize;
    for i in 1..bars.len() {
        let tr = trs[i];
        if !tr.is_finite() {
            prev = None;
            run_sum = 0.0;
            run_len = 0;
            continue;
        }
        if let Some(p) = prev {
            let next = (p * (period as f64 - 1.0) + tr) / period as f64;
            if next.is_finite() {
                out[i] = Some(next);
                prev = Some(next);
            } else {
                prev = None;
                run_sum = 0.0;
                run_len = 0;
            }
        } else {
            run_sum += tr;
            run_len += 1;
            if run_len == period {
                let first = run_sum / period as f64;
                if first.is_finite() {
                    out[i] = Some(first);
                    prev = Some(first);
                } else {
                    run_sum = 0.0;
                    run_len = 0;
                }
            }
        }
    }
    out
}

/// Computes Wilder RSI series on bar closes.
pub fn rsi_series(bars: &[KlineBar], period: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; bars.len()];
    if period == 0 || bars.len() <= period {
        return out;
    }
    let mut avgs: Option<(f64, f64)> = None;
    let mut run_gain = 0.0_f64;
    let mut run_loss = 0.0_f64;
    let mut run_len = 0_usize;

    for i in 1..bars.len() {
        if !bars[i].close.is_finite() || !bars[i - 1].close.is_finite() {
            avgs = None;
            run_gain = 0.0;
            run_loss = 0.0;
            run_len = 0;
            continue;
        }
        let diff = bars[i].close - bars[i - 1].close;
        let gain = diff.max(0.0);
        let loss = (-diff).max(0.0);
        if let Some((avg_gain, avg_loss)) = avgs {
            let next_gain = (avg_gain * (period as f64 - 1.0) + gain) / period as f64;
            let next_loss = (avg_loss * (period as f64 - 1.0) + loss) / period as f64;
            if next_gain.is_finite() && next_loss.is_finite() {
                out[i] = Some(rsi_from_avgs(next_gain, next_loss));
                avgs = Some((next_gain, next_loss));
            } else {
                avgs = None;
                run_gain = 0.0;
                run_loss = 0.0;
                run_len = 0;
            }
        } else {
            run_gain += gain;
            run_loss += loss;
            run_len += 1;
            if run_len == period {
                let avg_gain = run_gain / period as f64;
                let avg_loss = run_loss / period as f64;
                if avg_gain.is_finite() && avg_loss.is_finite() {
                    out[i] = Some(rsi_from_avgs(avg_gain, avg_loss));
                    avgs = Some((avg_gain, avg_loss));
                } else {
                    run_gain = 0.0;
                    run_loss = 0.0;
                    run_len = 0;
                }
            }
        }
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
    if period == 0 || !mult.is_finite() || end_idx >= bars.len() || end_idx + 1 < period {
        return None;
    }
    let slice = &bars[end_idx + 1 - period..=end_idx];
    if !slice.iter().all(|b| b.close.is_finite()) {
        return None;
    }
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
    if lookback == 0 || end_idx >= bars.len() || end_idx < lookback {
        return None;
    }
    let slice = &bars[end_idx - lookback..end_idx];
    let mut low = f64::INFINITY;
    let mut high = f64::NEG_INFINITY;
    let mut saw_low = false;
    let mut saw_high = false;
    for b in slice {
        if b.low.is_finite() && b.low < low {
            low = b.low;
            saw_low = true;
        }
        if b.high.is_finite() && b.high > high {
            high = b.high;
            saw_high = true;
        }
    }
    if !saw_low || !saw_high || !low.is_finite() || !high.is_finite() || low > high {
        return None;
    }
    Some((low, high))
}

fn is_bar_ohlc_finite(bar: &KlineBar) -> bool {
    bar.high.is_finite() && bar.low.is_finite() && bar.close.is_finite()
}

fn adx_finite_segment_into(seg: &[KlineBar], period: usize, out: &mut [Option<f64>]) {
    let Some(min_idx) = period.checked_mul(2) else {
        return;
    };
    if period < 2 || seg.len() <= min_idx || out.len() < seg.len() {
        return;
    }
    let len = seg.len();
    let mut tr = Vec::with_capacity(len);
    let mut pdm = Vec::with_capacity(len);
    let mut mdm = Vec::with_capacity(len);
    tr.push(0.0);
    pdm.push(0.0);
    mdm.push(0.0);
    for i in 1..len {
        let up_move = seg[i].high - seg[i - 1].high;
        let down_move = seg[i - 1].low - seg[i].low;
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
        let true_range = (seg[i].high - seg[i].low)
            .max((seg[i].high - seg[i - 1].close).abs())
            .max((seg[i].low - seg[i - 1].close).abs());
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
        return;
    }
    let mut adx: f64 = dxs[..period].iter().sum::<f64>() / period as f64;
    for (offset, &dx) in dxs.iter().enumerate().skip(period) {
        adx = (adx * (period as f64 - 1.0) + dx) / period as f64;
        if adx.is_finite() {
            out[offset + period] = Some(adx);
        }
    }
}

/// Computes Wilder ADX at `end_idx` using `period` (typically 14).
pub fn adx_at(bars: &[KlineBar], end_idx: usize, period: usize) -> Option<f64> {
    let min_idx = period.checked_mul(2)?;
    if period < 2 || end_idx >= bars.len() || end_idx < min_idx {
        return None;
    }
    let mut seg_start = end_idx + 1;
    while seg_start > 0 && is_bar_ohlc_finite(&bars[seg_start - 1]) {
        seg_start -= 1;
    }
    let seg = &bars[seg_start..=end_idx];
    if seg.len() <= min_idx {
        return None;
    }
    let mut seg_out = vec![None; seg.len()];
    adx_finite_segment_into(seg, period, &mut seg_out);
    seg_out.last().copied().flatten()
}

/// Computes Wilder ADX series across `bars` in O(N) time, matching `adx_at(&bars[..=i], i, period)` for every index `i`.
pub fn adx_series(bars: &[KlineBar], period: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; bars.len()];
    let Some(min_len) = period.checked_mul(2) else {
        return out;
    };
    if period < 2 || bars.len() <= min_len {
        return out;
    }
    let mut i = 0;
    while i < bars.len() {
        if !is_bar_ohlc_finite(&bars[i]) {
            i += 1;
            continue;
        }
        let seg_start = i;
        while i < bars.len() && is_bar_ohlc_finite(&bars[i]) {
            i += 1;
        }
        let seg_end = i;
        if seg_end - seg_start > min_len {
            adx_finite_segment_into(&bars[seg_start..seg_end], period, &mut out[seg_start..seg_end]);
        }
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

    #[test]
    fn test_indicators_guard_usize_max_and_nan_windows() {
        assert_eq!(sma_at(&[1.0, 2.0, 3.0], usize::MAX, 2), None);
        let bars = vec![make_bar(0, 10.0, 11.0, 9.0, 10.5); 5];
        assert_eq!(bollinger_at(&bars, usize::MAX, 2, 2.0), None);
        assert_eq!(adx_at(&bars, 4, usize::MAX), None);

        let nan_bars = vec![
            make_bar(0, f64::NAN, f64::NAN, f64::NAN, f64::NAN),
            make_bar(60_000, f64::NAN, f64::NAN, f64::NAN, f64::NAN),
            make_bar(120_000, 10.0, 11.0, 9.0, 10.5),
        ];
        assert_eq!(donchian_prev(&nan_bars, 2, 2), None);
    }

    #[test]
    fn test_indicator_series_recover_after_mid_stream_non_finite_bar() {
        let mut bars = Vec::new();
        for i in 0..80 {
            let p = 100.0 + (i as f64) * 1.1 + if i % 2 == 0 { 0.4 } else { -0.2 };
            bars.push(make_bar(i * 60_000, p - 0.3, p + 1.0, p - 0.9, p));
        }
        // Inject a single NaN bar in the middle (index 35)
        bars[35].high = f64::NAN;
        bars[35].low = f64::NAN;
        bars[35].close = f64::NAN;

        let closes: Vec<f64> = bars.iter().map(|b| b.close).collect();
        let ema = ema_series(&closes, 5);
        let atr = atr_series(&bars, 5);
        let rsi = rsi_series(&bars, 5);
        let adx = adx_series(&bars, 5);

        assert!(ema[34].is_some() && ema[35].is_none());
        assert!(ema[79].is_some(), "ema_series must re-warmup after NaN bar");
        assert!(atr[34].is_some() && atr[35].is_none() && atr[36].is_none());
        assert!(atr[79].is_some(), "atr_series must re-warmup after NaN bar");
        assert!(rsi[34].is_some() && rsi[35].is_none() && rsi[36].is_none());
        assert!(rsi[79].is_some(), "rsi_series must re-warmup after NaN bar");
        assert!(adx[34].is_some() && adx[35].is_none());
        assert!(adx[79].is_some(), "adx_series must re-warmup after NaN bar");
        for i in 0..bars.len() {
            match (adx[i], adx_at(&bars[..=i], i, 5)) {
                (Some(a), Some(b)) => assert!((a - b).abs() < 1e-12, "adx mismatch at {i}: {a} vs {b}"),
                (None, None) => {}
                (a, b) => panic!("adx Some/None mismatch at {i}: {a:?} vs {b:?}"),
            }
        }

        // Leading non-finite bars (0..3) + second mid-stream non-finite bar (40)
        bars[0].high = f64::NAN;
        bars[1].low = f64::INFINITY;
        bars[2].close = f64::NEG_INFINITY;
        bars[40].close = f64::NAN;
        let closes2: Vec<f64> = bars.iter().map(|b| b.close).collect();
        let ema2 = ema_series(&closes2, 5);
        let atr2 = atr_series(&bars, 5);
        let rsi2 = rsi_series(&bars, 5);
        let adx2 = adx_series(&bars, 5);
        assert!(ema2[79].is_some() && atr2[79].is_some() && rsi2[79].is_some() && adx2[79].is_some());
        assert!(ema2[0].is_none() && ema2[40].is_none());
        assert!(adx2[40].is_none());
        for i in 0..bars.len() {
            match (adx2[i], adx_at(&bars[..=i], i, 5)) {
                (Some(a), Some(b)) => assert!((a - b).abs() < 1e-12, "adx2 mismatch at {i}: {a} vs {b}"),
                (None, None) => {}
                (a, b) => panic!("adx2 Some/None mismatch at {i}: {a:?} vs {b:?}"),
            }
        }
    }
}
