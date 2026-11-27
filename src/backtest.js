'use strict';
// Rule-based backtester. Signals are evaluated on each bar's close and executed at the next bar's open.
const I = require('../public/indicators');

const OPS = ['>', '<', '>=', '<=', 'crosses_above', 'crosses_below'];

function operandKey(o) { return JSON.stringify(o); }

function buildSeries(bars, operand, cache) {
  const key = operandKey(operand);
  if (cache.has(key)) return cache.get(key);
  let out;
  if (operand.kind === 'num') out = bars.map(() => Number(operand.value));
  else if (operand.kind === 'price') out = bars.map((b) => b[operand.field || 'close']);
  else if (operand.kind === 'ind') {
    const def = I.REGISTRY[operand.id];
    if (!def) throw new Error(`Unknown indicator ${operand.id}`);
    const params = { ...def.params, ...(operand.params || {}) };
    for (const k of Object.keys(params)) params[k] = Number(params[k]);
    const res = def.calc(bars, params);
    const outKey = operand.out || def.outputs[0];
    out = res[outKey];
    if (!out) throw new Error(`${def.short} has no output "${outKey}"`);
  } else throw new Error('Bad operand');
  cache.set(key, out);
  return out;
}

function evalCond(c, i, bars, cache) {
  const a = buildSeries(bars, c.a, cache), b = buildSeries(bars, c.b, cache);
  const x = a[i], y = b[i];
  if (x == null || y == null) return false;
  switch (c.op) {
    case '>': return x > y;
    case '<': return x < y;
    case '>=': return x >= y;
    case '<=': return x <= y;
    case 'crosses_above': return i > 0 && a[i - 1] != null && b[i - 1] != null && a[i - 1] <= b[i - 1] && x > y;
    case 'crosses_below': return i > 0 && a[i - 1] != null && b[i - 1] != null && a[i - 1] >= b[i - 1] && x < y;
    default: return false;
  }
}
function evalGroup(g, i, bars, cache) {
  const conds = (g && g.conds) || [];
  if (!conds.length) return false;
  return g.logic === 'any' ? conds.some((c) => evalCond(c, i, bars, cache)) : conds.every((c) => evalCond(c, i, bars, cache));
}

function validate(cfg) {
  const check = (g, name, required) => {
    if (!g || !Array.isArray(g.conds)) { if (required) throw new Error(`${name} needs at least one condition`); return; }
    if (required && !g.conds.length) throw new Error(`${name} needs at least one condition`);
    for (const c of g.conds) if (!OPS.includes(c.op) || !c.a || !c.b) throw new Error(`A ${name.toLowerCase()} condition is incomplete`);
  };
  check(cfg.entry, 'Entry', true);
  check(cfg.exit, 'Exit', false);
  const hasExit = (cfg.exit && cfg.exit.conds && cfg.exit.conds.length) || cfg.stopPct || cfg.targetPct || cfg.trailPct || cfg.maxBars || cfg.atrStop;
  if (!hasExit) throw new Error('Add an exit: a condition, stop-loss, take-profit, trailing stop or max holding period');
}

