'use strict';
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const db = require('./db');
const hours = require('./hours');
const opt = require('./options');
const { Market, normalize, isCrypto, NAMES } = require('./market');
const { Engine, UserError, DEFAULT_SETTINGS, settingsOf, assetType } = require('./engine');
const backtest = require('./backtest');
const challenges = require('./challenges');
const notify = require('./notify');

const PORT = Number(process.env.PORT) || 8787;
const AUTH_OFF = process.env.DISABLE_AUTH === '1';
const COOKIE = 'pt_session';

const market = new Market();
const engine = new Engine(market);

// ---------- first-run setup ----------
if (!db.getMeta('pw_hash') && process.env.APP_PASSWORD) db.setMeta('pw_hash', bcrypt.hashSync(process.env.APP_PASSWORD, 10));
if (!db.prepare('SELECT 1 FROM portfolios LIMIT 1').get()) {
  db.prepare('INSERT INTO portfolios(name,starting_cash,cash,settings,created_at) VALUES(?,?,?,?,?)').run('Main', 100000, 100000, '{}', Date.now());
}
if (!db.prepare('SELECT 1 FROM watchlist LIMIT 1').get()) {
  ['SPY', 'QQQ', 'AAPL', 'NVDA', 'TSLA', 'XOM', 'BTC-USD', 'ETH-USD'].forEach((s, i) => db.prepare('INSERT INTO watchlist(symbol,pos) VALUES(?,?)').run(s, i));
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  if (e instanceof UserError) return res.status(400).json({ error: e.message });
  console.error(e);
  res.status(e.status === 429 ? 429 : 500).json({ error: e.message || 'Server error' });
});

// ---------- auth ----------
function authed(req) {
  if (AUTH_OFF) return true;
  const t = req.cookies[COOKIE];
  if (!t) return false;
  const s = db.prepare('SELECT created FROM sessions WHERE token=?').get(t);
  return !!s && Date.now() - s.created < 30 * 86400e3;
}
function startSession(res) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token,created) VALUES(?,?)').run(token, Date.now());
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', maxAge: 30 * 86400e3, secure: process.env.COOKIE_SECURE === '1' });
}
const failures = new Map();

app.get('/api/auth', (req, res) => res.json({ authed: authed(req), needsSetup: !AUTH_OFF && !db.getMeta('pw_hash'), authDisabled: AUTH_OFF }));
app.post('/api/setup', (req, res) => {
  if (db.getMeta('pw_hash')) return res.status(400).json({ error: 'Already set up' });
  const pw = String(req.body.password || '');
  if (pw.length < 6) return res.status(400).json({ error: 'Use at least 6 characters' });
  db.setMeta('pw_hash', bcrypt.hashSync(pw, 10));
  startSession(res);
  res.json({ ok: true });
});
app.post('/api/login', async (req, res) => {
  const ip = req.ip;
  const f = failures.get(ip) || { n: 0, t: 0 };
  if (f.n >= 5 && Date.now() - f.t < 60000) return res.status(429).json({ error: 'Too many attempts. Wait a minute.' });
  const hash = db.getMeta('pw_hash');
  if (hash && bcrypt.compareSync(String(req.body.password || ''), hash)) {
    failures.delete(ip);
    startSession(res);
    return res.json({ ok: true });
  }
  failures.set(ip, { n: f.n + 1, t: Date.now() });
  res.status(401).json({ error: 'Wrong password' });
});
app.post('/api/logout', (req, res) => {
  if (req.cookies[COOKIE]) db.prepare('DELETE FROM sessions WHERE token=?').run(req.cookies[COOKIE]);
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});
app.use('/api', (req, res, next) => (authed(req) ? next() : res.status(401).json({ error: 'Not signed in' })));
app.post('/api/password', (req, res) => {
  const hash = db.getMeta('pw_hash');
  if (hash && !bcrypt.compareSync(String(req.body.current || ''), hash)) return res.status(400).json({ error: 'Current password is wrong' });
  const pw = String(req.body.password || '');
  if (pw.length < 6) return res.status(400).json({ error: 'Use at least 6 characters' });
  db.setMeta('pw_hash', bcrypt.hashSync(pw, 10));
  db.prepare('DELETE FROM sessions').run();
  startSession(res);
  res.json({ ok: true });
});

// ---------- status / market data ----------
app.get('/api/status', (req, res) => res.json(market.status()));

app.get('/api/quote/:symbol', wrap(async (req, res) => {
  const sym = normalize(req.params.symbol);
  if (opt.parseOcc(sym)) {
    const pid = Number(req.query.pid) || null;
    const m = await engine.optionMark(sym, pid ? engine.settings(pid) : DEFAULT_SETTINGS, true);
    if (!m) return res.status(404).json({ error: 'Unknown underlying' });
    return res.json({ ...m, description: opt.describe(sym), assetType: 'option' });
  }
  const q = await market.getQuote(sym);
  if (!q) return res.status(404).json({ error: `No data for ${sym}` });
  res.json({ ...q, assetType: assetType(sym) });
}));

