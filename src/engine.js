'use strict';
// Order matching, accounting, risk checks, combos, trade plans, option expiry, alerts and snapshots.
const EventEmitter = require('events');
const db = require('./db');
const hours = require('./hours');
const opt = require('./options');
const notify = require('./notify');
const { normalize, isCrypto } = require('./market');

const DEFAULT_SETTINGS = {
  commission_per_trade: 0,
  commission_per_contract: 0.65,
  crypto_fee_bps: 10,
  slippage_bps: 2,
  allow_short: true,
  allow_fractional: false,
  options_enabled: true,
  require_plan: false,     // require a stop-loss on every new stock/crypto position
  max_risk_pct: 0,         // 0 = off; otherwise reject trades whose planned risk exceeds this % of equity
  default_iv: 0.30,
  risk_free: 0.04,
};
const ORDER_TYPES = ['market', 'limit', 'stop', 'stop_limit', 'trailing_stop'];
const EPS = 1e-9;

const r2 = (x) => Math.round(x * 100) / 100;
const rq = (x) => Math.round(x * 1e8) / 1e8;
const roundPx = (p) => (Math.abs(p) >= 1 ? r2(p) : Math.round(p * 1e6) / 1e6);

function assetType(sym) { return opt.parseOcc(sym) ? 'option' : isCrypto(sym) ? 'crypto' : 'stock'; }
function mult(type) { return type === 'option' ? 100 : 1; }
function settingsOf(p) { let s = {}; try { s = JSON.parse(p.settings || '{}'); } catch { /* ignore */ } return { ...DEFAULT_SETTINGS, ...s }; }
function commission(s, type, qty, price) {
  if (type === 'option') return r2(s.commission_per_contract * qty);
  if (type === 'crypto') return r2((qty * price * s.crypto_fee_bps) / 1e4);
  return r2(s.commission_per_trade);
}
function parseJson(x) { if (!x) return null; try { return JSON.parse(x); } catch { return null; } }
class UserError extends Error {}

/**
 * Collateral requirement for a book of positions [{symbol, asset_type, qty, price}].
 * - Short stock: 150% of market value.
 * - Options: per underlying, the worst-case cash liability at expiry, net of long shares that can be
 *   delivered against short calls. Positions with unlimited risk (naked short calls) are flagged.
 */
function requirement(book) {
  let shortStock = 0;
  const byU = new Map();
  for (const p of book) {
    if (Math.abs(p.qty) < EPS) continue;
    if (p.asset_type === 'stock' && p.qty < 0) shortStock += 1.5 * -p.qty * (p.price || 0);
    if (p.asset_type === 'option') {
      const o = opt.parseOcc(p.symbol);
      if (!byU.has(o.underlying)) byU.set(o.underlying, []);
      byU.get(o.underlying).push({ ...o, qty: p.qty });
    }
  }
  let options = 0;
  const unbounded = [];
  const perUnderlying = {};
  for (const [u, legs] of byU) {
    if (!legs.some((l) => l.qty < 0)) { perUnderlying[u] = 0; continue; }
    const stock = book.find((p) => p.symbol === u && p.asset_type === 'stock');
    const shares = stock && stock.qty > 0 ? stock.qty : 0;
    const maxK = Math.max(...legs.map((l) => l.strike));
    const liability = (S) => {
      let pay = 0;
      for (const l of legs) pay += l.qty * 100 * Math.max(0, l.right === 'C' ? S - l.strike : l.strike - S);
      return -pay - shares * S;
    };
    const pts = [0, ...legs.map((l) => l.strike), maxK * 2];
    let worst = 0;
    for (const S of pts) worst = Math.max(worst, liability(S));
    if (liability(maxK * 8) > liability(maxK * 4) + 0.01) unbounded.push(u);
    perUnderlying[u] = worst;
    options += worst;
  }
  return { shortStock, options, total: shortStock + options, unbounded, perUnderlying };
}

const q = {
  portfolio: db.prepare('SELECT * FROM portfolios WHERE id=?'),
  portfolios: db.prepare('SELECT * FROM portfolios ORDER BY id'),
  positions: db.prepare('SELECT * FROM positions WHERE portfolio_id=? ORDER BY symbol'),
  allPositions: db.prepare('SELECT * FROM positions'),
  position: db.prepare('SELECT * FROM positions WHERE portfolio_id=? AND symbol=?'),
  upsertPos: db.prepare(`INSERT INTO positions(portfolio_id,symbol,asset_type,qty,avg_cost,opened_at,plan) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(portfolio_id,symbol) DO UPDATE SET qty=excluded.qty, avg_cost=excluded.avg_cost, opened_at=excluded.opened_at, plan=excluded.plan`),
  delPos: db.prepare('DELETE FROM positions WHERE portfolio_id=? AND symbol=?'),
  setCash: db.prepare('UPDATE portfolios SET cash=? WHERE id=?'),
  order: db.prepare('SELECT * FROM orders WHERE id=?'),
  openOrders: db.prepare("SELECT * FROM orders WHERE status='open' ORDER BY id"),
  insertTrade: db.prepare(`INSERT INTO trades(portfolio_id,order_id,symbol,asset_type,side,qty,price,commission,realized_pl,ts,kind,note,r_multiple,setup,strategy,combo_order_id)
    VALUES(@portfolio_id,@order_id,@symbol,@asset_type,@side,@qty,@price,@commission,@realized_pl,@ts,@kind,@note,@r_multiple,@setup,@strategy,@combo_order_id)`),
  snapshot: db.prepare('INSERT OR REPLACE INTO snapshots(portfolio_id,ts,equity,cash,benchmark) VALUES(?,?,?,?,?)'),
};

class Engine extends EventEmitter {
  constructor(market) {
    super();
    this.market = market;
    this.busy = false;
    this.locks = new Set();
    this.expiryWarned = new Set();
    setInterval(() => this.tick().catch((e) => console.error('[engine]', e)), 2000).unref();
    setInterval(() => this.snapshotAll().catch((e) => console.error('[snapshot]', e)), 5 * 60000).unref();
    setTimeout(() => this.snapshotAll().catch(() => {}), 5000).unref();
  }

  settings(pid) { const p = q.portfolio.get(pid); return p ? settingsOf(p) : { ...DEFAULT_SETTINGS }; }

