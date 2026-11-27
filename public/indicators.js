/* Technical indicator library — shared by the browser (charts, replay) and the server (backtester).
 * Every function takes bars [{time, open, high, low, close, volume}] or a number[] and returns
 * arrays aligned with the input (null during the warm-up period). */
(function (root) {
  'use strict';
  const N = (x) => (x == null || Number.isNaN(x) ? null : x);

  function sma(v, n) {
    const out = new Array(v.length).fill(null);
    let sum = 0;
    const win = [];
    for (let i = 0; i < v.length; i++) {
      if (v[i] == null) continue;
      win.push(v[i]); sum += v[i];
      if (win.length > n) sum -= win.shift();
      if (win.length === n) out[i] = sum / n;
    }
    return out;
  }
  function ema(v, n) {
    const out = new Array(v.length).fill(null);
    const k = 2 / (n + 1);
    let prev = null, seed = [], started = false;
    for (let i = 0; i < v.length; i++) {
      if (v[i] == null) continue;
      if (!started) {
        seed.push(v[i]);
        if (seed.length === n) { prev = seed.reduce((a, b) => a + b, 0) / n; out[i] = prev; started = true; }
        continue;
      }
      prev = v[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }
  // Wilder's smoothing (RMA), used by RSI / ATR / ADX.
  function rma(v, n) {
    const out = new Array(v.length).fill(null);
    let prev = null, seed = [];
    for (let i = 0; i < v.length; i++) {
      if (v[i] == null) continue;
      if (prev == null) {
        seed.push(v[i]);
        if (seed.length === n) { prev = seed.reduce((a, b) => a + b, 0) / n; out[i] = prev; }
        continue;
      }
      prev = (prev * (n - 1) + v[i]) / n;
      out[i] = prev;
    }
    return out;
  }
  function stdev(v, n) {
    const m = sma(v, n);
    return v.map((_, i) => {
      if (m[i] == null) return null;
      let s = 0;
      for (let j = i - n + 1; j <= i; j++) s += (v[j] - m[i]) ** 2;
      return Math.sqrt(s / n);
    });
  }
  function highest(v, n) { return v.map((_, i) => (i < n - 1 ? null : Math.max(...v.slice(i - n + 1, i + 1)))); }
  function lowest(v, n) { return v.map((_, i) => (i < n - 1 ? null : Math.min(...v.slice(i - n + 1, i + 1)))); }
  const closes = (b) => b.map((x) => x.close);
  const highs = (b) => b.map((x) => x.high);
  const lows = (b) => b.map((x) => x.low);
  const vols = (b) => b.map((x) => x.volume || 0);

  function trueRange(b) {
    return b.map((x, i) => (i === 0 ? x.high - x.low : Math.max(x.high - x.low, Math.abs(x.high - b[i - 1].close), Math.abs(x.low - b[i - 1].close))));
  }

  function bollinger(b, n = 20, k = 2) {
    const c = closes(b), mid = sma(c, n), sd = stdev(c, n);
    const upper = mid.map((m, i) => (m == null ? null : m + k * sd[i]));
    const lower = mid.map((m, i) => (m == null ? null : m - k * sd[i]));
    const pctB = c.map((x, i) => (mid[i] == null || upper[i] === lower[i] ? null : (x - lower[i]) / (upper[i] - lower[i])));
    const bw = mid.map((m, i) => (m == null ? null : ((upper[i] - lower[i]) / m) * 100));
    return { mid, upper, lower, pctB, bandwidth: bw };
  }
  function keltner(b, n = 20, mult = 2, atrN = 10) {
    const mid = ema(closes(b), n), a = atr(b, atrN).value;
    return { mid, upper: mid.map((m, i) => (m == null || a[i] == null ? null : m + mult * a[i])), lower: mid.map((m, i) => (m == null || a[i] == null ? null : m - mult * a[i])) };
  }
  function donchian(b, n = 20) {
    // Uses the PRIOR n bars so "close > upper" means a fresh breakout.
    const h = highs(b), l = lows(b);
    const upper = b.map((_, i) => (i < n ? null : Math.max(...h.slice(i - n, i))));
    const lower = b.map((_, i) => (i < n ? null : Math.min(...l.slice(i - n, i))));
    return { upper, lower, mid: upper.map((u, i) => (u == null ? null : (u + lower[i]) / 2)) };
  }
  const nyFmt = typeof Intl !== 'undefined' ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }) : null;
  function vwap(b) {
    let day = null, pv = 0, vol = 0;
    return b.map((x) => {
      const d = nyFmt ? nyFmt.format(new Date(x.time * 1000)) : Math.floor(x.time / 86400);
      if (d !== day) { day = d; pv = 0; vol = 0; }
      const tp = (x.high + x.low + x.close) / 3;
      const v = x.volume || 1;
      pv += tp * v; vol += v;
      return pv / vol;
    });
  }
  function psar(b, step = 0.02, maxStep = 0.2) {
    const out = new Array(b.length).fill(null);
    const trend = new Array(b.length).fill(null);
    if (b.length < 2) return { value: out, trend };
    let up = b[1].close >= b[0].close;
    let sar = up ? b[0].low : b[0].high;
    let ep = up ? b[1].high : b[1].low;
    let af = step;
    for (let i = 1; i < b.length; i++) {
      const x = b[i];
      sar = sar + af * (ep - sar);
      if (up) {
        sar = Math.min(sar, b[i - 1].low, i > 1 ? b[i - 2].low : b[i - 1].low);
        if (x.low < sar) { up = false; sar = ep; ep = x.low; af = step; }
        else if (x.high > ep) { ep = x.high; af = Math.min(maxStep, af + step); }
      } else {
        sar = Math.max(sar, b[i - 1].high, i > 1 ? b[i - 2].high : b[i - 1].high);
        if (x.high > sar) { up = true; sar = ep; ep = x.high; af = step; }
        else if (x.low < ep) { ep = x.low; af = Math.min(maxStep, af + step); }
      }
      out[i] = sar;
      trend[i] = up ? 1 : -1;
    }
    return { value: out, trend };
  }
  function rsi(b, n = 14) {
    const c = Array.isArray(b) && typeof b[0] === 'number' ? b : closes(b);
    const g = c.map((x, i) => (i === 0 ? null : Math.max(0, x - c[i - 1])));
    const l = c.map((x, i) => (i === 0 ? null : Math.max(0, c[i - 1] - x)));
    const ag = rma(g, n), al = rma(l, n);
    return { value: ag.map((x, i) => (x == null ? null : al[i] === 0 ? 100 : 100 - 100 / (1 + x / al[i]))) };
  }
  function macd(b, fast = 12, slow = 26, signal = 9) {
    const c = closes(b), f = ema(c, fast), s = ema(c, slow);
    const line = f.map((x, i) => (x == null || s[i] == null ? null : x - s[i]));
    const sig = ema(line, signal);
    return { macd: line, signal: sig, hist: line.map((x, i) => (x == null || sig[i] == null ? null : x - sig[i])) };
  }
  function stoch(b, n = 14, smoothK = 3, smoothD = 3) {
    const hh = highest(highs(b), n), ll = lowest(lows(b), n);
    const raw = b.map((x, i) => (hh[i] == null ? null : hh[i] === ll[i] ? 50 : ((x.close - ll[i]) / (hh[i] - ll[i])) * 100));
    const k = sma(raw, smoothK);
    return { k, d: sma(k, smoothD) };
  }
  function atr(b, n = 14) { return { value: rma(trueRange(b), n) }; }
  function adx(b, n = 14) {
    const pdm = b.map((x, i) => { if (!i) return null; const up = x.high - b[i - 1].high, dn = b[i - 1].low - x.low; return up > dn && up > 0 ? up : 0; });
    const mdm = b.map((x, i) => { if (!i) return null; const up = x.high - b[i - 1].high, dn = b[i - 1].low - x.low; return dn > up && dn > 0 ? dn : 0; });
    const tr = trueRange(b).map((x, i) => (i ? x : null));
    const str = rma(tr, n), sp = rma(pdm, n), sm = rma(mdm, n);
    const pdi = sp.map((x, i) => (x == null || !str[i] ? null : (100 * x) / str[i]));
    const mdi = sm.map((x, i) => (x == null || !str[i] ? null : (100 * x) / str[i]));
    const dx = pdi.map((p, i) => (p == null || mdi[i] == null || p + mdi[i] === 0 ? null : (100 * Math.abs(p - mdi[i])) / (p + mdi[i])));
    return { adx: rma(dx, n), pdi, mdi };
  }
  function cci(b, n = 20) {
    const tp = b.map((x) => (x.high + x.low + x.close) / 3), m = sma(tp, n);
    return {
      value: tp.map((x, i) => {
        if (m[i] == null) return null;
        let md = 0;
        for (let j = i - n + 1; j <= i; j++) md += Math.abs(tp[j] - m[i]);
        md /= n;
        return md === 0 ? 0 : (x - m[i]) / (0.015 * md);
      }),
    };
  }
  function williamsR(b, n = 14) {
    const hh = highest(highs(b), n), ll = lowest(lows(b), n);
    return { value: b.map((x, i) => (hh[i] == null ? null : hh[i] === ll[i] ? -50 : ((hh[i] - x.close) / (hh[i] - ll[i])) * -100)) };
  }
  function mfi(b, n = 14) {
    const tp = b.map((x) => (x.high + x.low + x.close) / 3);
    return {
      value: b.map((_, i) => {
        if (i < n) return null;
        let pos = 0, neg = 0;
        for (let j = i - n + 1; j <= i; j++) {
          const f = tp[j] * (b[j].volume || 0);
          if (tp[j] > tp[j - 1]) pos += f; else if (tp[j] < tp[j - 1]) neg += f;
        }
        return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
      }),
    };
  }
  function obv(b) {
    let t = 0;
    return { value: b.map((x, i) => { if (i) t += x.close > b[i - 1].close ? x.volume || 0 : x.close < b[i - 1].close ? -(x.volume || 0) : 0; return t; }) };
  }
  function adl(b) {
    let t = 0;
    return { value: b.map((x) => { const r = x.high - x.low; const mfm = r === 0 ? 0 : ((x.close - x.low) - (x.high - x.close)) / r; t += mfm * (x.volume || 0); return t; }) };
  }
  function chaikinOsc(b, fast = 3, slow = 10) {
    const a = adl(b).value, f = ema(a, fast), s = ema(a, slow);
    return { value: f.map((x, i) => (x == null || s[i] == null ? null : x - s[i])) };
  }
  function cmf(b, n = 20) {
    return {
      value: b.map((_, i) => {
        if (i < n - 1) return null;
        let mfv = 0, vol = 0;
        for (let j = i - n + 1; j <= i; j++) {
          const x = b[j], r = x.high - x.low;
          mfv += (r === 0 ? 0 : ((x.close - x.low) - (x.high - x.close)) / r) * (x.volume || 0);
          vol += x.volume || 0;
        }
        return vol === 0 ? 0 : mfv / vol;
      }),
    };
  }
  function ichimoku(b, conv = 9, base = 26, spanB = 52) {
    const h = highs(b), l = lows(b);
    const mid = (n) => { const hh = highest(h, n), ll = lowest(l, n); return hh.map((x, i) => (x == null ? null : (x + ll[i]) / 2)); };
    const tenkan = mid(conv), kijun = mid(base), sb = mid(spanB);
    const spanA = tenkan.map((x, i) => (x == null || kijun[i] == null ? null : (x + kijun[i]) / 2));
    // Spans are plotted shifted forward; we shift them back into alignment for display at the current bar.
    const shift = (arr) => arr.map((_, i) => (i - base >= 0 ? arr[i - base] : null));
    return { tenkan, kijun, spanA: shift(spanA), spanB: shift(sb) };
  }

  // ---------- registry: metadata used to draw and to explain ----------
  const C = { a: '#e8b84a', b: '#7fb0ff', c: '#c792ea', d: '#4dd0e1', e: '#ff8a65', f: '#9ccc65', g: '#f06292' };
  const REGISTRY = {
    sma: { name: 'Simple Moving Average', short: 'SMA', pane: false, params: { n: 20 }, outputs: ['value'],
      calc: (b, p) => ({ value: sma(closes(b), p.n) }), lines: (p) => [{ key: 'value', title: `SMA ${p.n}`, color: C.a }] },
    ema: { name: 'Exponential Moving Average', short: 'EMA', pane: false, params: { n: 9 }, outputs: ['value'],
      calc: (b, p) => ({ value: ema(closes(b), p.n) }), lines: (p) => [{ key: 'value', title: `EMA ${p.n}`, color: C.b }] },
    vwap: { name: 'VWAP', short: 'VWAP', pane: false, params: {}, outputs: ['value'], intradayOnly: true,
      calc: (b) => ({ value: vwap(b) }), lines: () => [{ key: 'value', title: 'VWAP', color: C.c }] },
    bb: { name: 'Bollinger Bands', short: 'BB', pane: false, params: { n: 20, k: 2 }, outputs: ['upper', 'mid', 'lower', 'pctB', 'bandwidth'],
      calc: (b, p) => bollinger(b, p.n, p.k), lines: (p) => [{ key: 'upper', title: `BB ${p.n},${p.k}`, color: C.d }, { key: 'mid', title: '', color: C.d, dashed: true }, { key: 'lower', title: '', color: C.d }] },
    keltner: { name: 'Keltner Channels', short: 'KC', pane: false, params: { n: 20, mult: 2 }, outputs: ['upper', 'mid', 'lower'],
      calc: (b, p) => keltner(b, p.n, p.mult), lines: () => [{ key: 'upper', title: 'KC', color: C.f }, { key: 'mid', title: '', color: C.f, dashed: true }, { key: 'lower', title: '', color: C.f }] },
    donchian: { name: 'Donchian Channels', short: 'DC', pane: false, params: { n: 20 }, outputs: ['upper', 'mid', 'lower'],
      calc: (b, p) => donchian(b, p.n), lines: (p) => [{ key: 'upper', title: `DC ${p.n}`, color: C.e }, { key: 'lower', title: '', color: C.e }] },
    psar: { name: 'Parabolic SAR', short: 'SAR', pane: false, params: { step: 0.02, max: 0.2 }, outputs: ['value', 'trend'],
      calc: (b, p) => psar(b, p.step, p.max), lines: () => [{ key: 'value', title: 'SAR', color: C.g, dots: true }] },
    ichimoku: { name: 'Ichimoku Cloud', short: 'Ichimoku', pane: false, params: {}, outputs: ['tenkan', 'kijun', 'spanA', 'spanB'],
      calc: (b) => ichimoku(b), lines: () => [{ key: 'tenkan', title: 'Tenkan', color: C.b }, { key: 'kijun', title: 'Kijun', color: C.e }, { key: 'spanA', title: 'Span A', color: '#26c281' }, { key: 'spanB', title: 'Span B', color: '#f2546b' }] },
    rsi: { name: 'Relative Strength Index', short: 'RSI', pane: true, params: { n: 14 }, outputs: ['value'], levels: [70, 30], range: [0, 100],
      calc: (b, p) => rsi(b, p.n), lines: (p) => [{ key: 'value', title: `RSI ${p.n}`, color: C.c }] },
    macd: { name: 'MACD', short: 'MACD', pane: true, params: { fast: 12, slow: 26, signal: 9 }, outputs: ['macd', 'signal', 'hist'], levels: [0],
      calc: (b, p) => macd(b, p.fast, p.slow, p.signal),
      lines: (p) => [{ key: 'hist', title: 'Hist', hist: true }, { key: 'macd', title: `MACD ${p.fast},${p.slow},${p.signal}`, color: C.b }, { key: 'signal', title: 'Signal', color: C.e }] },
    stoch: { name: 'Stochastic Oscillator', short: 'Stoch', pane: true, params: { n: 14, k: 3, d: 3 }, outputs: ['k', 'd'], levels: [80, 20], range: [0, 100],
      calc: (b, p) => stoch(b, p.n, p.k, p.d), lines: (p) => [{ key: 'k', title: `%K ${p.n}`, color: C.b }, { key: 'd', title: '%D', color: C.e }] },
    willr: { name: 'Williams %R', short: '%R', pane: true, params: { n: 14 }, outputs: ['value'], levels: [-20, -80], range: [-100, 0],
      calc: (b, p) => williamsR(b, p.n), lines: (p) => [{ key: 'value', title: `%R ${p.n}`, color: C.d }] },
    cci: { name: 'Commodity Channel Index', short: 'CCI', pane: true, params: { n: 20 }, outputs: ['value'], levels: [100, -100],
      calc: (b, p) => cci(b, p.n), lines: (p) => [{ key: 'value', title: `CCI ${p.n}`, color: C.f }] },
    adx: { name: 'ADX / DMI', short: 'ADX', pane: true, params: { n: 14 }, outputs: ['adx', 'pdi', 'mdi'], levels: [25],
      calc: (b, p) => adx(b, p.n), lines: (p) => [{ key: 'adx', title: `ADX ${p.n}`, color: C.a }, { key: 'pdi', title: '+DI', color: '#26c281' }, { key: 'mdi', title: '−DI', color: '#f2546b' }] },
    atr: { name: 'Average True Range', short: 'ATR', pane: true, params: { n: 14 }, outputs: ['value'],
      calc: (b, p) => atr(b, p.n), lines: (p) => [{ key: 'value', title: `ATR ${p.n}`, color: C.e }] },
    mfi: { name: 'Money Flow Index', short: 'MFI', pane: true, params: { n: 14 }, outputs: ['value'], levels: [80, 20], range: [0, 100], volume: true,
      calc: (b, p) => mfi(b, p.n), lines: (p) => [{ key: 'value', title: `MFI ${p.n}`, color: C.f }] },
    obv: { name: 'On-Balance Volume', short: 'OBV', pane: true, params: {}, outputs: ['value'], volume: true,
      calc: (b) => obv(b), lines: () => [{ key: 'value', title: 'OBV', color: C.b }] },
    chaikin: { name: 'Chaikin Oscillator', short: 'Chaikin', pane: true, params: { fast: 3, slow: 10 }, outputs: ['value'], levels: [0], volume: true,
      calc: (b, p) => chaikinOsc(b, p.fast, p.slow), lines: (p) => [{ key: 'value', title: `Chaikin ${p.fast},${p.slow}`, color: C.d }] },
    cmf: { name: 'Chaikin Money Flow', short: 'CMF', pane: true, params: { n: 20 }, outputs: ['value'], levels: [0], volume: true,
      calc: (b, p) => cmf(b, p.n), lines: (p) => [{ key: 'value', title: `CMF ${p.n}`, color: C.g }] },
  };

  const api = { sma, ema, rma, stdev, highest, lowest, bollinger, keltner, donchian, vwap, psar, rsi, macd, stoch, atr, adx, cci, williamsR, mfi, obv, adl, chaikinOsc, cmf, ichimoku, REGISTRY, N };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Indicators = api;
})(typeof window !== 'undefined' ? window : globalThis);