app.get('/api/quotes', wrap(async (req, res) => {
  const syms = String(req.query.symbols || '').split(',').map(normalize).filter(Boolean).slice(0, 60);
  const out = {};
  await Promise.all(syms.map(async (s) => { try { const q = await market.getQuote(s, { block: !market.cached(s) }); if (q) out[s] = q; } catch { /* skip */ } }));
  res.json(out);
}));

app.get('/api/search', wrap(async (req, res) => res.json(await market.search(req.query.q))));

app.get('/api/bars/:symbol', wrap(async (req, res) => {
  const res_ = ['1', '5', '15', '30', '60', 'D', 'W'].includes(req.query.res) ? req.query.res : '5';
  const days = Math.min(3650, Math.max(1, Number(req.query.days) || 5));
  res.json(await market.getBars(req.params.symbol, res_, days));
}));

// ---------- options ----------
async function expirationsFor(sym) {
  if (market.alpaca.enabled) {
    try { const e = await market.expirations(sym); if (e && e.length) return { list: e, source: 'alpaca' }; } catch { /* fall back */ }
  }
  return { list: opt.expirations(), source: 'model' };
}
app.get('/api/options/:symbol/expirations', wrap(async (req, res) => {
  const sym = normalize(req.params.symbol);
  if (isCrypto(sym)) throw new UserError('Options are available for stocks and ETFs only');
  res.json((await expirationsFor(sym)).list);
}));
app.get('/api/options/:symbol/chain', wrap(async (req, res) => {
  const sym = normalize(req.params.symbol);
  if (isCrypto(sym)) throw new UserError('Options are available for stocks and ETFs only');
  const ex = await expirationsFor(sym);
  const exps = ex.list;
  const exp = exps.includes(req.query.exp) ? req.query.exp : exps[0];
  const q = await market.getQuote(sym);
  if (!q) throw new UserError(`No data for ${sym}`);
  const pid = Number(req.query.pid) || null;
  const s = pid ? engine.settings(pid) : DEFAULT_SETTINGS;
  let chain = null, source = 'model', note = null;
  if (market.alpaca.enabled) {
    try {
      const real = await market.optionChain(sym, exp);
      const strikes = new Map();
      for (const [occSym, c] of Object.entries(real || {})) {
        const o = opt.parseOcc(occSym);
        if (!o || Math.abs(o.strike / q.price - 1) > 0.4) continue;
        const model = opt.priceOption(occSym, q.price, s);
        const merged = c.ask > 0
          ? { ...model, bid: c.bid > 0 ? c.bid : 0, ask: c.ask, mid: Math.round(((Math.max(c.bid, 0) + c.ask) / 2) * 100) / 100,
              iv: c.iv ?? model.iv, delta: c.delta ?? model.delta, gamma: c.gamma ?? model.gamma, theta: c.theta ?? model.theta, vega: c.vega ?? model.vega,
              volume: c.volume, last: c.last, source: 'alpaca' }
          : { ...model, source: 'model' };
        merged.price = merged.mid;
        if (!strikes.has(o.strike)) strikes.set(o.strike, { strike: o.strike });
        strikes.get(o.strike)[o.right === 'C' ? 'call' : 'put'] = merged;
      }
      const rows = [...strikes.values()].filter((r) => r.call && r.put).sort((a, b) => a.strike - b.strike);
      if (rows.length) { chain = rows; source = 'alpaca'; }
    } catch (e) { note = `Alpaca chain unavailable (${e.message}); showing model prices.`; }
  }
  if (!chain) chain = opt.chain(sym, exp, q.price, s);
  res.json({ symbol: sym, expiry: exp, expirations: exps, underlying: q, chain, iv: s.default_iv, source, expirationSource: ex.source, note });
}));
// Price a set of legs and preview the buying-power impact without placing anything.
app.post('/api/portfolios/:id/preview', wrap(async (req, res) => {
  const id = pidOf(req);
  const s = engine.settings(id);
  const legs = (req.body.legs || []).map((l) => ({ symbol: normalize(l.symbol), type: assetType(normalize(l.symbol)), side: l.side, ratio: Number(l.ratio) || (assetType(normalize(l.symbol)) === 'stock' ? 100 : 1) }));
  if (!legs.length) throw new UserError('No legs');
  const qty = Math.max(1, Number(req.body.qty) || 1);
  const marks = [];
  for (const l of legs) {
    const m = await engine.mark(l.symbol, s, true);
    if (!m) throw new UserError(`No price for ${l.symbol}`);
    marks.push({ symbol: l.symbol, ...m, quote: undefined });
  }
  const px = await engine.comboPrices(legs, s, false);
  let bp = null, error = null;
  try { bp = await engine.checkTrade(id, s, legs.map((l, i) => ({ symbol: l.symbol, type: l.type, side: l.side, qty: l.ratio * qty, price: px.legs[i] }))); } catch (e) { if (e instanceof UserError) error = e.message; else throw e; }
  res.json({ marks, natural: px, bpBefore: bp ? bp.bpBefore : null, bpAfter: bp ? bp.bpAfter : null, error });
}));