  // ---------- pricing ----------
  async optionMark(sym, s, block) {
    const o = opt.parseOcc(sym);
    const uq = await this.market.getQuote(o.underlying, { block: block || !this.market.cached(o.underlying) });
    if (!uq) return null;
    const model = opt.priceOption(sym, uq.price, s);
    const real = this.market.optionQuote(sym);
    if (real && real.ask > 0) {
      const bid = real.bid > 0 ? real.bid : 0;
      const mid = Math.round(((bid + real.ask) / 2) * 100) / 100;
      return {
        ...model, bid, ask: real.ask, mid, price: mid, source: 'alpaca',
        iv: real.iv ?? model.iv, delta: real.delta ?? model.delta, gamma: real.gamma ?? model.gamma,
        theta: real.theta ?? model.theta, vega: real.vega ?? model.vega, last: real.last, volume: real.volume,
      };
    }
    return { ...model, source: 'model' };
  }
  async mark(sym, s, block = false) {
    if (assetType(sym) === 'option') return this.optionMark(sym, s, block);
    const qt = await this.market.getQuote(sym, { block: block || !this.market.cached(sym) });
    if (!qt) return null;
    return { price: qt.price, bid: qt.price, ask: qt.price, prevClose: qt.prevClose, quote: qt };
  }
  async safeMark(sym, s, block) { try { return await this.mark(sym, s, block); } catch { return null; } }

  // ---------- account state ----------
  async state(pid) {
    const p = q.portfolio.get(pid);
    if (!p) throw new UserError('Portfolio not found');
    const s = settingsOf(p);
    let longMV = 0, shortMV = 0, optMV = 0, dayChange = 0, unrealized = 0;
    const rows = [];
    const greeks = {};
    const g = (u) => (greeks[u] = greeks[u] || { underlying: u, delta: 0, gamma: 0, theta: 0, vega: 0, price: null });
    for (const x of q.positions.all(pid)) {
      const m = await this.safeMark(x.symbol, s);
      const k = mult(x.asset_type);
      const price = m ? m.price : x.avg_cost;
      const mv = x.qty * price * k;
      const cost = x.qty * x.avg_cost * k;
      const upl = mv - cost;
      unrealized += upl;
      let dc = null;
      if (x.asset_type !== 'option' && m && m.prevClose) {
        const ref = x.opened_at > hours.startOfNyDay() ? x.avg_cost : m.prevClose;
        dc = x.qty * (price - ref);
        dayChange += dc;
      }
      const plan = parseJson(x.plan);
      const row = {
        symbol: x.symbol, asset_type: x.asset_type, qty: x.qty, avg_cost: x.avg_cost, opened_at: x.opened_at,
        price, mv, cost, upl, uplPct: cost ? (upl / Math.abs(cost)) * 100 : 0, dayChange: dc,
        stale: !m, changePct: m && m.quote ? m.quote.changePct : null, plan,
      };
      if (plan && plan.riskPerUnit) row.openR = (price - x.avg_cost) * Math.sign(x.qty) / plan.riskPerUnit;
      if (x.asset_type === 'option') {
        const o = opt.parseOcc(x.symbol);
        Object.assign(row, { description: opt.describe(x.symbol), underlying: o.underlying, bid: m?.bid, ask: m?.ask, delta: m?.delta, gamma: m?.gamma, theta: m?.theta, vega: m?.vega, iv: m?.iv, dte: m?.dte, quoteSource: m?.source });
        optMV += mv;
        if (m) {
          const G = g(o.underlying);
          G.delta += (m.delta || 0) * 100 * x.qty;
          G.gamma += (m.gamma || 0) * 100 * x.qty;
          G.theta += (m.theta || 0) * 100 * x.qty;
          G.vega += (m.vega || 0) * 100 * x.qty;
          G.price = m.underlyingPrice;
        }
      } else {
        if (x.qty > 0) longMV += mv; else shortMV += mv;
        const G = g(x.symbol);
        G.delta += x.qty;
        G.price = price;
      }
      rows.push(row);
    }
    const req = requirement(rows);
    const equity = p.cash + longMV + shortMV + optMV;
    const bp = p.cash - req.total;
    const sod = db.prepare('SELECT equity FROM snapshots WHERE portfolio_id=? AND ts<? ORDER BY ts DESC LIMIT 1').get(pid, hours.startOfNyDay());
    const realizedToday = db.prepare('SELECT COALESCE(SUM(COALESCE(realized_pl,0)-commission),0) v FROM trades WHERE portfolio_id=? AND ts>=?').get(pid, hours.startOfNyDay()).v;
    const dayPL = sod ? equity - sod.equity : dayChange + realizedToday;
    for (const r of rows) r.weight = equity ? (Math.abs(r.mv) / equity) * 100 : 0;
    const gl = Object.values(greeks).map((x) => ({ ...x, dollarDelta: x.price ? x.delta * x.price : null }));
    const totals = gl.reduce((a, x) => ({ dollarDelta: a.dollarDelta + (x.dollarDelta || 0), theta: a.theta + x.theta, vega: a.vega + x.vega }), { dollarDelta: 0, theta: 0, vega: 0 });
    return {
      portfolio: { id: p.id, name: p.name, starting_cash: p.starting_cash, created_at: p.created_at, settings: s, challenge: parseJson(p.challenge) },
      cash: p.cash, equity, longMV, shortMV, optMV, bp,
      optionReserve: req.options, shortRequirement: req.shortStock, reserveByUnderlying: req.perUnderlying,
      unrealized, dayPL, dayPLPct: sod && sod.equity ? (dayPL / sod.equity) * 100 : (p.starting_cash ? (dayPL / p.starting_cash) * 100 : 0),
      totalPL: equity - p.starting_cash, totalPLPct: ((equity - p.starting_cash) / p.starting_cash) * 100,
      marginCall: bp < -0.01, positions: rows, greeks: gl.filter((x) => Math.abs(x.delta) > EPS || Math.abs(x.theta) > EPS), greekTotals: totals,
    };
  }

