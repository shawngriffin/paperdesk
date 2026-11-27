'use strict';
// Practice challenges. Each one runs in its own fresh portfolio (or against replay sessions).
const db = require('./db');
const opt = require('./options');

const DAY = 86400e3;
const CHALLENGES = [
  {
    id: 'first-steps', title: 'First Steps', level: 'Beginner', days: 7, cash: 25000,
    blurb: 'Get comfortable with the order ticket. Place 5 filled trades using at least 3 different order types, and attach a trade plan to at least 2 of them.',
    lesson: 'order-types',
    evaluate: (c) => [
      { label: 'Filled orders', value: c.filled.length, target: 5 },
      { label: 'Different order types used', value: new Set(c.filled.map((o) => o.type)).size, target: 3 },
      { label: 'Entries with a trade plan', value: c.filled.filter((o) => o.plan).length, target: 2 },
    ],
  },
  {
    id: 'risk-manager', title: 'Risk Manager', level: 'Beginner', days: 14, cash: 25000,
    settings: { require_plan: true, max_risk_pct: 1 },
    blurb: 'Close 8 trades. Every position needs a stop-loss, and no trade may risk more than 1% of the account (the portfolio enforces it). No single loss may exceed 1.5R.',
    lesson: 'position-sizing',
    evaluate: (c) => {
      const worstR = c.closes.filter((t) => t.r_multiple != null).reduce((m, t) => Math.min(m, t.r_multiple), 0);
      return [
        { label: 'Closed trades', value: c.closes.length, target: 8 },
        { label: 'Worst loss (R)', value: +worstR.toFixed(2), target: -1.5, cmp: '>=', fail: worstR < -1.5 },
      ];
    },
  },
  {
    id: 'steady-climber', title: 'Steady Climber', level: 'Intermediate', days: 14, cash: 25000,
    blurb: 'Grow the account 3% in two weeks while keeping the maximum drawdown under 2%. Consistency beats home runs.',
    lesson: 'risk-management',
    evaluate: (c) => [
      { label: 'Return', value: +c.returnPct.toFixed(2), target: 3, unit: '%' },
      { label: 'Max drawdown', value: +c.maxDD.toFixed(2), target: -2, cmp: '>=', unit: '%', fail: c.maxDD < -2 },
    ],
  },
  {
    id: 'premium-collector', title: 'Premium Collector', level: 'Intermediate', days: 30, cash: 50000,
    blurb: 'Collect $1,000 of net option premium by selling covered calls, cash-secured puts or credit spreads. No single option trade may lose more than $500.',
    lesson: 'cash-secured-put',
    evaluate: (c) => {
      const optTrades = c.trades.filter((t) => t.asset_type === 'option');
      const premium = optTrades.reduce((a, t) => a + (t.side === 'sell' ? 1 : -1) * t.qty * t.price * 100 - t.commission, 0);
      const worst = c.closes.filter((t) => t.asset_type === 'option').reduce((m, t) => Math.min(m, t.realized_pl - t.commission), 0);
      return [
        { label: 'Net premium collected', value: Math.round(premium), target: 1000, unit: '$' },
        { label: 'Worst option loss', value: Math.round(worst), target: -500, cmp: '>=', unit: '$', fail: worst < -500 },
      ];
    },
  },
  {
    id: 'trend-rider', title: 'Trend Rider', level: 'Intermediate', days: 45, cash: 25000,
    blurb: 'Let a winner run: close a trade for at least +2R that you held for 5+ days. Requires a trade plan with a stop so R can be measured.',
    lesson: 'trend-following',
    evaluate: (c) => {
      const ok = c.closes.filter((t) => t.r_multiple >= 2 && t.heldDays >= 5);
      const best = c.closes.reduce((m, t) => Math.max(m, t.r_multiple || 0), 0);
      return [
        { label: 'Qualifying trades (≥2R, ≥5 days)', value: ok.length, target: 1 },
        { label: 'Best R so far', value: +best.toFixed(2), target: 2 },
      ];
    },
  },
  {
    id: 'defined-risk', title: 'Defined Risk Only', level: 'Advanced', days: 30, cash: 25000,
    blurb: 'Open 5 multi-leg option strategies (spreads, condors, butterflies) from the Strategy Builder and finish with positive total P/L.',
    lesson: 'vertical-spreads',
    evaluate: (c) => {
      const combos = c.filled.filter((o) => o.asset_type === 'combo');
      return [
        { label: 'Multi-leg strategies opened', value: combos.length, target: 5 },
        { label: 'Total P/L', value: Math.round(c.equity - c.startCash), target: 0.01, unit: '$' },
      ];
    },
  },
  {
    id: 'small-account', title: 'Small Account', level: 'Advanced', days: 30, cash: 5000,
    blurb: 'Turn $5,000 into $5,500 (+10%) in 30 days without letting the drawdown exceed 5%.',
    lesson: 'risk-management',
    evaluate: (c) => [
      { label: 'Account value', value: Math.round(c.equity), target: 5500, unit: '$' },
      { label: 'Max drawdown', value: +c.maxDD.toFixed(2), target: -5, cmp: '>=', unit: '%', fail: c.maxDD < -5 },
    ],
  },
  {
    id: 'replay-streak', title: 'Replay Streak', level: 'Intermediate', days: 30, replay: true,
    blurb: 'Finish 5 replay sessions in a row with a profit. Blind sessions count double toward your streak.',
    lesson: 'replay-practice',
    evaluate: (c) => [{ label: 'Current profitable streak', value: c.replayStreak, target: 5 }],
  },
];

function context(p, ch, state) {
  const since = ch.startedAt;
  const trades = db.prepare('SELECT * FROM trades WHERE portfolio_id=? AND ts>=? ORDER BY ts').all(p.id, since);
  const filled = db.prepare("SELECT * FROM orders WHERE portfolio_id=? AND status='filled' AND parent_id IS NULL AND created_at>=?").all(p.id, since);
  const closes = trades.filter((t) => t.realized_pl != null).map((t) => {
    const pos = db.prepare("SELECT MIN(ts) t FROM trades WHERE portfolio_id=? AND symbol=? AND ts<=? AND realized_pl IS NULL").get(p.id, t.symbol, t.ts);
    return { ...t, heldDays: pos && pos.t ? (t.ts - pos.t) / DAY : 0 };
  });
  const snaps = db.prepare('SELECT equity FROM snapshots WHERE portfolio_id=? AND ts>=? ORDER BY ts').all(p.id, since);
  let peak = ch.startCash, maxDD = 0;
  for (const s of [...snaps, { equity: state.equity }]) { peak = Math.max(peak, s.equity); maxDD = Math.min(maxDD, ((s.equity - peak) / peak) * 100); }
  return { trades, filled, closes, equity: state.equity, startCash: ch.startCash, returnPct: ((state.equity - ch.startCash) / ch.startCash) * 100, maxDD };
}

function replayContext(since) {
  const rows = db.prepare('SELECT pnl, blind FROM replay_sessions WHERE created_at>=? ORDER BY created_at DESC').all(since);
  let streak = 0;
  for (const r of rows) { if (r.pnl > 0) streak += r.blind ? 2 : 1; else break; }
  return { replayStreak: Math.min(streak, 99) };
}

function score(def, rows) {
  const met = (r) => (r.cmp === '>=' ? r.value >= r.target : r.value >= r.target);
  return rows.map((r) => ({ ...r, ok: !r.fail && met(r) }));
}

module.exports = { CHALLENGES, context, replayContext, score, opt };