// ---------- portfolios ----------
const pidOf = (req) => {
  const id = Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM portfolios WHERE id=?').get(id)) throw new UserError('Portfolio not found');
  return id;
};
app.get('/api/portfolios', (req, res) => {
  res.json(db.prepare('SELECT id,name,starting_cash,cash,created_at,settings FROM portfolios ORDER BY id').all().map((p) => ({ ...p, settings: settingsOf(p) })));
});
app.post('/api/portfolios', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60) || 'Portfolio';
  const cash = Number(req.body.starting_cash) || 100000;
  if (cash <= 0 || cash > 1e10) throw new UserError('Starting cash must be between $1 and $10B');
  const settings = { ...DEFAULT_SETTINGS, ...(req.body.settings || {}) };
  const info = db.prepare('INSERT INTO portfolios(name,starting_cash,cash,settings,created_at) VALUES(?,?,?,?,?)').run(name, cash, cash, JSON.stringify(settings), Date.now());
  await engine.snapshot(info.lastInsertRowid);
  res.json({ id: info.lastInsertRowid });
}));
app.patch('/api/portfolios/:id', wrap(async (req, res) => {
  const id = pidOf(req);
  const p = db.prepare('SELECT * FROM portfolios WHERE id=?').get(id);
  if (req.body.name) db.prepare('UPDATE portfolios SET name=? WHERE id=?').run(String(req.body.name).trim().slice(0, 60), id);
  if (req.body.settings) {
    const cur = settingsOf(p);
    const next = { ...cur };
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
      if (req.body.settings[k] === undefined) continue;
      next[k] = typeof DEFAULT_SETTINGS[k] === 'boolean' ? !!req.body.settings[k] : Number(req.body.settings[k]);
      if (typeof next[k] === 'number' && (!Number.isFinite(next[k]) || next[k] < 0)) throw new UserError(`Invalid value for ${k}`);
    }
    db.prepare('UPDATE portfolios SET settings=? WHERE id=?').run(JSON.stringify(next), id);
  }
  res.json({ ok: true });
}));
app.post('/api/portfolios/:id/reset', wrap(async (req, res) => {
  const id = pidOf(req);
  const p = db.prepare('SELECT * FROM portfolios WHERE id=?').get(id);
  const cash = Number(req.body.starting_cash) || p.starting_cash;
  db.transaction(() => {
    for (const t of ['positions', 'orders', 'trades', 'snapshots']) db.prepare(`DELETE FROM ${t} WHERE portfolio_id=?`).run(id);
    db.prepare('UPDATE portfolios SET cash=?, starting_cash=?, created_at=? WHERE id=?').run(cash, cash, Date.now(), id);
  })();
  await engine.snapshot(id);
  engine.emit('orders', { portfolio_id: id });
  res.json({ ok: true });
}));
app.post('/api/portfolios/:id/cash', wrap(async (req, res) => {
  const id = pidOf(req);
  const amt = Number(req.body.amount);
  if (!Number.isFinite(amt) || amt === 0) throw new UserError('Enter a non-zero amount');
  const p = db.prepare('SELECT * FROM portfolios WHERE id=?').get(id);
  if (p.cash + amt < 0) throw new UserError('Cannot withdraw more than available cash');
  db.transaction(() => {
    db.prepare('UPDATE portfolios SET cash=cash+?, starting_cash=starting_cash+? WHERE id=?').run(amt, amt, id);
    db.prepare(`INSERT INTO trades(portfolio_id,symbol,asset_type,side,qty,price,commission,realized_pl,ts,kind,note) VALUES(?,?,?,?,?,?,0,NULL,?,?,?)`)
      .run(id, 'USD', 'cash', amt > 0 ? 'deposit' : 'withdraw', Math.abs(amt), 1, Date.now(), 'cash', amt > 0 ? 'Deposit' : 'Withdrawal');
  })();
  await engine.snapshot(id);
  res.json({ ok: true });
}));
app.delete('/api/portfolios/:id', wrap(async (req, res) => {
  const id = pidOf(req);
  if (db.prepare('SELECT COUNT(*) n FROM portfolios').get().n <= 1) throw new UserError('You need at least one portfolio');
  db.prepare('DELETE FROM portfolios WHERE id=?').run(id);
  res.json({ ok: true });
}));

app.get('/api/portfolios/:id/summary', wrap(async (req, res) => res.json(await engine.state(pidOf(req)))));