  /**
   * Simulates a set of fills against the current book and throws a UserError if the result is not allowed.
   * changes: [{symbol, type, side, qty, price}]
   */
  async checkTrade(pid, s, changes) {
    const st = await this.state(pid);
    const book = new Map(st.positions.map((p) => [p.symbol, { symbol: p.symbol, asset_type: p.asset_type, qty: p.qty, price: p.price }]));
    let cash = st.cash;
    let risky = false;
    for (const c of changes) {
      const cur = book.get(c.symbol) || { symbol: c.symbol, asset_type: c.type, qty: 0, price: c.price };
      const before = cur.qty;
      cur.qty = rq(cur.qty + (c.side === 'buy' ? c.qty : -c.qty));
      book.set(c.symbol, cur);
      cash += (c.side === 'buy' ? -1 : 1) * c.qty * c.price * mult(c.type) - commission(s, c.type, c.qty, c.price);
      if (cur.qty < -EPS && c.type === 'crypto') throw new UserError('Crypto cannot be sold short. Reduce quantity to what you hold.');
      if (cur.qty < -EPS && c.type === 'stock' && !s.allow_short) throw new UserError('Short selling is disabled for this portfolio (Settings → Trading rules).');
      if (Math.abs(cur.qty) > Math.abs(before) + EPS || Math.sign(cur.qty) !== Math.sign(before)) risky = true;
    }
    const after = requirement([...book.values()]);
    if (after.unbounded.length) {
      throw new UserError(`That would leave uncovered short calls on ${after.unbounded.join(', ')} (unlimited risk). Hold 100 shares per short call, or buy a higher-strike call to make it a spread.`);
    }
    const newBp = cash - after.total;
    if (newBp < -0.005 && (risky || newBp < st.bp - 0.005)) {
      throw new UserError(`Insufficient buying power: this needs ${(st.bp - newBp).toFixed(2)} and you have ${Math.max(0, st.bp).toFixed(2)} available.`);
    }
    return { bpAfter: newBp, requirementAfter: after, bpBefore: st.bp };
  }

  // ---------- trade plans ----------
  normalizePlan(body, side, entry, type, equity, s) {
    const p = body.plan || {};
    const num = (v) => (v === '' || v == null ? null : Number(v));
    const plan = {
      setup: p.setup ? String(p.setup).slice(0, 60) : null,
      thesis: p.thesis ? String(p.thesis).slice(0, 2000) : null,
      stop: num(p.stop), target: num(p.target),
    };
    if (plan.stop != null && type !== 'option') {
      if (side === 'buy' && plan.stop >= entry) throw new UserError('Your plan stop must be below the entry price for a long trade');
      if (side === 'sell' && plan.stop <= entry) throw new UserError('Your plan stop must be above the entry price for a short trade');
      plan.riskPerUnit = Math.abs(entry - plan.stop);
    }
    if (plan.target != null && type !== 'option') {
      if (side === 'buy' && plan.target <= entry) throw new UserError('Your plan target must be above the entry price for a long trade');
      if (side === 'sell' && plan.target >= entry) throw new UserError('Your plan target must be below the entry price for a short trade');
    }
    if (type === 'option' && side === 'buy') plan.riskPerUnit = entry; // premium is the max loss
    if (plan.riskPerUnit && plan.target != null) plan.rr = Math.abs(plan.target - entry) / plan.riskPerUnit;
    plan.entry = entry;
    if (!plan.setup && !plan.thesis && plan.stop == null && plan.target == null && !plan.riskPerUnit) return null;
    return plan;
  }

  // ---------- placing orders ----------
  async placeOrder(pid, body) {
    if (Array.isArray(body.legs) && body.legs.length) return this.placeCombo(pid, body);
    const p = q.portfolio.get(pid);
    if (!p) throw new UserError('Portfolio not found');
    const s = settingsOf(p);
    const symbol = normalize(body.symbol);
    if (!symbol) throw new UserError('Symbol is required');
    const type = assetType(symbol);
    const side = body.side;
    if (!['buy', 'sell'].includes(side)) throw new UserError('Side must be buy or sell');
    let qty = Number(body.qty);
    if (!(qty > 0)) throw new UserError('Quantity must be greater than zero');
    if (type === 'crypto') qty = rq(qty);
    else if (!(type === 'stock' && s.allow_fractional) && !Number.isInteger(qty)) throw new UserError(type === 'option' ? 'Option contracts must be whole numbers' : 'Whole shares only (enable fractional shares in Settings)');
    const otype = body.type || 'market';
    if (!ORDER_TYPES.includes(otype)) throw new UserError('Unknown order type');
    if (type === 'option' && !['market', 'limit'].includes(otype)) throw new UserError('Options support market and limit orders');
    if (type === 'option' && !s.options_enabled) throw new UserError('Options trading is disabled for this portfolio');
    if (type === 'option' && hours.optionExpiryTs(opt.parseOcc(symbol).expiry) <= Date.now()) throw new UserError('That option has expired');

    const num = (v) => (v === '' || v == null ? null : Number(v));
    const limit = num(body.limit_price), stop = num(body.stop_price);
    const trailAmt = num(body.trail_amount), trailPct = num(body.trail_percent);
    if (['limit', 'stop_limit'].includes(otype) && !(limit > 0)) throw new UserError('Limit price is required');
    if (['stop', 'stop_limit'].includes(otype) && !(stop > 0)) throw new UserError('Stop price is required');
    if (otype === 'trailing_stop' && !(trailAmt > 0) && !(trailPct > 0)) throw new UserError('Trail amount ($) or percent (%) is required');
    const tif = body.tif === 'gtc' ? 'gtc' : 'day';
    const extended = body.extended && type === 'stock' && ['limit', 'stop_limit'].includes(otype) ? 1 : 0;

    const m = await this.mark(symbol, s, true);
    if (!m || !(m.price > 0) && !(m.ask > 0)) throw new UserError(`No price available for ${symbol}. Check the symbol.`);
    const exec = type === 'option' ? (side === 'buy' ? m.ask : m.bid) : m.price;
    const est = otype === 'limit' || otype === 'stop_limit' ? limit : otype === 'stop' ? stop : exec;

    let tp = num(body.take_profit), sl = num(body.stop_loss);
    const cur = q.position.get(pid, symbol);
    const pos = cur ? cur.qty : 0;
    const opening = Math.abs(rq(pos + (side === 'buy' ? qty : -qty))) > Math.abs(pos) + EPS;
    const st = opening ? await this.state(pid) : null;
    const plan = opening ? this.normalizePlan(body, side, est, type, st.equity, s) : null;
    if (plan && body.plan && body.plan.bracket && type !== 'option') { tp = tp || plan.target; sl = sl || plan.stop; }
    if (opening && s.require_plan && type !== 'option' && !(plan && plan.stop)) throw new UserError('This portfolio requires a trade plan with a stop-loss for every new position (Settings → Trading rules).');
    if (opening && s.max_risk_pct > 0 && plan && plan.riskPerUnit) {
      const risk = plan.riskPerUnit * qty * mult(type);
      if (risk > (st.equity * s.max_risk_pct) / 100 + 0.01) throw new UserError(`Planned risk $${risk.toFixed(2)} is over your ${s.max_risk_pct}% per-trade limit ($${((st.equity * s.max_risk_pct) / 100).toFixed(2)}). Reduce size or tighten the stop.`);
    }

    if ((tp || sl) && type === 'option') throw new UserError('Bracket exits are for stocks and crypto');
    if ((tp || sl) && !['market', 'limit'].includes(otype)) throw new UserError('Bracket exits require a market or limit entry');
    const ref = otype === 'limit' ? limit : m.price;
    if (side === 'buy') {
      if (tp && tp <= ref) throw new UserError('Take-profit must be above the entry price for a buy');
      if (sl && sl >= ref) throw new UserError('Stop-loss must be below the entry price for a buy');
    } else {
      if (tp && tp >= ref) throw new UserError('Take-profit must be below the entry price for a sell/short');
      if (sl && sl <= ref) throw new UserError('Stop-loss must be above the entry price for a sell/short');
    }

    await this.checkTrade(pid, s, [{ symbol, type, side, qty, price: est }]);

    let expires = null;
    if (type === 'crypto') expires = tif === 'day' ? Date.now() + 24 * 3600e3 : null;
    else if (tif === 'day') expires = hours.nextClose(!!extended);
    if (type === 'option') {
      const ex = hours.optionExpiryTs(opt.parseOcc(symbol).expiry);
      expires = expires ? Math.min(expires, ex) : ex;
    }
    const now = Date.now();
    const info = db.prepare(`INSERT INTO orders(portfolio_id,symbol,asset_type,side,qty,type,limit_price,stop_price,trail_amount,trail_percent,watermark,
      tif,extended,status,created_at,updated_at,expires_at,take_profit,stop_loss,note,plan,strategy)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?, 'open',?,?,?,?,?,?,?,?)`).run(
      pid, symbol, type, side, qty, otype, limit, stop, trailAmt, trailPct, otype === 'trailing_stop' ? m.price : null,
      tif, extended, now, now, expires, tp, sl, body.note ? String(body.note).slice(0, 2000) : (plan && plan.thesis) || null,
      plan ? JSON.stringify(plan) : null, body.strategy ? String(body.strategy).slice(0, 60) : null);
    const order = q.order.get(info.lastInsertRowid);
    this.emit('orders', { portfolio_id: pid });
    await this.processOrder(order);
    return q.order.get(order.id);
  }