function run(bars, cfg) {
  validate(cfg);
  const warm = Math.max(0, Number(cfg.warmup) || 0);
  if (bars.length - warm < 30) throw new Error('Not enough price history for that range — widen the dates or use a different timeframe');
  const capital = Number(cfg.capital) || 10000;
  const sizePct = Math.min(100, Math.max(1, Number(cfg.sizePct) || 100)) / 100;
  const dir = cfg.direction === 'short' ? -1 : 1;
  const comm = Number(cfg.commission) || 0;
  const slip = (Number(cfg.slippageBps) || 0) / 1e4;
  const stopPct = Number(cfg.stopPct) || 0, targetPct = Number(cfg.targetPct) || 0, trailPct = Number(cfg.trailPct) || 0;
  const maxBars = Number(cfg.maxBars) || 0;
  const atrStop = Number(cfg.atrStop) || 0;
  const cache = new Map();
  const atr = atrStop ? I.atr(bars, 14).value : null;

  let cash = capital, pos = null;
  const trades = [], equity = [], bh = [];
  const first = bars[warm].open;
  let peak = capital, maxDD = 0, barsInMarket = 0;
  let pendingEntry = false, pendingExit = null;

  const close = (i, price, reason) => {
    const px = price * (1 - dir * slip);
    const pnl = (px - pos.entry) * pos.qty * dir - comm;
    cash += pos.qty * pos.entry + pnl; // release capital + pnl
    trades.push({
      entryTime: pos.time, entryPrice: pos.entry, exitTime: bars[i].time, exitPrice: px, qty: pos.qty,
      pnl, pnlPct: (pnl / (pos.qty * pos.entry)) * 100, bars: i - pos.index, reason,
      r: pos.risk ? pnl / (pos.risk * pos.qty) : null,
    });
    pos = null;
  };

  for (let i = warm; i < bars.length; i++) {
    const b = bars[i];
    // 1) Execute signals from the previous bar at this bar's open.
    if (pendingExit && pos) { close(i, b.open, pendingExit); pendingExit = null; }
    if (pendingEntry && !pos) {
      const px = b.open * (1 + dir * slip);
      const qty = Math.floor(((cash * sizePct) - comm) / px * 1e6) / 1e6;
      const wholeQty = cfg.fractional ? qty : Math.floor(qty);
      if (wholeQty > 0) {
        cash -= wholeQty * px + comm;
        const risk = stopPct ? px * stopPct / 100 : atrStop && atr[i - 1] ? atr[i - 1] * atrStop : null;
        pos = { entry: px, qty: wholeQty, time: b.time, index: i, high: b.open, low: b.open, risk,
          stop: stopPct ? px * (1 - dir * stopPct / 100) : atrStop && atr[i - 1] ? px - dir * atr[i - 1] * atrStop : null,
          target: targetPct ? px * (1 + dir * targetPct / 100) : null };
      }
    }
    pendingEntry = false;
    // 2) Intrabar stop / target / trailing (stop assumed first if both touched).
    if (pos) {
      pos.high = Math.max(pos.high, b.high); pos.low = Math.min(pos.low, b.low);
      let trail = null;
      if (trailPct) trail = dir > 0 ? pos.high * (1 - trailPct / 100) : pos.low * (1 + trailPct / 100);
      const stops = [pos.stop, trail].filter((x) => x != null);
      const stopLevel = stops.length ? (dir > 0 ? Math.max(...stops) : Math.min(...stops)) : null;
      if (stopLevel != null && (dir > 0 ? b.low <= stopLevel : b.high >= stopLevel)) {
        const fillPx = dir > 0 ? Math.min(b.open, stopLevel) : Math.max(b.open, stopLevel);
        close(i, fillPx, stopLevel === trail ? 'Trailing stop' : 'Stop-loss');
      } else if (pos.target != null && (dir > 0 ? b.high >= pos.target : b.low <= pos.target)) {
        close(i, dir > 0 ? Math.max(b.open, pos.target) : Math.min(b.open, pos.target), 'Take-profit');
      }
    }
    // 3) Signals on the close.
    if (pos) {
      barsInMarket++;
      if (maxBars && i - pos.index + 1 >= maxBars) pendingExit = 'Max holding period';
      else if (cfg.exit && cfg.exit.conds && cfg.exit.conds.length && evalGroup(cfg.exit, i, bars, cache)) pendingExit = 'Exit signal';
    } else if (i < bars.length - 1 && evalGroup(cfg.entry, i, bars, cache)) pendingEntry = true;
    // 4) Mark to market.
    const eq = cash + (pos ? pos.qty * pos.entry + (b.close - pos.entry) * pos.qty * dir : 0);
    equity.push({ time: b.time, value: eq });
    bh.push({ time: b.time, value: capital * (b.close / first) });
    peak = Math.max(peak, eq);
    maxDD = Math.min(maxDD, (eq - peak) / peak);
  }
  if (pos) close(bars.length - 1, bars[bars.length - 1].close, 'End of test');
  const finalEq = cash;
  equity[equity.length - 1].value = finalEq;

  // Stats
  const rets = [];
  for (let i = 1; i < equity.length; i++) rets.push(equity[i].value / equity[i - 1].value - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length || 1));
  const spanYears = (bars[bars.length - 1].time - bars[warm].time) / (365.25 * 86400);
  const perYear = spanYears > 0 ? (bars.length - warm) / spanYears : 252;
  const wins = trades.filter((t) => t.pnl > 0), losses = trades.filter((t) => t.pnl <= 0);
  const gw = wins.reduce((a, t) => a + t.pnl, 0), gl = -losses.reduce((a, t) => a + t.pnl, 0);
  let bhPeak = 0, bhDD = 0;
  for (const p of bh) { bhPeak = Math.max(bhPeak, p.value); bhDD = Math.min(bhDD, (p.value - bhPeak) / bhPeak); }
  const totalReturn = (finalEq / capital - 1) * 100;
  return {
    stats: {
      startEquity: capital, endEquity: finalEq, totalReturn,
      cagr: spanYears > 0.1 ? ((finalEq / capital) ** (1 / spanYears) - 1) * 100 : null,
      buyHoldReturn: (bars[bars.length - 1].close / first - 1) * 100 * dir,
      maxDrawdown: maxDD * 100, buyHoldMaxDrawdown: bhDD * 100,
      sharpe: sd > 0 ? (mean / sd) * Math.sqrt(perYear) : null,
      trades: trades.length, winRate: trades.length ? (wins.length / trades.length) * 100 : null,
      profitFactor: gl > 0 ? gw / gl : null, avgWin: wins.length ? gw / wins.length : null, avgLoss: losses.length ? -gl / losses.length : null,
      avgTradePct: trades.length ? trades.reduce((a, t) => a + t.pnlPct, 0) / trades.length : null,
      bestTrade: trades.length ? Math.max(...trades.map((t) => t.pnlPct)) : null,
      worstTrade: trades.length ? Math.min(...trades.map((t) => t.pnlPct)) : null,
      avgBars: trades.length ? trades.reduce((a, t) => a + t.bars, 0) / trades.length : null,
      exposure: (barsInMarket / (bars.length - warm)) * 100, bars: bars.length - warm,
      from: bars[warm].time, to: bars[bars.length - 1].time,
    },
    equity, buyHold: bh, trades,
  };
}

module.exports = { run, OPS };
