'use strict';
// Synthetic option chains priced with Black-Scholes off the live underlying price.
const hours = require('./hours');

const OCC_RE = /^([A-Z.]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

function occ(root, expiry, right, strike) {
  return `${root}${expiry.slice(2, 4)}${expiry.slice(5, 7)}${expiry.slice(8, 10)}${right}${String(Math.round(strike * 1000)).padStart(8, '0')}`;
}
function parseOcc(sym) {
  const m = OCC_RE.exec(sym || '');
  if (!m) return null;
  return { underlying: m[1], expiry: `20${m[2]}-${m[3]}-${m[4]}`, right: m[5], strike: Number(m[6]) / 1000 };
}
function describe(sym) {
  const o = parseOcc(sym);
  if (!o) return sym;
  const [y, mo, d] = o.expiry.split('-');
  return `${o.underlying} ${mo}/${d}/${y.slice(2)} $${o.strike} ${o.right === 'C' ? 'Call' : 'Put'}`;
}

function ncdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804 * Math.exp(-x * x / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}
function npdf(x) { return 0.3989422804 * Math.exp(-x * x / 2); }

function blackScholes(S, K, T, r, sigma, right) {
  const call = right === 'C';
  if (T <= 0 || sigma <= 0) {
    const intrinsic = Math.max(0, call ? S - K : K - S);
    return { price: intrinsic, delta: intrinsic > 0 ? (call ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0 };
  }
  const sq = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + sigma * sigma / 2) * T) / (sigma * sq);
  const d2 = d1 - sigma * sq;
  const disc = Math.exp(-r * T);
  const price = call ? S * ncdf(d1) - K * disc * ncdf(d2) : K * disc * ncdf(-d2) - S * ncdf(-d1);
  const delta = call ? ncdf(d1) : ncdf(d1) - 1;
  const gamma = npdf(d1) / (S * sigma * sq);
  const thetaYr = call
    ? -S * npdf(d1) * sigma / (2 * sq) - r * K * disc * ncdf(d2)
    : -S * npdf(d1) * sigma / (2 * sq) + r * K * disc * ncdf(-d2);
  const vega = S * npdf(d1) * sq / 100;
  return { price, delta, gamma, theta: thetaYr / 365, vega };
}

// Simple volatility smile/skew around a base IV.
function smileIv(S, K, base) {
  const m = Math.log(K / S);
  return Math.min(3, Math.max(0.05, base * (1 - 0.35 * m + 1.2 * m * m)));
}

function yearsTo(expiry, now = Date.now()) {
  return Math.max(0, (hours.optionExpiryTs(expiry) - now) / (365 * 24 * 3600e3));
}

function r2(x) { return Math.round(x * 100) / 100; }

function priceOption(sym, S, settings = {}, now = Date.now()) {
  const o = parseOcc(sym);
  if (!o || !(S > 0)) return null;
  const base = Number(settings.default_iv) || 0.3;
  const r = settings.risk_free != null ? Number(settings.risk_free) : 0.04;
  const T = yearsTo(o.expiry, now);
  const iv = smileIv(S, o.strike, base);
  const g = blackScholes(S, o.strike, T, r, iv, o.right);
  const mid = Math.max(0, g.price);
  const half = Math.max(0.01, Math.min(0.5, mid * 0.02));
  let bid = r2(Math.max(0, mid - half));
  let ask = r2(Math.max(0.01, mid + half));
  if (ask <= bid) ask = r2(bid + 0.01);
  const intrinsic = Math.max(0, o.right === 'C' ? S - o.strike : o.strike - S);
  return {
    symbol: sym, ...o, underlyingPrice: S, price: r2(mid), mid: r2(mid), bid, ask,
    iv, delta: g.delta, gamma: g.gamma, theta: g.theta, vega: g.vega,
    intrinsic, extrinsic: Math.max(0, mid - intrinsic), dte: T * 365, expired: T <= 0,
  };
}

function expirations(now = Date.now()) {
  const out = new Set();
  const today = hours.nyDate(now);
  const adjust = (d) => (hours.isTradingDay(d) ? d : hours.addDays(d, -1));
  // Weekly Fridays for ~8 weeks
  let d = today;
  while (hours.weekday(d) !== 5) d = hours.addDays(d, 1);
  for (let i = 0; i < 8; i++) out.add(adjust(hours.addDays(d, i * 7)));
  // Monthly (3rd Friday) for the next 12 months
  const [Y, M] = today.split('-').map(Number);
  for (let i = 0; i < 13; i++) {
    const first = new Date(Date.UTC(Y, M - 1 + i, 1));
    const ym = first.toISOString().slice(0, 7);
    let day = 1;
    while (new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), day)).getUTCDay() !== 5) day++;
    out.add(adjust(`${ym}-${String(day + 14).padStart(2, '0')}`));
  }
  return [...out].filter((e) => hours.optionExpiryTs(e) > now).sort();
}

function strikeStep(S) {
  if (S < 5) return 0.5;
  if (S < 25) return 1;
  if (S < 100) return 2.5;
  if (S < 250) return 5;
  if (S < 1000) return 10;
  return 25;
}

function strikes(S, count = 20) {
  const step = strikeStep(S);
  const center = Math.round(S / step) * step;
  const out = [];
  for (let i = -count; i <= count; i++) {
    const k = Math.round((center + i * step) * 100) / 100;
    if (k > 0) out.push(k);
  }
  return out;
}

function chain(root, expiry, S, settings) {
  return strikes(S).map((k) => ({
    strike: k,
    call: priceOption(occ(root, expiry, 'C', k), S, settings),
    put: priceOption(occ(root, expiry, 'P', k), S, settings),
  }));
}

module.exports = { occ, parseOcc, describe, priceOption, expirations, chain, blackScholes };