  // Multi-leg order. legs: [{symbol, side, ratio}]; limit_price = net per combo unit (+debit / −credit).
  async placeCombo(pid, body) {
    const p = q.portfolio.get(pid);
    if (!p) throw new UserError('Portfolio not found');
    const s = settingsOf(p);
    if (!s.options_enabled) throw new UserError('Options trading is disabled for this portfolio');
    const qty = Number(body.qty);
    if (!(qty > 0) || !Number.isInteger(qty)) throw new UserError('Quantity must be a whole number of combos');
    if (body.legs.length > 6) throw new UserError('Up to 6 legs per order');
    const legs = body.legs.map((l) => {
      const symbol = normalize(l.symbol);
      const type = assetType(symbol);
      if (type === 'crypto') throw new UserError('Crypto cannot be part of an options combo');
      if (!['buy', 'sell'].includes(l.side)) throw new UserError('Each leg needs a side');
      const ratio = Number(l.ratio) || (type === 'stock' ? 100 : 1);
      if (!(ratio > 0) || !Number.isInteger(ratio)) throw new UserError('Leg ratios must be whole numbers');
      if (type === 'option' && hours.optionExpiryTs(opt.parseOcc(symbol).expiry) <= Date.now()) throw new UserError(`${opt.describe(symbol)} has expired`);
      return { symbol, type, side: l.side, ratio };
    });
    const underlyings = new Set(legs.map((l) => (l.type === 'option' ? opt.parseOcc(l.symbol).underlying : l.symbol)));
    if (underlyings.size !== 1) throw new UserError('All legs must be on the same underlying');
    if (new Set(legs.map((l) => l.symbol)).size !== legs.length) throw new UserError('Each leg must be a different contract');
    const underlying = [...underlyings][0];
    const otype = body.type === 'limit' ? 'limit' : 'market';
    const limit = body.limit_price === '' || body.limit_price == null ? null : Number(body.limit_price);
    if (otype === 'limit' && !Number.isFinite(limit)) throw new UserError('Enter a net limit price (positive = debit, negative = credit)');

    const px = await this.comboPrices(legs, s, true);
    if (!px) throw new UserError('Could not price every leg right now');
    const est = otype === 'limit' ? limit : px.net;
    const changes = legs.map((l, i) => ({ symbol: l.symbol, type: l.type, side: l.side, qty: l.ratio * qty, price: px.legs[i] }));
    await this.checkTrade(pid, s, changes);

    const tif = body.tif === 'gtc' ? 'gtc' : 'day';
    let expires = tif === 'day' ? hours.nextClose(false) : null;
    for (const l of legs) if (l.type === 'option') { const ex = hours.optionExpiryTs(opt.parseOcc(l.symbol).expiry); expires = expires ? Math.min(expires, ex) : ex; }
    const plan = body.plan ? {
      setup: body.plan.setup ? String(body.plan.setup).slice(0, 60) : null,
      thesis: body.plan.thesis ? String(body.plan.thesis).slice(0, 2000) : null,
      maxLoss: Number(body.plan.maxLoss) || null, maxProfit: Number(body.plan.maxProfit) || null,
    } : null;
    const now = Date.now();
    const info = db.prepare(`INSERT INTO orders(portfolio_id,symbol,asset_type,side,qty,type,limit_price,tif,status,created_at,updated_at,expires_at,note,legs,plan,strategy)
      VALUES(?,?,?,?,?,?,?,?,'open',?,?,?,?,?,?,?)`).run(
      pid, underlying, 'combo', est >= 0 ? 'buy' : 'sell', qty, otype, limit, tif, now, now, expires,
      body.note ? String(body.note).slice(0, 2000) : (plan && plan.thesis) || null, JSON.stringify(legs), plan ? JSON.stringify(plan) : null,
      body.strategy ? String(body.strategy).slice(0, 60) : 'Custom');
    const order = q.order.get(info.lastInsertRowid);
    this.emit('orders', { portfolio_id: pid });
    await this.processOrder(order);
    return q.order.get(order.id);
  }

  // Natural (crossing) price per leg plus net price per combo unit.
  async comboPrices(legs, s, block = false) {
    const out = [];
    let net = 0;
    for (const l of legs) {
      const m = await this.safeMark(l.symbol, s, block);
      if (!m) return null;
      const buy = l.side === 'buy';
      let price = l.type === 'option' ? (buy ? m.ask : m.bid) : m.price * (1 + ((buy ? 1 : -1) * s.slippage_bps) / 1e4);
      price = roundPx(price);
      out.push(price);
      net += (buy ? 1 : -1) * price * l.ratio * mult(l.type) / 100;
    }
    return { legs: out, net: Math.round(net * 100) / 100 };
  }