app.get('/api/portfolios/:id/orders', wrap(async (req, res) => {
  const id = pidOf(req);
  const status = req.query.status;
  const limit = Math.min(1000, Number(req.query.limit) || 300);
  const rows = status && status !== 'all'
    ? db.prepare('SELECT * FROM orders WHERE portfolio_id=? AND status=? ORDER BY id DESC LIMIT ?').all(id, status, limit)
    : db.prepare('SELECT * FROM orders WHERE portfolio_id=? ORDER BY id DESC LIMIT ?').all(id, limit);
  res.json(rows.map((o) => ({ ...o, description: o.asset_type === 'option' ? opt.describe(o.symbol) : null })));
}));
app.post('/api/portfolios/:id/orders', wrap(async (req, res) => {
  const id = pidOf(req);
  const order = await engine.placeOrder(id, req.body || {});
  res.json(order);
}));
app.post('/api/portfolios/:id/close', wrap(async (req, res) => {
  const id = pidOf(req);
  const sym = normalize(req.body.symbol);
  const pos = db.prepare('SELECT * FROM positions WHERE portfolio_id=? AND symbol=?').get(id, sym);
  if (!pos) throw new UserError('No position in ' + sym);
  const qty = req.body.qty ? Math.min(Number(req.body.qty), Math.abs(pos.qty)) : Math.abs(pos.qty);
  db.prepare("UPDATE orders SET status='cancelled', reason='Position closed', updated_at=? WHERE portfolio_id=? AND symbol=? AND status='open' AND parent_id IS NOT NULL").run(Date.now(), id, sym);
  res.json(await engine.placeOrder(id, { symbol: sym, side: pos.qty > 0 ? 'sell' : 'buy', qty, type: 'market', tif: 'day', note: req.body.note }));
}));
app.delete('/api/orders/:oid', wrap(async (req, res) => res.json(engine.cancelOrder(Number(req.params.oid)))));
app.patch('/api/orders/:oid', wrap(async (req, res) => {
  if (req.body.note !== undefined && Object.keys(req.body).length === 1) {
    db.prepare('UPDATE orders SET note=? WHERE id=?').run(String(req.body.note).slice(0, 2000), Number(req.params.oid));
    return res.json({ ok: true });
  }
  res.json(await engine.modifyOrder(Number(req.params.oid), req.body || {}));
}));
app.post('/api/portfolios/:id/cancel-all', wrap(async (req, res) => {
  const id = pidOf(req);
  const r = db.prepare("UPDATE orders SET status='cancelled', reason='Cancel all', updated_at=? WHERE portfolio_id=? AND status='open'").run(Date.now(), id);
  engine.emit('orders', { portfolio_id: id });
  res.json({ cancelled: r.changes });
}));

