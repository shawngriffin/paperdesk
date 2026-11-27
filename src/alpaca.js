'use strict';
// Alpaca Market Data client: historical bars, stock snapshots, real option chains (indicative or OPRA feed).
const KEY = process.env.ALPACA_KEY_ID || process.env.APCA_API_KEY_ID || '';
const SECRET = process.env.ALPACA_SECRET_KEY || process.env.APCA_API_SECRET_KEY || '';
const DATA = 'https://data.alpaca.markets';
const TRADING = process.env.ALPACA_TRADING_URL || 'https://paper-api.alpaca.markets';
const STOCK_FEED = process.env.ALPACA_STOCK_FEED || 'sip';      // sip works for history older than 15 min on the free plan
const OPTION_FEED = process.env.ALPACA_OPTION_FEED || 'indicative'; // set to opra with Algo Trader Plus
const RATE = Number(process.env.ALPACA_RATE_LIMIT) || 180;

const enabled = !!(KEY && SECRET);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let calls = [];
let chain = Promise.resolve();
let lastError = null;
let liveFeedFallback = false;

function usage() { const now = Date.now(); calls = calls.filter((t) => now - t < 60000); return calls.length; }
function acquire() {
  const p = chain.then(async () => {
    for (;;) {
      const now = Date.now();
      calls = calls.filter((t) => now - t < 60000);
      if (calls.length < RATE) { calls.push(now); return; }
      await sleep(calls[0] + 60000 - now + 20);
    }
  });
  chain = p.catch(() => {});
  return p;
}

async function get(base, path, params = {}) {
  if (!enabled) throw new Error('Alpaca keys not configured');
  await acquire();
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, v);
  const r = await fetch(url, {
    headers: { 'APCA-API-KEY-ID': KEY, 'APCA-API-SECRET-KEY': SECRET, accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) {
    let msg = `Alpaca HTTP ${r.status}`;
    try { const j = await r.json(); if (j.message) msg += `: ${j.message}`; } catch { /* ignore */ }
    const e = new Error(msg);
    e.status = r.status;
    lastError = { at: Date.now(), message: msg };
    throw e;
  }
  return r.json();
}

const TF = { '1': '1Min', '5': '5Min', '15': '15Min', '30': '30Min', '60': '1Hour', 'D': '1Day', 'W': '1Week' };
const toBar = (b) => ({ time: Math.floor(Date.parse(b.t) / 1000), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v || 0 });
const cryptoSym = (s) => s.replace('-', '/'); // BTC-USD -> BTC/USD

// Historical bars. res: '1','5','15','30','60','D','W'. start/end: Date or ms.
async function bars(symbol, res, start, end, { crypto = false, max = 20000 } = {}) {
  const timeframe = TF[res] || '5Min';
  const out = [];
  let token = null;
  const params = {
    timeframe, start: new Date(start).toISOString(), limit: 10000, sort: 'asc',
  };
  if (end) params.end = new Date(end).toISOString();
  do {
    let d;
    if (crypto) {
      d = await get(DATA, '/v1beta3/crypto/us/bars', { ...params, symbols: cryptoSym(symbol), page_token: token });
      for (const b of (d.bars && d.bars[cryptoSym(symbol)]) || []) out.push(toBar(b));
    } else {
      const feed = liveFeedFallback ? 'iex' : STOCK_FEED;
      // Free plans can't query the most recent 15 minutes of SIP data.
      const p = { ...params, symbols: symbol, adjustment: 'split', feed, page_token: token };
      if (feed === 'sip') {
        const cap = new Date(Date.now() - 16 * 60000).toISOString();
        if (!p.end || p.end > cap) p.end = cap;
      }
      try {
        d = await get(DATA, '/v2/stocks/bars', p);
      } catch (e) {
        if (e.status === 403 && feed === 'sip') { liveFeedFallback = true; return bars(symbol, res, start, end, { crypto, max }); }
        throw e;
      }
      for (const b of (d.bars && d.bars[symbol]) || []) out.push(toBar(b));
    }
    token = d.next_page_token;
  } while (token && out.length < max);
  return out;
}

// Latest stock snapshot -> quote-ish object (fallback when Finnhub is unavailable).
async function stockSnapshot(symbol) {
  const d = await get(DATA, '/v2/stocks/snapshots', { symbols: symbol, feed: 'iex' });
  const s = d[symbol] || (d.snapshots && d.snapshots[symbol]);
  if (!s || !s.latestTrade) return null;
  return {
    price: s.latestTrade.p, ts: Date.parse(s.latestTrade.t),
    prevClose: s.prevDailyBar ? s.prevDailyBar.c : null,
    open: s.dailyBar ? s.dailyBar.o : null, high: s.dailyBar ? s.dailyBar.h : null, low: s.dailyBar ? s.dailyBar.l : null,
    volume: s.dailyBar ? s.dailyBar.v : null, source: 'alpaca',
  };
}

function mapOptionSnapshot(sym, s) {
  const q = s.latestQuote || {};
  const g = s.greeks || {};
  return {
    symbol: sym, bid: q.bp ?? null, ask: q.ap ?? null, bidSize: q.bs ?? null, askSize: q.as ?? null,
    last: s.latestTrade ? s.latestTrade.p : null, iv: s.impliedVolatility ?? null,
    delta: g.delta ?? null, gamma: g.gamma ?? null, theta: g.theta ?? null, vega: g.vega ?? null, rho: g.rho ?? null,
    volume: s.dailyBar ? s.dailyBar.v : 0, prevClose: s.prevDailyBar ? s.prevDailyBar.c : null,
    quoteTs: q.t ? Date.parse(q.t) : null,
  };
}

// Option chain snapshot for one expiration.
async function optionChain(underlying, expiry) {
  const out = {};
  let token = null, pages = 0;
  do {
    const d = await get(DATA, `/v1beta1/options/snapshots/${encodeURIComponent(underlying)}`, {
      feed: OPTION_FEED, expiration_date: expiry, limit: 1000, page_token: token,
    });
    for (const [sym, s] of Object.entries(d.snapshots || {})) out[sym] = mapOptionSnapshot(sym, s);
    token = d.next_page_token;
  } while (token && ++pages < 10);
  return out;
}

// Snapshots for specific contracts (used to mark held positions).
async function optionSnapshots(symbols) {
  const out = {};
  for (let i = 0; i < symbols.length; i += 100) {
    const d = await get(DATA, '/v1beta1/options/snapshots', { symbols: symbols.slice(i, i + 100).join(','), feed: OPTION_FEED });
    for (const [sym, s] of Object.entries(d.snapshots || {})) out[sym] = mapOptionSnapshot(sym, s);
  }
  return out;
}

// Listed expiration dates from the contracts endpoint (trading API, same keys).
async function expirations(underlying) {
  const today = new Date().toISOString().slice(0, 10);
  const set = new Set();
  let token = null, pages = 0;
  do {
    const d = await get(TRADING, '/v2/options/contracts', {
      underlying_symbols: underlying, status: 'active', expiration_date_gte: today, limit: 10000, page_token: token,
    });
    for (const c of d.option_contracts || []) set.add(c.expiration_date);
    token = d.next_page_token;
  } while (token && ++pages < 5);
  return [...set].sort();
}

function status() {
  return { enabled, stockFeed: liveFeedFallback ? 'iex' : STOCK_FEED, optionFeed: OPTION_FEED, callsLastMinute: usage(), rateLimit: RATE, lastError };
}

module.exports = { enabled, bars, stockSnapshot, optionChain, optionSnapshots, expirations, status };