  cancelOrder(id, reason = 'Cancelled by user') {
    const o = q.order.get(id);
    if (!o) throw new UserError('Order not found');
    if (o.status !== 'open') throw new UserError(`Order is already ${o.status}`);
    db.prepare("UPDATE orders SET status='cancelled', reason=?, updated_at=? WHERE id=?").run(reason, Date.now(), id);
    this.emit('orders', { portfolio_id: o.portfolio_id });
    return q.order.get(id);
  }

  async modifyOrder(id, body) {
    const o = q.order.get(id);
    if (!o) throw new UserError('Order not found');
    if (o.status !== 'open') throw new UserError(`Order is already ${o.status}`);
    const fields = {};
    for (const k of ['qty', 'limit_price', 'stop_price', 'trail_amount', 'trail_percent']) {
      if (body[k] !== undefined && body[k] !== '') {
        const v = Number(body[k]);
        if (!Number.isFinite(v) || (!(v > 0) && !(k === 'limit_price' && o.asset_type === 'combo'))) throw new UserError(`${k.replace('_', ' ')} is invalid`);
        fields[k] = v;
      }
    }
    if (body.tif) fields.tif = body.tif === 'gtc' ? 'gtc' : 'day';
    if (fields.tif === 'gtc' && !['option', 'combo'].includes(o.asset_type)) fields.expires_at = null;
    if (fields.tif === 'day' && o.asset_type === 'stock') fields.expires_at = hours.nextClose(!!o.extended);
    if (fields.qty && o.asset_type !== 'crypto' && !Number.isInteger(fields.qty) && !(o.asset_type === 'stock' && this.settings(o.portfolio_id).allow_fractional)) throw new UserError('Whole quantities only');
    if (fields.qty && fields.qty > o.qty && o.asset_type !== 'combo') {
      const s = this.settings(o.portfolio_id);
      const m = await this.mark(o.symbol, s, true);
      await this.checkTrade(o.portfolio_id, s, [{ symbol: o.symbol, type: o.asset_type, side: o.side, qty: fields.qty, price: fields.limit_price || o.limit_price || m.price }]);
    }
    if (!Object.keys(fields).length) return o;
    fields.updated_at = Date.now();
    const sets = Object.keys(fields).map((k) => `${k}=@${k}`).join(',');
    db.prepare(`UPDATE orders SET ${sets} WHERE id=@id`).run({ ...fields, id });
    this.emit('orders', { portfolio_id: o.portfolio_id });
    const updated = q.order.get(id);
    await this.processOrder(updated);
    return q.order.get(id);
  }

  canTradeNow(o) {
    if (o.asset_type === 'crypto') return true;
    const sess = hours.session();
    if (sess === 'regular') return true;
    return !!o.extended && (sess === 'pre' || sess === 'post');
  }

  // ---------- matching ----------
  async processOrder(o) {
    if (o.status !== 'open' || this.locks.has(o.id)) return;
    if (!this.canTradeNow(o)) return;
    this.locks.add(o.id);
    try {
      if (o.asset_type === 'combo') return await this.processCombo(o);
      const s = this.settings(o.portfolio_id);
      const m = await this.safeMark(o.symbol, s);
      if (!m || !(m.price > 0) && !(m.ask > 0)) return;
      const buy = o.side === 'buy';
      const price = m.price;
      const exec = o.asset_type === 'option' ? (buy ? m.ask : m.bid) : price;
      const slip = (px) => (o.asset_type === 'option' ? px : px * (1 + ((buy ? 1 : -1) * s.slippage_bps) / 1e4));
      let fill = null;
      switch (o.type) {
        case 'market': fill = slip(exec); break;
        case 'limit':
          if (buy ? exec <= o.limit_price : exec >= o.limit_price) fill = buy ? Math.min(exec, o.limit_price) : Math.max(exec, o.limit_price);
          break;
        case 'stop':
          if (buy ? price >= o.stop_price : price <= o.stop_price) fill = slip(price);
          break;
        case 'stop_limit': {
          let trig = o.triggered;
          if (!trig && (buy ? price >= o.stop_price : price <= o.stop_price)) {
            trig = 1;
            db.prepare('UPDATE orders SET triggered=1, updated_at=? WHERE id=?').run(Date.now(), o.id);
          }
          if (trig && (buy ? price <= o.limit_price : price >= o.limit_price)) fill = buy ? Math.min(price, o.limit_price) : Math.max(price, o.limit_price);
          break;
        }
        case 'trailing_stop': {
          const wm = buy ? Math.min(o.watermark ?? price, price) : Math.max(o.watermark ?? price, price);
          const stopPx = o.trail_percent
            ? (buy ? wm * (1 + o.trail_percent / 100) : wm * (1 - o.trail_percent / 100))
            : (buy ? wm + o.trail_amount : wm - o.trail_amount);
          if (wm !== o.watermark || Math.abs((o.stop_price || 0) - stopPx) > 1e-9) {
            db.prepare('UPDATE orders SET watermark=?, stop_price=? WHERE id=?').run(wm, roundPx(stopPx), o.id);
          }
          if (buy ? price >= stopPx : price <= stopPx) fill = slip(price);
          break;
        }
        default: break;
      }
      if (fill == null) return;
      fill = o.asset_type === 'crypto' ? Math.round(fill * 1e6) / 1e6 : roundPx(fill);

      const cur = q.position.get(o.portfolio_id, o.symbol);
      const pos = cur ? cur.qty : 0;
      if (o.parent_id) {
        const closes = buy ? pos < -EPS : pos > EPS;
        if (!closes) { this.cancelOrder(o.id, 'Position already closed'); return; }
        if (o.qty > Math.abs(pos) + EPS) {
          o.qty = Math.abs(pos);
          db.prepare('UPDATE orders SET qty=? WHERE id=?').run(o.qty, o.id);
        }
      }
      try {
        await this.checkTrade(o.portfolio_id, s, [{ symbol: o.symbol, type: o.asset_type, side: o.side, qty: o.qty, price: fill }]);
      } catch (e) {
        if (e instanceof UserError) return this.reject(o, e.message);
        throw e;
      }
      this.fill(o.id, [{ symbol: o.symbol, type: o.asset_type, side: o.side, qty: o.qty, price: fill }], fill, s);
    } finally {
      this.locks.delete(o.id);
    }
  }