app.get('/api/portfolios/:id/trades', wrap(async (req, res) => {
  const id = pidOf(req);
  const rows = db.prepare('SELECT * FROM trades WHERE portfolio_id=? ORDER BY ts DESC LIMIT ?').all(id, Math.min(5000, Number(req.query.limit) || 1000));
  res.json(rows.map((t) => ({ ...t, description: t.asset_type === 'option' ? opt.describe(t.symbol) : null })));
}));
app.patch('/api/trades/:tid', wrap(async (req, res) => {
  const t = db.prepare('SELECT * FROM trades WHERE id=?').get(Number(req.params.tid));
  if (!t) throw new UserError('Trade not found');
  const note = req.body.note !== undefined ? String(req.body.note).slice(0, 4000) : t.note;
  const tags = req.body.tags !== undefined ? String(req.body.tags).slice(0, 300) : t.tags;
  db.prepare('UPDATE trades SET note=?, tags=? WHERE id=?').run(note, tags, t.id);
  res.json({ ok: true });
}));
app.get('/api/portfolios/:id/trades.csv', wrap(async (req, res) => {
  const id = pidOf(req);
  const rows = db.prepare('SELECT * FROM trades WHERE portfolio_id=? ORDER BY ts').all(id);
  const esc = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const head = ['id', 'time', 'kind', 'symbol', 'description', 'asset_type', 'side', 'qty', 'price', 'commission', 'realized_pl', 'tags', 'note'];
  const lines = [head.join(',')].concat(rows.map((t) => [t.id, new Date(t.ts).toISOString(), t.kind, t.symbol, t.asset_type === 'option' ? opt.describe(t.symbol) : '', t.asset_type, t.side, t.qty, t.price, t.commission, t.realized_pl, t.tags, t.note].map(esc).join(',')));
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="trades-portfolio-${id}.csv"`);
  res.send(lines.join('\n'));
}));

app.get('/api/portfolios/:id/equity', wrap(async (req, res) => {
  const id = pidOf(req);
  const days = Number(req.query.days) || 0;
  const from = days ? Date.now() - days * 86400e3 : 0;
  const rows = db.prepare('SELECT ts,equity,cash,benchmark FROM snapshots WHERE portfolio_id=? AND ts>=? ORDER BY ts').all(id, from);
  const st = await engine.state(id);
  const spy = market.cached('SPY');
  rows.push({ ts: Date.now(), equity: st.equity, cash: st.cash, benchmark: spy ? spy.price : null });
  res.json(rows);
}));
app.get('/api/portfolios/:id/analytics', wrap(async (req, res) => res.json(engine.analytics(pidOf(req)))));

// ---------- watchlist ----------
app.get('/api/watchlist', (req, res) => res.json(db.prepare('SELECT symbol FROM watchlist ORDER BY pos, symbol').all().map((r) => ({ symbol: r.symbol, name: NAMES.get(r.symbol) || null }))));
app.post('/api/watchlist', wrap(async (req, res) => {
  const sym = normalize(req.body.symbol);
  if (!sym || opt.parseOcc(sym)) throw new UserError('Enter a stock or crypto symbol');
  const q = await market.getQuote(sym);
  if (!q) throw new UserError(`No data for ${sym}`);
  const max = db.prepare('SELECT COALESCE(MAX(pos),0) m FROM watchlist').get().m;
  db.prepare('INSERT OR IGNORE INTO watchlist(symbol,pos) VALUES(?,?)').run(sym, max + 1);
  res.json({ ok: true });
}));
app.delete('/api/watchlist/:symbol', (req, res) => {
  db.prepare('DELETE FROM watchlist WHERE symbol=?').run(normalize(req.params.symbol));
  res.json({ ok: true });
});

// ---------- alerts & notifications ----------
app.get('/api/alerts', (req, res) => res.json(db.prepare('SELECT * FROM alerts ORDER BY active DESC, id DESC LIMIT 300').all()));
app.post('/api/alerts', wrap(async (req, res) => {
  const sym = normalize(req.body.symbol);
  const kind = req.body.kind;
  const value = Number(req.body.value);
  if (!sym || opt.parseOcc(sym)) throw new UserError('Enter a stock or crypto symbol');
  if (!['above', 'below', 'pct_up', 'pct_down'].includes(kind)) throw new UserError('Pick an alert type');
  if (!(value > 0)) throw new UserError('Enter a positive value');
  const q = await market.getQuote(sym);
  if (!q) throw new UserError(`No data for ${sym}`);
  const info = db.prepare('INSERT INTO alerts(symbol,kind,value,ref_price,note,repeat,active,created_at,last_price) VALUES(?,?,?,?,?,?,1,?,?)')
    .run(sym, kind, value, q.price, req.body.note ? String(req.body.note).slice(0, 300) : null, req.body.repeat ? 1 : 0, Date.now(), q.price);
  res.json(db.prepare('SELECT * FROM alerts WHERE id=?').get(info.lastInsertRowid));
}));
app.patch('/api/alerts/:aid', wrap(async (req, res) => {
  const a = db.prepare('SELECT * FROM alerts WHERE id=?').get(Number(req.params.aid));
  if (!a) throw new UserError('Alert not found');
  if (req.body.active !== undefined) {
    const q = market.cached(a.symbol);
    db.prepare('UPDATE alerts SET active=?, triggered_at=NULL, ref_price=COALESCE(?,ref_price), last_price=COALESCE(?,last_price) WHERE id=?').run(req.body.active ? 1 : 0, q ? q.price : null, q ? q.price : null, a.id);
  }
  res.json({ ok: true });
}));
app.delete('/api/alerts/:aid', (req, res) => { db.prepare('DELETE FROM alerts WHERE id=?').run(Number(req.params.aid)); res.json({ ok: true }); });
app.get('/api/notify', (req, res) => { const c = notify.config(); res.json({ ...c, ntfy_token: c.ntfy_token ? '••••' : '' }); });
app.put('/api/notify', (req, res) => {
  const b = req.body || {};
  const next = {};
  for (const k of ['ntfy_url', 'webhook_url']) if (b[k] !== undefined) {
    const v = String(b[k]).trim();
    if (v && !/^https?:\/\//.test(v)) return res.status(400).json({ error: `${k.replace('_', ' ')} must start with http:// or https://` });
    next[k] = v;
  }
  if (b.ntfy_token !== undefined && b.ntfy_token !== '••••') next.ntfy_token = String(b.ntfy_token).trim();
  for (const k of ['fills', 'alerts', 'expiry', 'rejects']) if (b[k] !== undefined) next[k] = !!b[k];
  notify.save(next);
  res.json({ ok: true });
});
app.post('/api/notify/test', wrap(async (req, res) => {
  const c = notify.config();
  if (!c.ntfy_url && !c.webhook_url) throw new UserError('Add an ntfy topic URL or webhook URL first');
  res.json(await notify.send('Paper Desk test', 'Notifications are working. You will get fills, alerts and expiry warnings here.', { tags: ['white_check_mark'], kind: null }));
}));

