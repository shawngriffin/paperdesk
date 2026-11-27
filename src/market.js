'use strict';
// Market data: Finnhub (live quotes/websocket/search) + Alpaca (history, option chains, fallback quotes)
// with a built-in simulator when no keys are configured.
const EventEmitter = require('events');
const WebSocket = require('ws');
const db = require('./db');
const hours = require('./hours');
const alpaca = require('./alpaca');

const KEY = process.env.FINNHUB_API_KEY || '';
const MODE = process.env.DATA_MODE === 'sim' || (!KEY && !alpaca.enabled) ? 'sim' : 'live';
const QUOTES_FROM = KEY && process.env.DATA_MODE !== 'sim' ? 'finnhub' : 'alpaca';
const RATE = Number(process.env.FINNHUB_RATE_LIMIT) || 55; // free tier: 60/min
const WS_MAX = Number(process.env.FINNHUB_WS_MAX) || 50;
const SIM_SPEED = Number(process.env.SIM_VOLATILITY) || 3;

const POPULAR = [
  ['AAPL', 'Apple Inc', 230], ['MSFT', 'Microsoft Corp', 450], ['NVDA', 'NVIDIA Corp', 180],
  ['AMZN', 'Amazon.com Inc', 220], ['GOOGL', 'Alphabet Inc Class A', 250], ['META', 'Meta Platforms', 650],
  ['TSLA', 'Tesla Inc', 400], ['AMD', 'Advanced Micro Devices', 200], ['NFLX', 'Netflix Inc', 110],
  ['JPM', 'JPMorgan Chase & Co', 300], ['V', 'Visa Inc', 340], ['UNH', 'UnitedHealth Group', 330],
  ['XOM', 'Exxon Mobil Corp', 115], ['CVX', 'Chevron Corp', 155], ['SHEL', 'Shell plc ADR', 72],
  ['OXY', 'Occidental Petroleum', 45], ['COP', 'ConocoPhillips', 95], ['HAL', 'Halliburton Co', 25],
  ['SLB', 'SLB NV', 36], ['BA', 'Boeing Co', 210], ['DIS', 'Walt Disney Co', 112], ['KO', 'Coca-Cola Co', 70],
  ['WMT', 'Walmart Inc', 100], ['COST', 'Costco Wholesale', 920], ['INTC', 'Intel Corp', 35],
  ['PLTR', 'Palantir Technologies', 170], ['SOFI', 'SoFi Technologies', 28], ['F', 'Ford Motor Co', 12],
  ['GME', 'GameStop Corp', 23], ['SPY', 'SPDR S&P 500 ETF', 660], ['QQQ', 'Invesco QQQ Trust', 600],
  ['IWM', 'iShares Russell 2000 ETF', 240], ['DIA', 'SPDR Dow Jones ETF', 465], ['XLE', 'Energy Select Sector SPDR', 88],
  ['USO', 'United States Oil Fund', 72], ['GLD', 'SPDR Gold Shares', 370], ['TLT', 'iShares 20+ Year Treasury', 90],
];
const CRYPTO = [
  ['BTC-USD', 'Bitcoin', 95000], ['ETH-USD', 'Ethereum', 3500], ['SOL-USD', 'Solana', 180],
  ['XRP-USD', 'XRP', 2.3], ['DOGE-USD', 'Dogecoin', 0.2], ['ADA-USD', 'Cardano', 0.7],
  ['AVAX-USD', 'Avalanche', 25], ['LINK-USD', 'Chainlink', 18], ['LTC-USD', 'Litecoin', 95], ['DOT-USD', 'Polkadot', 4.5],
];
const NAMES = new Map([...POPULAR, ...CRYPTO].map(([s, n]) => [s, n]));