  async processCombo(o) {
    const s = this.settings(o.portfolio_id);
    const legs = parseJson(o.legs) || [];
    const px = await this.comboPrices(legs, s);
    if (!px) return;
    if (o.type === 'limit' && px.net > o.limit_price + 1e-9) return;
    const fills = legs.map((l, i) => ({ symbol: l.symbol, type: l.type, side: l.side, qty: l.ratio * o.qty, price: px.legs[i] }));
    try { await this.checkTrade(o.portfolio_id, s, fills); } catch (e) {
      if (e instanceof UserError) return this.reject(o, e.message);
      throw e;
    }
    this.fill(o.id, fills, px.net, s);
  }

  reject(o, reason) {
    db.prepare("UPDATE orders SET status='rejected', reason=?, updated_at=? WHERE id=?").run(reason, Date.now(), o.id);
    this.emit('orders', { portfolio_id: o.portfolio_id });
    const ord = q.order.get(o.id);
    this.emit('reject', { portfolio_id: o.portfolio_id, order: ord });
    notify.send('Order rejected', `${o.symbol}: ${reason}`, { tags: ['x'], kind: 'rejects' }).catch(() => {});
  }

  // Applies one fill to cash/position. Returns {realized, plan}.
  applyToBook(pid, symbol, type, side, qty, price, comm, ts, newPlan) {
    const p = q.portfolio.get(pid);
    const k = mult(type);
    const cur = q.position.get(pid, symbol) || { qty: 0, avg_cost: 0, opened_at: ts, plan: null };
    const delta = side === 'buy' ? qty : -qty;
    const old = cur.qty;
    const newQty = rq(old + delta);
    let avg = cur.avg_cost;
    let realized = null;
    let opened = cur.opened_at;
    let plan = cur.plan;
    const oldPlan = parseJson(cur.plan);
    if (Math.abs(old) < EPS || Math.sign(old) === Math.sign(delta)) {
      avg = (Math.abs(old) * cur.avg_cost + qty * price) / (Math.abs(old) + qty);
      if (Math.abs(old) < EPS) {
        opened = ts;
        let rpu = newPlan ? newPlan.riskPerUnit : null;
        if (newPlan && newPlan.stop != null && type !== 'option') rpu = Math.abs(price - newPlan.stop);
        else if (newPlan && type === 'option' && side === 'buy' && !newPlan.comboOrder) rpu = price;
        plan = newPlan ? JSON.stringify({ ...newPlan, entry: price, riskPerUnit: rpu || null }) : null;
      }
      else if (!oldPlan && newPlan) plan = JSON.stringify(newPlan);
    } else {
      const closing = Math.min(Math.abs(old), qty);
      realized = closing * (price - cur.avg_cost) * Math.sign(old) * k;
      if (qty > Math.abs(old) + EPS) { avg = price; opened = ts; plan = newPlan ? JSON.stringify({ ...newPlan, entry: price }) : null; }
    }
    const cash = p.cash + (side === 'buy' ? -(qty * price * k) - comm : qty * price * k - comm);
    q.setCash.run(Math.round(cash * 1e6) / 1e6, pid);
    if (Math.abs(newQty) < EPS) q.delPos.run(pid, symbol);
    else q.upsertPos.run(pid, symbol, type, newQty, avg, opened, plan);
    return { realized, closedQty: realized == null ? 0 : Math.min(Math.abs(old), qty), plan: oldPlan, newPlan: parseJson(plan) };
  }

  fill(orderId, fills, avgPrice, s) {
    const trades = [];
    const tx = db.transaction(() => {
      const o = q.order.get(orderId);
      if (!o || o.status !== 'open') return null;
      const now = Date.now();
      const orderPlan = parseJson(o.plan);
      const combo = o.asset_type === 'combo';
      for (const f of fills) {
        const comm = commission(s, f.type, f.qty, f.price);
        const legPlan = orderPlan ? (combo ? { setup: orderPlan.setup, strategy: o.strategy, comboOrder: o.id } : orderPlan) : (combo ? { strategy: o.strategy, comboOrder: o.id } : null);
        const r = this.applyToBook(o.portfolio_id, f.symbol, f.type, f.side, f.qty, f.price, comm, now, legPlan);
        let rMult = null;
        if (r.realized != null && r.plan && r.plan.riskPerUnit > 0 && !combo) {
          const share = r.closedQty / f.qty;
          rMult = (r.realized - comm * share) / (r.closedQty * r.plan.riskPerUnit * mult(f.type));
        }
        const setup = (r.plan && r.plan.setup) || (orderPlan && orderPlan.setup) || null;
        const strategy = (r.plan && r.plan.strategy) || o.strategy || null;
        const info = q.insertTrade.run({
          portfolio_id: o.portfolio_id, order_id: o.id, symbol: f.symbol, asset_type: f.type, side: f.side,
          qty: f.qty, price: f.price, commission: comm, realized_pl: r.realized == null ? null : Math.round(r.realized * 100) / 100,
          ts: now, kind: 'fill', note: o.note, r_multiple: rMult == null ? null : Math.round(rMult * 100) / 100,
          setup, strategy, combo_order_id: combo ? o.id : null,
        });
        trades.push(db.prepare('SELECT * FROM trades WHERE id=?').get(info.lastInsertRowid));
      }
      db.prepare("UPDATE orders SET status='filled', filled_qty=qty, avg_fill_price=?, filled_at=?, updated_at=? WHERE id=?").run(avgPrice, now, now, o.id);
      if (o.oco_group) {
        db.prepare("UPDATE orders SET status='cancelled', reason='OCO: other leg filled', updated_at=? WHERE oco_group=? AND id<>? AND status='open'").run(now, o.oco_group, o.id);
      }
      if (!combo && (o.take_profit || o.stop_loss)) {
        const group = `bracket-${o.id}`;
        const exitSide = o.side === 'buy' ? 'sell' : 'buy';
        const ins = db.prepare(`INSERT INTO orders(portfolio_id,symbol,asset_type,side,qty,type,limit_price,stop_price,tif,status,created_at,updated_at,parent_id,oco_group,note)
          VALUES(?,?,?,?,?,?,?,?,'gtc','open',?,?,?,?,?)`);
        if (o.take_profit) ins.run(o.portfolio_id, o.symbol, o.asset_type, exitSide, o.qty, 'limit', o.take_profit, null, now, now, o.id, group, 'Bracket take-profit');
        if (o.stop_loss) ins.run(o.portfolio_id, o.symbol, o.asset_type, exitSide, o.qty, 'stop', null, o.stop_loss, now, now, o.id, group, 'Bracket stop-loss');
      }
      return o;
    });
    const o = tx();
    if (o) {
      const order = q.order.get(o.id);
      const realized = trades.reduce((a, t) => (t.realized_pl == null ? a : a + t.realized_pl - t.commission), 0);
      const anyClose = trades.some((t) => t.realized_pl != null);
      this.emit('fill', { portfolio_id: o.portfolio_id, order, trade: trades[0], trades, realized: anyClose ? realized : null });
      this.emit('orders', { portfolio_id: o.portfolio_id });
      const name = o.asset_type === 'combo' ? `${o.strategy || 'Combo'} on ${o.symbol}` : o.asset_type === 'option' ? opt.describe(o.symbol) : o.symbol;
      notify.send('Order filled', `${o.side === 'buy' ? 'Bought' : 'Sold'} ${o.qty} ${name} @ ${avgPrice}${anyClose ? ` · P/L ${realized >= 0 ? '+' : ''}${realized.toFixed(2)}` : ''}`, { tags: ['moneybag'], kind: 'fills' }).catch(() => {});
    }
  }