// ---------- chart drawings ----------
app.get('/api/drawings/:symbol', (req, res) => res.json(db.prepare('SELECT * FROM drawings WHERE symbol=? ORDER BY id').all(normalize(req.params.symbol)).map((d) => ({ ...d, data: JSON.parse(d.data) }))));
app.post('/api/drawings', wrap(async (req, res) => {
  const sym = normalize(req.body.symbol);
  if (!['hline', 'trend'].includes(req.body.kind)) throw new UserError('Unknown drawing');
  const info = db.prepare('INSERT INTO drawings(symbol,kind,data,color,created_at) VALUES(?,?,?,?,?)').run(sym, req.body.kind, JSON.stringify(req.body.data || {}), req.body.color || null, Date.now());
  res.json({ id: info.lastInsertRowid });
}));
app.delete('/api/drawings/:did', (req, res) => { db.prepare('DELETE FROM drawings WHERE id=?').run(Number(req.params.did)); res.json({ ok: true }); });
app.delete('/api/drawings/symbol/:symbol', (req, res) => { db.prepare('DELETE FROM drawings WHERE symbol=?').run(normalize(req.params.symbol)); res.json({ ok: true }); });

// ---------- replay ----------
const REPLAY_POOL = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'TSLA', 'META', 'AMD', 'GOOGL', 'NFLX', 'JPM', 'XOM', 'CVX', 'BA', 'IWM', 'COST', 'PLTR'];
function prevTradingDays(date, n) {
  const out = [];
  let d = date;
  while (out.length < n) { d = hours.addDays(d, -1); if (hours.isTradingDay(d)) out.unshift(d); }
  return out;
}
app.get('/api/replay/random', (req, res) => {
  const today = hours.nyDate();
  let d;
  for (let i = 0; i < 50; i++) {
    d = hours.addDays(today, -(3 + Math.floor(Math.random() * 720)));
    if (hours.isTradingDay(d)) break;
  }
  const pool = req.query.symbol ? [normalize(req.query.symbol)] : REPLAY_POOL;
  res.json({ symbol: pool[Math.floor(Math.random() * pool.length)], date: d });
});
app.get('/api/replay/data', wrap(async (req, res) => {
  const sym = normalize(req.query.symbol);
  const date = String(req.query.date || '');
  if (!sym || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UserError('Pick a symbol and date');
  const crypto = isCrypto(sym);
  if (!crypto && !hours.isTradingDay(date)) throw new UserError(`${date} is not a trading day (weekend or market holiday)`);
  if (date >= hours.nyDate()) throw new UserError('Pick a date before today');
  const ctxDays = crypto ? [hours.addDays(date, -1)] : prevTradingDays(date, 2);
  const start = crypto ? hours.nyToUtc(ctxDays[0], 0, 0) : hours.nyToUtc(ctxDays[0], 9, 30);
  const end = crypto ? hours.nyToUtc(hours.addDays(date, 1), 0, 0) - 1 : hours.nyToUtc(date, 16, 0) - 1;
  const h = await market.history(sym, '1', start, end);
  const inSession = (b) => {
    if (crypto) return true;
    const p = hours.nyParts(new Date(b.time * 1000));
    const m = p.hour * 60 + p.minute;
    return m >= 570 && m < 960;
  };
  const bars = h.bars.filter(inSession);
  const dayStart = Math.floor((crypto ? hours.nyToUtc(date, 0, 0) : hours.nyToUtc(date, 9, 30)) / 1000);
  const context = bars.filter((b) => b.time < dayStart);
  const session = bars.filter((b) => b.time >= dayStart);
  if (session.length < 30) throw new UserError(`Not enough 1-minute data for ${sym} on ${date}`);
  res.json({ symbol: sym, date, context, session, source: h.source });
}));
app.get('/api/replay/sessions', (req, res) => res.json(db.prepare('SELECT id,symbol,date,blind,starting_cash,ending_equity,pnl,trades,wins,max_dd,note,created_at FROM replay_sessions ORDER BY id DESC LIMIT 200').all()));
app.get('/api/replay/sessions/:rid', (req, res) => {
  const r = db.prepare('SELECT * FROM replay_sessions WHERE id=?').get(Number(req.params.rid));
  if (!r) return res.status(404).json({ error: 'Not found' });
  res.json({ ...r, log: JSON.parse(r.log || '[]') });
});
app.post('/api/replay/sessions', wrap(async (req, res) => {
  const b = req.body || {};
  const info = db.prepare(`INSERT INTO replay_sessions(symbol,date,blind,starting_cash,ending_equity,pnl,trades,wins,max_dd,log,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(normalize(b.symbol), String(b.date), b.blind ? 1 : 0, Number(b.starting_cash) || 0, Number(b.ending_equity) || 0, Number(b.pnl) || 0,
      Number(b.trades) || 0, Number(b.wins) || 0, Number(b.max_dd) || 0, JSON.stringify(b.log || []).slice(0, 500000), b.note ? String(b.note).slice(0, 4000) : null, Date.now());
  res.json({ id: info.lastInsertRowid });
}));
app.delete('/api/replay/sessions/:rid', (req, res) => { db.prepare('DELETE FROM replay_sessions WHERE id=?').run(Number(req.params.rid)); res.json({ ok: true }); });

// ---------- backtester ----------
const BT_LIMITS = { D: 3650 * 2, W: 3650 * 2, '60': 730, '30': 365, '15': 120, '5': 45 };
app.post('/api/backtest', wrap(async (req, res) => {
  const cfg = req.body || {};
  const sym = normalize(cfg.symbol);
  if (!sym || opt.parseOcc(sym)) throw new UserError('Enter a stock, ETF or crypto symbol');
  const r = BT_LIMITS[cfg.res] ? cfg.res : 'D';
  const end = cfg.end ? Date.parse(cfg.end + 'T23:59:59Z') : Date.now();
  let start = cfg.start ? Date.parse(cfg.start + 'T00:00:00Z') : end - 3 * 365 * 86400e3;
  if (!(start < end)) throw new UserError('Start date must be before end date');
  start = Math.max(start, end - BT_LIMITS[r] * 86400e3);
  // Load extra warm-up bars so long indicators (e.g. SMA 200) are ready on day one.
  const warm = r === 'D' ? 320 * 86400e3 * 1.45 : r === 'W' ? 220 * 7 * 86400e3 : 0;
  const h = await market.history(sym, r, start - warm, end);
  let bars = h.bars;
  if (!bars.length) throw new UserError(`No history for ${sym}`);
  const firstIdx = bars.findIndex((b) => b.time * 1000 >= start);
  try {
    const out = backtest.run(bars, { ...cfg, warmup: firstIdx });
    // Trim the warm-up period from the outputs.
    const t0 = bars[Math.max(0, firstIdx)].time;
    out.equity = out.equity.filter((p) => p.time >= t0);
    out.buyHold = out.buyHold.filter((p) => p.time >= t0);
    res.json({ ...out, symbol: sym, res: r, source: h.source, bars: bars.filter((b) => b.time >= t0).map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume })) });
  } catch (e) { throw new UserError(e.message); }
}));
app.get('/api/backtests', (req, res) => res.json(db.prepare('SELECT * FROM backtests ORDER BY id DESC LIMIT 100').all().map((b) => ({ ...b, config: JSON.parse(b.config), summary: b.summary ? JSON.parse(b.summary) : null }))));
app.post('/api/backtests', wrap(async (req, res) => {
  const info = db.prepare('INSERT INTO backtests(name,config,summary,created_at) VALUES(?,?,?,?)').run(String(req.body.name || 'Backtest').slice(0, 80), JSON.stringify(req.body.config || {}), JSON.stringify(req.body.summary || null), Date.now());
  res.json({ id: info.lastInsertRowid });
}));
app.delete('/api/backtests/:bid', (req, res) => { db.prepare('DELETE FROM backtests WHERE id=?').run(Number(req.params.bid)); res.json({ ok: true }); });

// ---------- challenges ----------
function replayRuns() { try { return JSON.parse(db.getMeta('replay_challenges') || '[]'); } catch { return []; } }
async function challengeStatus(def, run, state) {
  const ctx = def.replay ? challenges.replayContext(run.startedAt) : challenges.context(run.portfolio, run, state);
  const rows = challenges.score(def, def.evaluate(ctx));
  let status = run.status || 'active';
  if (status === 'active') {
    if (rows.some((r) => r.fail)) status = 'failed';
    else if (rows.every((r) => r.ok) && (def.id !== 'steady-climber' && def.id !== 'small-account' ? true : true)) status = 'passed';
    else if (Date.now() > run.endsAt) status = 'failed';
  }
  return { rows, status };
}
app.get('/api/challenges', wrap(async (req, res) => {
  const runs = [];
  for (const p of db.prepare('SELECT * FROM portfolios WHERE challenge IS NOT NULL').all()) {
    const ch = JSON.parse(p.challenge);
    const def = challenges.CHALLENGES.find((c) => c.id === ch.id);
    if (!def) continue;
    const st = await engine.state(p.id);
    const r = await challengeStatus(def, { ...ch, portfolio: p }, st);
    if (r.status !== 'active' && ch.status !== r.status) {
      ch.status = r.status; ch.finishedAt = Date.now();
      db.prepare('UPDATE portfolios SET challenge=? WHERE id=?').run(JSON.stringify(ch), p.id);
    }
    runs.push({ ...ch, portfolioId: p.id, portfolioName: p.name, rows: r.rows, status: r.status });
  }
  const rr = replayRuns();
  for (const ch of rr) {
    const def = challenges.CHALLENGES.find((c) => c.id === ch.id);
    const r = await challengeStatus(def, ch, null);
    if (r.status !== 'active' && ch.status !== r.status) { ch.status = r.status; ch.finishedAt = Date.now(); }
    runs.push({ ...ch, rows: r.rows, status: r.status });
  }
  db.setMeta('replay_challenges', JSON.stringify(rr));
  res.json({ defs: challenges.CHALLENGES.map(({ evaluate, ...d }) => d), runs: runs.sort((a, b) => b.startedAt - a.startedAt) });
}));
app.post('/api/challenges/:cid/start', wrap(async (req, res) => {
  const def = challenges.CHALLENGES.find((c) => c.id === req.params.cid);
  if (!def) throw new UserError('Unknown challenge');
  const now = Date.now();
  const run = { id: def.id, title: def.title, startedAt: now, endsAt: now + def.days * 86400e3, startCash: def.cash || 0, status: 'active' };
  if (def.replay) {
    const rr = replayRuns().filter((r) => !(r.id === def.id && r.status === 'active'));
    rr.push(run);
    db.setMeta('replay_challenges', JSON.stringify(rr));
    return res.json({ ok: true });
  }
  const settings = { ...DEFAULT_SETTINGS, ...(def.settings || {}) };
  const info = db.prepare('INSERT INTO portfolios(name,starting_cash,cash,settings,created_at,challenge) VALUES(?,?,?,?,?,?)')
    .run(`Challenge: ${def.title}`, def.cash, def.cash, JSON.stringify(settings), now, JSON.stringify(run));
  await engine.snapshot(info.lastInsertRowid);
  res.json({ ok: true, portfolioId: info.lastInsertRowid });
}));
app.post('/api/challenges/abandon', wrap(async (req, res) => {
  const pid = Number(req.body.portfolioId);
  if (pid) {
    const p = db.prepare('SELECT * FROM portfolios WHERE id=?').get(pid);
    if (p && p.challenge) { const ch = JSON.parse(p.challenge); ch.status = 'abandoned'; db.prepare('UPDATE portfolios SET challenge=? WHERE id=?').run(JSON.stringify(ch), pid); }
  } else {
    const rr = replayRuns().map((r) => (r.id === req.body.id && r.status === 'active' ? { ...r, status: 'abandoned' } : r));
    db.setMeta('replay_challenges', JSON.stringify(rr));
  }
  res.json({ ok: true });
}));

// ---------- learning progress ----------
app.get('/api/lessons/progress', (req, res) => res.json(Object.fromEntries(db.prepare('SELECT id, done_at FROM lesson_progress').all().map((r) => [r.id, r.done_at]))));
app.post('/api/lessons/:lid/done', (req, res) => {
  if (req.body.done === false) db.prepare('DELETE FROM lesson_progress WHERE id=?').run(req.params.lid);
  else db.prepare('INSERT OR REPLACE INTO lesson_progress(id,done_at) VALUES(?,?)').run(req.params.lid, Date.now());
  res.json({ ok: true });
});

// ---------- live stream (Server-Sent Events) ----------
const clients = new Set();
app.get('/api/stream', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  clients.add(res);
  req.on('close', () => clients.delete(res));
});
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) c.write(msg);
}
let pendingQuotes = new Map();
market.on('quote', (q) => pendingQuotes.set(q.symbol, { symbol: q.symbol, price: q.price, change: q.change, changePct: q.changePct, ts: q.ts }));
setInterval(() => {
  if (!pendingQuotes.size) return;
  broadcast('quotes', [...pendingQuotes.values()]);
  pendingQuotes = new Map();
}, 1000).unref();
setInterval(() => broadcast('ping', { t: Date.now(), session: hours.session() }), 20000).unref();
engine.on('fill', (e) => broadcast('fill', e));
engine.on('reject', (e) => broadcast('reject', e));
engine.on('orders', (e) => broadcast('orders', e));
engine.on('alert', (e) => broadcast('alert', e));

// ---------- static ----------
app.get('/vendor/lightweight-charts.js', (req, res) =>
  res.sendFile(path.join(__dirname, '..', 'node_modules', 'lightweight-charts', 'dist', 'lightweight-charts.standalone.production.js')));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: 0 }));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

app.listen(PORT, () => {
  console.log(`Paper trader listening on http://0.0.0.0:${PORT}`);
  console.log(`Quotes: ${market.mode === 'live' ? market.quotesFrom : 'simulated'} | Alpaca: ${market.alpaca.enabled ? 'on' : 'off'} | Market hours: ${hours.mode()} | Auth: ${AUTH_OFF ? 'disabled' : 'on'}`);
});