const isCrypto = (s) => /^[A-Z0-9]{2,10}-USD$/.test(s);
function normalize(sym) {
  let s = String(sym || '').trim().toUpperCase().replace('/', '-');
  if (/^[A-Z0-9]{2,10}-USDT?$/.test(s)) s = s.replace(/-USDT$/, '-USD');
  return s;
}
const toFh = (s) => (isCrypto(s) ? `BINANCE:${s.replace(/-USD$/, '')}USDT` : s);
const fromFh = (s) => { const m = /^BINANCE:(.+)USDT$/.exec(s); return m ? `${m[1]}-USD` : s; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function gauss(r) { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const randn = () => gauss(Math.random);
function roundPx(p) { return p >= 1 ? Math.round(p * 100) / 100 : Math.round(p * 1e6) / 1e6; }
function basePrice(sym) {
  const known = [...POPULAR, ...CRYPTO].find((x) => x[0] === sym);
  if (known) return known[2];
  const h = hash(sym);
  return isCrypto(sym) ? 1 + (h % 200) : 10 + (h % 490) + (h % 100) / 100;
}

const upsertBar = db.prepare(`INSERT INTO bars(symbol,t,o,h,l,c,v) VALUES(@symbol,@t,@o,@h,@l,@c,@v)
  ON CONFLICT(symbol,t) DO UPDATE SET h=max(h,excluded.h), l=min(l,excluded.l), c=excluded.c, v=max(v,excluded.v)`);

class Market extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(100);
    this.mode = MODE;
    this.quotesFrom = QUOTES_FROM;
    this.quotes = new Map();
    this.lastUsed = new Map();
    this.pinned = new Set(['SPY']);
    this.heldOptions = new Set();
    this.inflight = new Map();
    this.callLog = [];
    this.chain = Promise.resolve();
    this.barState = new Map();
    this.wsSubs = new Set();
    this.wsConnected = false;
    this.candleSupported = null;
    this.lastError = null;
    this.optQuotes = new Map();   // occ -> {..., fetched}
    this.chainCache = new Map();  // `${u}|${exp}` -> {at, data}
    this.expCache = new Map();
    this.barCache = new Map();
    if (this.mode === 'live' && this.quotesFrom === 'finnhub') {
      this.connectWs();
      this.refreshMarketStatus();
      setInterval(() => this.refreshMarketStatus(), 5 * 60000).unref();
    }
    if (this.mode === 'sim') setInterval(() => this.simTick(), 1000).unref();
    setInterval(() => this.maintain(), 15000).unref();
    setInterval(() => db.prepare('DELETE FROM bars WHERE t < ?').run(Math.floor(Date.now() / 1000) - 400 * 86400), 6 * 3600e3).unref();
  }

  get alpaca() { return alpaca; }

  // ---------- Finnhub REST with rate limiting ----------
  usage() { const now = Date.now(); this.callLog = this.callLog.filter((t) => now - t < 60000); return this.callLog.length; }
  budget(reserve = 10) { return this.usage() < RATE - reserve; }
  acquire() {
    const p = this.chain.then(async () => {
      for (;;) {
        const now = Date.now();
        this.callLog = this.callLog.filter((t) => now - t < 60000);
        if (this.callLog.length < RATE) { this.callLog.push(now); return; }
        await sleep(this.callLog[0] + 60000 - now + 25);
      }
    });
    this.chain = p.catch(() => {});
    return p;
  }
  async fh(path, params = {}) {
    await this.acquire();
    const url = new URL('https://finnhub.io/api/v1' + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('token', KEY);
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) {
      const e = new Error(r.status === 429 ? 'Finnhub rate limit hit' : r.status === 403 ? 'Not available on your Finnhub plan' : `Finnhub HTTP ${r.status}`);
      e.status = r.status;
      this.lastError = { at: Date.now(), message: e.message };
      throw e;
    }
    return r.json();
  }

  async refreshMarketStatus() {
    try { const s = await this.fh('/stock/market-status', { exchange: 'US' }); hours.setOverride(s); this.marketStatus = s; } catch { /* fall back to calendar */ }
  }

  // ---------- Quotes ----------
  touch(sym) { this.lastUsed.set(sym, Date.now()); }

  setQuote(sym, q, volume = 0) {
    q.symbol = sym;
    q.name = q.name || NAMES.get(sym) || null;
    q.crypto = isCrypto(sym);
    if (q.prevClose) { q.change = q.price - q.prevClose; q.changePct = (q.change / q.prevClose) * 100; } else { q.change = 0; q.changePct = 0; }
    this.quotes.set(sym, q);
    this.recordTick(sym, q.price, q.ts || Date.now(), volume);
    this.emit('quote', q);
  }

  cached(sym) { return this.quotes.get(normalize(sym)) || null; }

  async getQuote(sym, { maxAge = 20000, block = true } = {}) {
    sym = normalize(sym);
    if (!sym) return null;
    this.touch(sym);
    const q = this.quotes.get(sym);
    if (this.mode === 'sim') {
      if (!q) this.simInit(sym);
      return this.quotes.get(sym);
    }
    if (this.quotesFrom === 'finnhub' && isCrypto(sym)) {
      if (q && q.price) return q;
      this.syncSubs();
      for (let i = 0; i < 16 && !this.quotes.get(sym); i++) await sleep(250);
      if (this.quotes.get(sym)) return this.quotes.get(sym);
      return alpaca.enabled ? this.fetchAlpacaQuote(sym).catch(() => null) : null;
    }
    const fresh = q && Date.now() - (q.fetched || 0) < maxAge;
    const wsFresh = q && this.wsSubs.has(sym) && Date.now() - (q.ts || 0) < 15000;
    if (fresh || wsFresh) return q;
    if (q && !block) { if (this.quotesFrom === 'alpaca' || this.budget(15)) this.fetchQuote(sym).catch(() => {}); return q; }
    return this.fetchQuote(sym);
  }

  fetchQuote(sym) {
    if (this.inflight.has(sym)) return this.inflight.get(sym);
    const p = (async () => {
      const prev = this.quotes.get(sym);
      try {
        if (this.quotesFrom === 'alpaca') return await this.fetchAlpacaQuote(sym);
        let d;
        try { d = await this.fh('/quote', { symbol: sym }); } catch (e) {
          if (alpaca.enabled) return await this.fetchAlpacaQuote(sym); // Finnhub down or rate limited
          throw e;
        }
        if (!d || (!d.c && !d.pc)) return prev || null;
        const cur = this.quotes.get(sym) || {};
        const wsNewer = cur.ts && d.t && cur.ts > d.t * 1000;
        const price = wsNewer ? cur.price : d.c;
        const nq = {
          price, prevClose: d.pc, open: d.o,
          high: Math.max(d.h || price, price), low: Math.min(d.l || price, price),
          ts: wsNewer ? cur.ts : (d.t ? d.t * 1000 : Date.now()), fetched: Date.now(), source: 'finnhub', name: cur.name,
        };
        this.setQuote(sym, nq);
        return nq;
      } catch (e) {
        if (prev) return prev;
        throw e;
      } finally {
        this.inflight.delete(sym);
      }
    })();
    this.inflight.set(sym, p);
    return p;
  }

  async fetchAlpacaQuote(sym) {
    let s;
    if (isCrypto(sym)) {
      const b = await alpaca.bars(sym, '1', Date.now() - 26 * 3600e3, null, { crypto: true, max: 2000 });
      if (!b.length) return null;
      const last = b[b.length - 1];
      const dayAgo = b.find((x) => x.time * 1000 >= Date.now() - 24 * 3600e3) || b[0];
      s = { price: last.close, ts: last.time * 1000, prevClose: dayAgo.open, high: Math.max(...b.map((x) => x.high)), low: Math.min(...b.map((x) => x.low)), source: 'alpaca' };
    } else {
      s = await alpaca.stockSnapshot(sym);
    }
    if (!s) return null;
    const nq = { ...s, fetched: Date.now(), name: (this.quotes.get(sym) || {}).name };
    this.setQuote(sym, nq);
    return nq;
  }

  // ---------- Finnhub websocket ----------
  connectWs() {
    let ws;
    try { ws = new WebSocket(`wss://ws.finnhub.io?token=${KEY}`); } catch { return; }
    this.ws = ws;
    this.wsSubs = new Set();
    ws.on('open', () => { this.wsConnected = true; this.wsBackoff = 1000; this.syncSubs(); });
    ws.on('message', (m) => {
      let d;
      try { d = JSON.parse(m); } catch { return; }
      if (d.type !== 'trade' || !Array.isArray(d.data)) return;
      const last = {}, vol = {};
      for (const t of d.data) { last[t.s] = t; vol[t.s] = (vol[t.s] || 0) + (t.v || 0); }
      for (const s of Object.keys(last)) this.onTrade(fromFh(s), last[s].p, last[s].t, vol[s]);
    });
    ws.on('close', () => {
      this.wsConnected = false;
      this.wsBackoff = Math.min(60000, (this.wsBackoff || 1000) * 2);
      setTimeout(() => this.connectWs(), this.wsBackoff).unref();
    });
    ws.on('error', () => {});
  }

  onTrade(sym, price, ts, volume = 0) {
    if (!(price > 0)) return;
    const q = this.quotes.get(sym) || {};
    const nq = { ...q, price, ts: ts || Date.now(), high: Math.max(q.high || price, price), low: Math.min(q.low || price, price), source: 'finnhub-ws' };
    if (isCrypto(sym) && !nq.prevClose) nq.prevClose = this.cryptoPrevClose(sym) || price;
    this.setQuote(sym, nq, volume);
  }

  cryptoPrevClose(sym) {
    const midnight = Math.floor(new Date().setUTCHours(0, 0, 0, 0) / 1000);
    const r = db.prepare('SELECT c FROM bars WHERE symbol=? AND t<=? ORDER BY t DESC LIMIT 1').get(sym, midnight);
    return r ? r.c : null;
  }

  desiredSubs() {
    const now = Date.now();
    const recent = [...this.lastUsed].filter(([, t]) => now - t < 10 * 60000).sort((a, b) => b[1] - a[1]).map(([s]) => s);
    return [...new Set([...this.pinned, ...recent])].filter((s) => !/^[A-Z.]{1,6}\d{6}[CP]\d{8}$/.test(s)).slice(0, WS_MAX);
  }

  syncSubs() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const want = new Set(this.desiredSubs());
    for (const s of want) if (!this.wsSubs.has(s)) { this.ws.send(JSON.stringify({ type: 'subscribe', symbol: toFh(s) })); this.wsSubs.add(s); }
    for (const s of [...this.wsSubs]) if (!want.has(s)) { this.ws.send(JSON.stringify({ type: 'unsubscribe', symbol: toFh(s) })); this.wsSubs.delete(s); }
  }

  maintain() {
    if (this.mode !== 'live') return;
    this.syncSubs();
    const now = Date.now();
    for (const s of this.desiredSubs()) {
      if (this.quotesFrom === 'finnhub' && isCrypto(s)) continue;
      const q = this.quotes.get(s);
      const maxAge = this.quotesFrom === 'alpaca' ? 15000 : 90000;
      if (q && now - (q.fetched || 0) < maxAge && (this.quotesFrom === 'alpaca' || this.wsSubs.has(s) || now - q.fetched < 60000)) continue;
      if (this.quotesFrom === 'finnhub' && !this.budget(20)) break;
      this.fetchQuote(s).catch(() => {});
    }
    // Refresh held option contracts from Alpaca in one batched call.
    if (alpaca.enabled && this.heldOptions.size) this.refreshOptionQuotes([...this.heldOptions]).catch(() => {});
  }

  // ---------- Options (real quotes from Alpaca when configured) ----------
  async refreshOptionQuotes(symbols) {
    const snaps = await alpaca.optionSnapshots(symbols);
    for (const [sym, s] of Object.entries(snaps)) this.optQuotes.set(sym, { ...s, fetched: Date.now() });
  }
  optionQuote(sym) {
    const q = this.optQuotes.get(sym);
    return q && Date.now() - q.fetched < 5 * 60000 ? q : null;
  }
  async optionChain(underlying, expiry) {
    if (!alpaca.enabled) return null;
    const key = `${underlying}|${expiry}`;
    const c = this.chainCache.get(key);
    if (c && Date.now() - c.at < 20000) return c.data;
    const data = await alpaca.optionChain(underlying, expiry);
    for (const [sym, s] of Object.entries(data)) this.optQuotes.set(sym, { ...s, fetched: Date.now() });
    this.chainCache.set(key, { at: Date.now(), data });
    return data;
  }
  async expirations(underlying) {
    if (!alpaca.enabled) return null;
    const c = this.expCache.get(underlying);
    if (c && Date.now() - c.at < 6 * 3600e3) return c.data;
    const data = await alpaca.expirations(underlying);
    this.expCache.set(underlying, { at: Date.now(), data });
    return data;
  }

  // ---------- Simulator ----------
  simInit(sym) {
    if (this.quotes.has(sym)) return;
    const crypto = isCrypto(sym);
    const base = basePrice(sym);
    const n = 3 * 1440;
    const vol = (crypto ? 0.0012 : 0.0007) * Math.sqrt(SIM_SPEED / 3);
    const series = new Array(n);
    series[n - 1] = base;
    for (let i = n - 2; i >= 0; i--) series[i] = series[i + 1] * Math.exp(vol * randn());
    const t0 = Math.floor(Date.now() / 60000) * 60 - (n - 1) * 60;
    const existing = db.prepare('SELECT c FROM bars WHERE symbol=? ORDER BY t DESC LIMIT 1').get(sym);
    let price = base;
    if (existing) price = existing.c;
    else {
      db.transaction(() => {
        for (let i = 0; i < n; i++) {
          const o = i ? series[i - 1] : series[i];
          const c = series[i];
          const wig = Math.abs(randn()) * vol * c * 0.5;
          const v = Math.round((crypto ? 20 : 20000) * (0.5 + Math.random()) * (1 + Math.abs(c - o) / (vol * c)));
          upsertBar.run({ symbol: sym, t: t0 + i * 60, o: roundPx(o), c: roundPx(c), h: roundPx(Math.max(o, c) + wig), l: roundPx(Math.min(o, c) - wig), v });
        }
      })();
    }
    const prev = db.prepare('SELECT c FROM bars WHERE symbol=? AND t<=? ORDER BY t DESC LIMIT 1').get(sym, Math.floor(Date.now() / 1000) - 86400);
    this.setQuote(sym, { price, prevClose: prev ? prev.c : price, open: prev ? prev.c : price, high: price, low: price, ts: Date.now(), source: 'sim' });
  }

  simTick() {
    const open = hours.session() === 'regular';
    for (const [sym, q] of this.quotes) {
      const crypto = isCrypto(sym);
      if (!crypto && !open) continue;
      const sigma = ((crypto ? 0.0012 : 0.0007) / Math.sqrt(60)) * SIM_SPEED;
      const z = randn();
      const price = roundPx(q.price * Math.exp(sigma * z));
      const volume = Math.round((crypto ? 0.4 : 400) * (0.5 + Math.random()) * (1 + Math.abs(z)));
      this.setQuote(sym, { ...q, price, high: Math.max(q.high, price), low: Math.min(q.low, price), ts: Date.now() }, volume);
    }
  }

  // ---------- Bars ----------
  recordTick(sym, price, ts, volume = 0) {
    const t = Math.floor(ts / 60000) * 60;
    let b = this.barState.get(sym);
    if (!b || b.t !== t) {
      if (b) upsertBar.run({ symbol: b.symbol, t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      b = { symbol: sym, t, o: price, h: price, l: price, c: price, v: 0, flushed: 0 };
      this.barState.set(sym, b);
    } else {
      b.h = Math.max(b.h, price); b.l = Math.min(b.l, price); b.c = price;
    }
    b.v += volume || 0;
    if (Date.now() - b.flushed > 5000) {
      upsertBar.run({ symbol: b.symbol, t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      b.flushed = Date.now();
    }
  }

  recorded(sym, res, from) {
    const rows = db.prepare('SELECT t,o,h,l,c,v FROM bars WHERE symbol=? AND t>=? ORDER BY t').all(sym, from);
    return aggregate(rows.map((r) => ({ time: r.t, open: r.o, high: r.h, low: r.l, close: r.c, volume: r.v || 0 })), res);
  }

  // Chart bars: Alpaca history (if configured) stitched to locally recorded live bars.
  async getBars(sym, res = '5', days = 5) {
    sym = normalize(sym);
    const now = Math.floor(Date.now() / 1000);
    const from = now - days * 86400;
    if (alpaca.enabled && this.mode === 'live') {
      const key = `${sym}|${res}|${days}`;
      const c = this.barCache.get(key);
      let hist;
      if (c && Date.now() - c.at < 60000) hist = c.bars;
      else {
        try {
          const native = ['1', '5', '15', '30', '60', 'D', 'W'].includes(res) ? res : '5';
          hist = await alpaca.bars(sym, native, from * 1000, null, { crypto: isCrypto(sym) });
          this.barCache.set(key, { at: Date.now(), bars: hist });
        } catch (e) { this.lastError = { at: Date.now(), message: e.message }; hist = null; }
      }
      if (hist && hist.length) {
        const lastT = hist[hist.length - 1].time;
        const tail = this.recorded(sym, res, lastT).filter((b) => b.time > lastT);
        if (tail.length && res !== 'D' && res !== 'W') return { source: 'alpaca', bars: hist.concat(tail) };
        if (tail.length) { // merge today's live movement into the last daily bar
          const last = { ...hist[hist.length - 1] };
          for (const b of tail) { last.high = Math.max(last.high, b.high); last.low = Math.min(last.low, b.low); last.close = b.close; }
          return { source: 'alpaca', bars: hist.slice(0, -1).concat(last) };
        }
        return { source: 'alpaca', bars: hist };
      }
    }
    if (this.mode === 'live' && this.quotesFrom === 'finnhub' && !isCrypto(sym) && this.candleSupported !== false && this.budget(15)) {
      try {
        const d = await this.fh('/stock/candle', { symbol: sym, resolution: res, from, to: now });
        if (d && d.s === 'ok') {
          this.candleSupported = true;
          return { source: 'finnhub', bars: d.t.map((t, i) => ({ time: t, open: d.o[i], high: d.h[i], low: d.l[i], close: d.c[i], volume: d.v ? d.v[i] : 0 })) };
        }
      } catch (e) { if (e.status === 403) this.candleSupported = false; }
    }
    if (this.mode === 'sim') {
      if (!this.quotes.has(sym)) this.simInit(sym);
      if (res === 'D' || res === 'W') {
        const daily = this.synthDaily(sym, days);
        return { source: 'simulated', bars: res === 'W' ? aggregate(daily, 'W') : daily };
      }
      const rec = this.recorded(sym, res, from);
      if (days > 3 && rec.length) {
        // Older intraday history: synthetic sessions, scaled to join the recorded series.
        const older = (await this.history(sym, res, from * 1000, (rec[0].time - 60) * 1000)).bars.filter((b) => b.time < rec[0].time);
        if (older.length) {
          const k = rec[0].open / older[older.length - 1].close;
          return { source: 'simulated', bars: older.map((b) => ({ ...b, open: roundPx(b.open * k), high: roundPx(b.high * k), low: roundPx(b.low * k), close: roundPx(b.close * k) })).concat(rec) };
        }
      }
      return { source: 'simulated', bars: rec };
    }
    return { source: 'recorded', bars: this.recorded(sym, res, from) };
  }

  /**
   * Long historical series for backtests and replay.
   * Uses Alpaca when configured, otherwise a deterministic synthetic market.
   */
  async history(sym, res, startMs, endMs) {
    sym = normalize(sym);
    if (alpaca.enabled) {
      const bars = await alpaca.bars(sym, res, startMs, endMs, { crypto: isCrypto(sym), max: 60000 });
      return { source: 'alpaca', bars };
    }
    if (res === 'D' || res === 'W') {
      const days = Math.ceil((Date.now() - startMs) / 86400e3) + 5;
      if (!this.quotes.has(sym)) this.simInit(sym);
      const all = this.synthDaily(sym, days).filter((b) => b.time * 1000 >= startMs && (!endMs || b.time * 1000 <= endMs));
      return { source: 'simulated', bars: res === 'W' ? aggregate(all, 'W') : all };
    }
    // Intraday: build each NY session day separately.
    const out = [];
    for (let t = startMs; t <= (endMs || Date.now()); t += 86400e3) {
      const d = hours.nyDate(t);
      if (!isCrypto(sym) && !hours.isTradingDay(d)) continue;
      out.push(...this.synthIntraday(sym, d));
    }
    return { source: 'simulated', bars: aggregate(out, res) };
  }

  // Deterministic simulated daily bars (10 years, regime-switching random walk), cached per symbol per day.
  rawDaily(sym) {
    const today = hours.nyDate();
    this.dailyCache = this.dailyCache || new Map();
    const c = this.dailyCache.get(sym);
    if (c && c.day === today) return c.bars;
    const r = rng(hash(sym + '|daily'));
    const crypto = isCrypto(sym);
    const start = '2016-01-04';
    const bars = [];
    let p = basePrice(sym) * 0.45;
    let drift = 0, vol = 0.015, regime = 0;
    for (let d = start; d <= today; d = hours.addDays(d, 1)) {
      if (!crypto && !hours.isTradingDay(d)) continue;
      if (regime-- <= 0) { drift = (r() - 0.44) * (crypto ? 0.004 : 0.0018); vol = (crypto ? 0.022 : 0.006) + r() * (crypto ? 0.025 : 0.009); regime = 15 + Math.floor(r() * 60); }
      const o = p * Math.exp(gauss(r) * vol * 0.2);
      const c2 = o * Math.exp(drift + gauss(r) * vol);
      const h = Math.max(o, c2) * Math.exp(Math.abs(gauss(r)) * vol * 0.5);
      const l = Math.min(o, c2) * Math.exp(-Math.abs(gauss(r)) * vol * 0.5);
      const v = Math.round((crypto ? 30000 : 3e7) * (0.6 + r()) * (1 + Math.abs(c2 - o) / (o * vol)));
      bars.push({ date: d, time: Math.floor(hours.nyToUtc(d, crypto ? 0 : 9, crypto ? 0 : 30) / 1000), open: o, high: h, low: l, close: c2, volume: v });
      p = c2;
    }
    this.dailyCache.set(sym, { day: today, bars });
    return bars;
  }
  // Daily bars for the last `days` calendar days, scaled so the latest close equals the live simulated price.
  synthDaily(sym, days) {
    const raw = this.rawDaily(sym);
    const live = this.quotes.get(sym);
    const k = live && raw.length ? live.price / raw[raw.length - 1].close : basePrice(sym) / raw[raw.length - 1].close;
    const from = hours.addDays(hours.nyDate(), -Math.ceil(days));
    return raw.filter((b) => b.date >= from).map((b) => ({ time: b.time, open: roundPx(b.open * k), high: roundPx(b.high * k), low: roundPx(b.low * k), close: roundPx(b.close * k), volume: b.volume }));
  }

  // Deterministic simulated 1-minute session for a date, bridged so it opens and closes at that day's daily bar.
  synthIntraday(sym, date) {
    const r = rng(hash(`${sym}|${date}`));
    const crypto = isCrypto(sym);
    const daily = this.synthDaily(sym, Math.max(5, Math.ceil((Date.now() - Date.parse(date)) / 86400e3) + 3));
    const dayBar = daily.find((b) => hours.nyDate(b.time * 1000) === date) || { open: basePrice(sym), close: basePrice(sym) };
    const minutes = crypto ? 1440 : 390;
    const start = crypto ? hours.nyToUtc(date, 0, 0) : hours.nyToUtc(date, 9, 30);
    const baseVol = (crypto ? 0.0011 : 0.0008) * (0.6 + r() * 0.8);
    // Random log-path with U-shaped volatility, then bridged to the daily close.
    const path = [0];
    for (let i = 0; i < minutes; i++) {
      const u = i / minutes;
      const shape = crypto ? 1 : 1.8 - 3.2 * u + 3.4 * u * u;
      path.push(path[i] + gauss(r) * baseVol * shape);
    }
    const target = Math.log(dayBar.close / dayBar.open);
    const end = path[minutes];
    const out = [];
    for (let i = 0; i < minutes; i++) {
      const u = i / minutes, shape = crypto ? 1 : 1.8 - 3.2 * u + 3.4 * u * u;
      const o = dayBar.open * Math.exp(path[i] + (target - end) * (i / minutes));
      const c = dayBar.open * Math.exp(path[i + 1] + (target - end) * ((i + 1) / minutes));
      const h = Math.max(o, c) * (1 + Math.abs(gauss(r)) * baseVol * 0.4);
      const l = Math.min(o, c) * (1 - Math.abs(gauss(r)) * baseVol * 0.4);
      const v = Math.round((crypto ? 15 : 60000) * shape * (0.5 + r()) * (1 + Math.abs(c - o) / (o * baseVol)));
      out.push({ time: Math.floor(start / 1000) + i * 60, open: roundPx(o), high: roundPx(h), low: roundPx(l), close: roundPx(c), volume: v });
    }
    return out;
  }

  // ---------- Search ----------
  async search(q) {
    q = String(q || '').trim().toUpperCase();
    if (!q) return [];
    const local = [...POPULAR, ...CRYPTO]
      .filter(([s, n]) => s.startsWith(q) || n.toUpperCase().includes(q))
      .map(([s, n]) => ({ symbol: s, name: n, type: isCrypto(s) ? 'Crypto' : 'Stock' }));
    if (this.mode !== 'live' || this.quotesFrom !== 'finnhub' || !this.budget(10)) {
      if (/^[A-Z.]{1,5}$/.test(q) && !local.some((x) => x.symbol === q)) local.push({ symbol: q, name: this.mode === 'sim' ? 'Simulated ticker' : 'Ticker', type: 'Stock' });
      return local.slice(0, 15);
    }
    try {
      const d = await this.fh('/search', { q });
      const remote = (d.result || [])
        .filter((x) => !x.symbol.includes('.') && !x.symbol.includes(':'))
        .map((x) => ({ symbol: x.symbol, name: x.description, type: x.type || 'Stock' }));
      const seen = new Set();
      return [...local.filter((x) => isCrypto(x.symbol)), ...remote, ...local]
        .filter((x) => (seen.has(x.symbol) ? false : seen.add(x.symbol))).slice(0, 15);
    } catch { return local.slice(0, 15); }
  }

  status() {
    return {
      mode: this.mode, quotesFrom: this.quotesFrom, session: hours.session(), hoursMode: hours.mode(), wsConnected: this.wsConnected,
      wsSubscriptions: this.wsSubs.size, apiCallsLastMinute: this.usage(), apiRateLimit: RATE,
      finnhub: !!KEY, candles: this.candleSupported, lastError: this.lastError, nextOpen: hours.nextOpen(),
      alpaca: alpaca.status(),
    };
  }
}

// Aggregate 1-minute (or finer) bars into a coarser resolution.
function aggregate(bars, res) {
  if (res === '1' || !bars.length) return bars;
  const out = [];
  let cur = null;
  for (const b of bars) {
    let bucket;
    if (res === 'D') bucket = Math.floor(hours.nyToUtc(hours.nyDate(b.time * 1000), 0, 0) / 1000);
    else if (res === 'W') { const d = hours.nyDate(b.time * 1000); const wd = hours.weekday(d); bucket = Math.floor(hours.nyToUtc(hours.addDays(d, -((wd + 6) % 7)), 0, 0) / 1000); }
    else bucket = Math.floor(b.time / (Number(res) * 60)) * Number(res) * 60;
    if (!cur || cur.time !== bucket) {
      if (cur) out.push(cur);
      cur = { time: bucket, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0 };
    } else {
      cur.high = Math.max(cur.high, b.high); cur.low = Math.min(cur.low, b.low); cur.close = b.close; cur.volume += b.volume || 0;
    }
  }
  if (cur) out.push(cur);
  return out;
}

module.exports = { Market, normalize, isCrypto, NAMES, aggregate };