  async settleOptions() {
    const now = Date.now();
    for (const x of q.allPositions.all()) {
      if (x.asset_type !== 'option') continue;
      const o = opt.parseOcc(x.symbol);
      const exTs = hours.optionExpiryTs(o.expiry);
      if (exTs - now < 24 * 3600e3 && exTs > now && !this.expiryWarned.has(x.portfolio_id + x.symbol)) {
        this.expiryWarned.add(x.portfolio_id + x.symbol);
        notify.send('Option expires soon', `${opt.describe(x.symbol)} (${x.qty > 0 ? 'long' : 'short'} ${Math.abs(x.qty)}) expires ${new Date(exTs).toLocaleString('en-US', { timeZone: 'America/Chicago' })} CT`, { tags: ['hourglass'], kind: 'expiry' }).catch(() => {});
      }
      if (exTs > now) continue;
      const uq = await this.market.getQuote(o.underlying).catch(() => null);
      if (!uq) continue;
      const S = uq.price;
      const intrinsic = Math.max(0, o.right === 'C' ? S - o.strike : o.strike - S);
      const side = x.qty > 0 ? 'sell' : 'buy';
      const qty = Math.abs(x.qty);
      db.transaction(() => {
        const plan = parseJson(x.plan);
        const r = this.applyToBook(x.portfolio_id, x.symbol, 'option', side, qty, intrinsic, 0, now, null);
        q.insertTrade.run({
          portfolio_id: x.portfolio_id, order_id: null, symbol: x.symbol, asset_type: 'option', side, qty, price: intrinsic,
          commission: 0, realized_pl: Math.round(r.realized * 100) / 100, ts: now, kind: 'expiration',
          note: intrinsic > 0 ? `Expired in the money (${o.underlying} @ ${S.toFixed(2)}), cash-settled at $${intrinsic.toFixed(2)}` : `Expired worthless (${o.underlying} @ ${S.toFixed(2)})`,
          r_multiple: plan && plan.riskPerUnit && x.qty > 0 ? Math.round((r.realized / (qty * plan.riskPerUnit * 100)) * 100) / 100 : null,
          setup: plan ? plan.setup : null, strategy: plan ? plan.strategy : null, combo_order_id: plan ? plan.comboOrder || null : null,
        });
        db.prepare("UPDATE orders SET status='expired', reason='Option expired', updated_at=? WHERE symbol=? AND portfolio_id=? AND status='open'").run(now, x.symbol, x.portfolio_id);
      })();
      this.emit('fill', { portfolio_id: x.portfolio_id, expiration: true, symbol: x.symbol });
      this.emit('orders', { portfolio_id: x.portfolio_id });
    }
  }

  // ---------- alerts ----------
  checkAlerts() {
    const rows = db.prepare('SELECT * FROM alerts WHERE active=1').all();
    const now = Date.now();
    for (const a of rows) {
      const qt = this.market.cached(a.symbol);
      if (!qt) { this.market.getQuote(a.symbol, { block: false }).catch(() => {}); continue; }
      const p = qt.price;
      let hit = false;
      if (a.kind === 'above') hit = p >= a.value && (a.last_price == null || a.last_price < a.value);
      else if (a.kind === 'below') hit = p <= a.value && (a.last_price == null || a.last_price > a.value);
      else if (a.kind === 'pct_up') hit = a.ref_price && p >= a.ref_price * (1 + a.value / 100);
      else if (a.kind === 'pct_down') hit = a.ref_price && p <= a.ref_price * (1 - a.value / 100);
      if (hit && a.triggered_at && now - a.triggered_at < 15 * 60000) hit = false;
      db.prepare('UPDATE alerts SET last_price=? WHERE id=?').run(p, a.id);
      if (!hit) continue;
      const label = { above: `rose above ${a.value}`, below: `fell below ${a.value}`, pct_up: `is up ${a.value}%`, pct_down: `is down ${a.value}%` }[a.kind];
      db.prepare('UPDATE alerts SET triggered_at=?, active=?, ref_price=CASE WHEN ? THEN ? ELSE ref_price END WHERE id=?')
        .run(now, a.repeat ? 1 : 0, a.repeat && a.kind.startsWith('pct') ? 1 : 0, p, a.id);
      const msg = `${a.symbol} ${label} — now ${p}${a.note ? `\n${a.note}` : ''}`;
      this.emit('alert', { alert: { ...a, triggered_at: now }, price: p, message: msg });
      notify.send(`Price alert: ${a.symbol}`, msg, { tags: ['chart_with_upwards_trend'], priority: 4, kind: 'alerts' }).catch(() => {});
    }
  }

  updatePinned() {
    const pins = new Set(['SPY']);
    const held = new Set();
    for (const x of q.allPositions.all()) {
      if (x.asset_type === 'option') { pins.add(opt.parseOcc(x.symbol).underlying); held.add(x.symbol); } else pins.add(x.symbol);
    }
    for (const o of q.openOrders.all()) {
      if (o.asset_type === 'combo') { pins.add(o.symbol); for (const l of parseJson(o.legs) || []) if (l.type === 'option') held.add(l.symbol); } else if (o.asset_type === 'option') { pins.add(opt.parseOcc(o.symbol).underlying); held.add(o.symbol); } else pins.add(o.symbol);
    }
    for (const w of db.prepare('SELECT symbol FROM watchlist').all()) pins.add(w.symbol);
    for (const a of db.prepare('SELECT DISTINCT symbol FROM alerts WHERE active=1').all()) pins.add(a.symbol);
    this.market.pinned = pins;
    this.market.heldOptions = held;
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = Date.now();
      const exp = db.prepare("UPDATE orders SET status='expired', reason='Time in force ended', updated_at=? WHERE status='open' AND expires_at IS NOT NULL AND expires_at<?").run(now, now);
      if (exp.changes) this.emit('orders', { portfolio_id: null });
      this.updatePinned();
      await this.settleOptions();
      for (const o of q.openOrders.all()) await this.processOrder(o);
      this.checkAlerts();
    } finally {
      this.busy = false;
    }
  }

  async snapshot(pid) {
    const st = await this.state(pid);
    const spy = this.market.cached('SPY') || (await this.market.getQuote('SPY').catch(() => null));
    q.snapshot.run(pid, Date.now(), st.equity, st.cash, spy ? spy.price : null);
  }
  async snapshotAll() { for (const p of q.portfolios.all()) await this.snapshot(p.id).catch(() => {}); }

  analytics(pid) {
    const trades = db.prepare('SELECT * FROM trades WHERE portfolio_id=? ORDER BY ts').all(pid);
    // Combo legs closing together count as one trade.
    const closes = [];
    const comboGroups = new Map();
    for (const t of trades) {
      if (t.realized_pl == null) continue;
      const net = t.realized_pl - t.commission;
      if (t.combo_order_id && t.kind === 'fill') {
        const key = `${t.order_id}`;
        if (!comboGroups.has(key)) { const g = { ...t, net: 0, symbol: t.strategy ? `${t.strategy}` : t.symbol, underlying: opt.parseOcc(t.symbol) ? opt.parseOcc(t.symbol).underlying : t.symbol }; comboGroups.set(key, g); closes.push(g); }
        comboGroups.get(key).net += net;
      } else closes.push({ ...t, net, underlying: opt.parseOcc(t.symbol) ? opt.parseOcc(t.symbol).underlying : t.symbol });
    }
    const wins = closes.filter((t) => t.net > 0);
    const losses = closes.filter((t) => t.net <= 0);
    const sum = (a) => a.reduce((x, t) => x + t.net, 0);
    const grossWin = sum(wins), grossLoss = -sum(losses);
    const group = (keyFn) => {
      const m = {};
      for (const t of closes) {
        const k = keyFn(t) || '(none)';
        m[k] = m[k] || { key: k, net: 0, trades: 0, wins: 0, rSum: 0, rCount: 0 };
        m[k].net += t.net; m[k].trades++; if (t.net > 0) m[k].wins++;
        if (t.r_multiple != null) { m[k].rSum += t.r_multiple; m[k].rCount++; }
      }
      return Object.values(m).map((x) => ({ ...x, symbol: x.key, winRate: (x.wins / x.trades) * 100, avgR: x.rCount ? x.rSum / x.rCount : null })).sort((a, b) => b.net - a.net);
    };
    const byType = {};
    for (const t of closes) byType[t.asset_type] = (byType[t.asset_type] || 0) + t.net;
    let streak = 0, best = 0, worst = 0;
    for (const t of closes) {
      streak = t.net > 0 ? (streak > 0 ? streak + 1 : 1) : (streak < 0 ? streak - 1 : -1);
      best = Math.max(best, streak); worst = Math.min(worst, streak);
    }
    const rs = closes.filter((t) => t.r_multiple != null).map((t) => t.r_multiple);
    const rHist = {};
    for (const r of rs) { const b = Math.max(-3, Math.min(5, Math.floor(r))); rHist[b] = (rHist[b] || 0) + 1; }
    const snaps = db.prepare('SELECT ts,equity,benchmark FROM snapshots WHERE portfolio_id=? ORDER BY ts').all(pid);
    let peak = -Infinity, maxDD = 0, maxDDAbs = 0;
    const drawdown = snaps.map((s) => {
      peak = Math.max(peak, s.equity);
      const dd = peak ? ((s.equity - peak) / peak) * 100 : 0;
      if (dd < maxDD) { maxDD = dd; maxDDAbs = s.equity - peak; }
      return { ts: s.ts, dd };
    });
    const firstB = snaps.find((s) => s.benchmark), lastB = [...snaps].reverse().find((s) => s.benchmark);
    const benchReturn = firstB && lastB ? ((lastB.benchmark - firstB.benchmark) / firstB.benchmark) * 100 : null;
    const totalComm = trades.reduce((x, t) => x + (t.commission || 0), 0);
    const p = q.portfolio.get(pid);
    const opens = trades.filter((t) => t.kind === 'fill' && t.realized_pl == null);
    const planned = db.prepare("SELECT COUNT(*) n FROM orders WHERE portfolio_id=? AND status='filled' AND plan IS NOT NULL AND parent_id IS NULL").get(pid).n;
    const filledEntries = db.prepare("SELECT COUNT(*) n FROM orders WHERE portfolio_id=? AND status='filled' AND parent_id IS NULL").get(pid).n;
    return {
      closedTrades: closes.length, totalFills: trades.length, openings: opens.length,
      wins: wins.length, losses: losses.length, winRate: closes.length ? (wins.length / closes.length) * 100 : null,
      avgWin: wins.length ? grossWin / wins.length : null, avgLoss: losses.length ? -grossLoss / losses.length : null,
      largestWin: wins.length ? Math.max(...wins.map((t) => t.net)) : null,
      largestLoss: losses.length ? Math.min(...losses.map((t) => t.net)) : null,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : null, allWins: wins.length > 0 && losses.length === 0,
      expectancy: closes.length ? sum(closes) / closes.length : null,
      realizedNet: sum(closes), totalCommission: totalComm,
      bestStreak: best, worstStreak: -worst,
      bySymbol: group((t) => (t.asset_type === 'option' || t.combo_order_id ? `${t.underlying} (opt)` : t.symbol)),
      bySetup: group((t) => t.setup), byStrategy: group((t) => t.strategy || (t.asset_type === 'option' ? 'Single option' : t.asset_type === 'crypto' ? 'Crypto' : 'Stock')),
      byType, rCount: rs.length, avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null, rHist,
      planRate: filledEntries ? (planned / filledEntries) * 100 : null,
      maxDrawdownPct: maxDD, maxDrawdown: maxDDAbs, drawdown,
      benchmarkReturnPct: benchReturn, startingCash: p.starting_cash,
    };
  }
}

module.exports = { Engine, UserError, DEFAULT_SETTINGS, settingsOf, assetType, requirement, commission };
