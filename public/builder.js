/* Options strategy builder: templates → editable legs → payoff diagram, stats, Greeks → combo order. */
(function () {
  'use strict';
  const { $, $$, esc, money, px, pct, api, toast, LS } = window.PD;

  // ---------- math ----------
  function ncdf(x) {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const d = 0.3989422804 * Math.exp(-x * x / 2);
    const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return x > 0 ? 1 - p : p;
  }
  function bs(S, K, T, r, sig, right) {
    if (T <= 0 || sig <= 0) return Math.max(0, right === 'C' ? S - K : K - S);
    const sq = Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r + sig * sig / 2) * T) / (sig * sq), d2 = d1 - sig * sq;
    return right === 'C' ? S * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d2) : K * Math.exp(-r * T) * ncdf(-d2) - S * ncdf(-d1);
  }
  const expTs = (e) => Date.parse(e + 'T21:00:00Z'); // ≈ 4 PM ET
  const yrs = (e, at) => Math.max(0, (expTs(e) - at) / (365 * 86400e3));
  const OCC = /^([A-Z.]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;
  const occ = (root, e, right, k) => `${root}${e.slice(2, 4)}${e.slice(5, 7)}${e.slice(8, 10)}${right}${String(Math.round(k * 1000)).padStart(8, '0')}`;

  // ---------- templates ----------
  const T = [
    { id: 'long_call', name: 'Long call', outlook: 'Bullish', lesson: 'long-call' },
    { id: 'bull_call', name: 'Bull call spread', outlook: 'Bullish', lesson: 'vertical-spreads' },
    { id: 'bull_put', name: 'Bull put spread', outlook: 'Bullish', lesson: 'vertical-spreads', income: true },
    { id: 'csp', name: 'Cash-secured put', outlook: 'Bullish', lesson: 'cash-secured-put', income: true },
    { id: 'covered_call', name: 'Covered call', outlook: 'Neutral–bullish', lesson: 'covered-call', income: true },
    { id: 'long_put', name: 'Long put', outlook: 'Bearish', lesson: 'long-put' },
    { id: 'bear_put', name: 'Bear put spread', outlook: 'Bearish', lesson: 'vertical-spreads' },
    { id: 'bear_call', name: 'Bear call spread', outlook: 'Bearish', lesson: 'vertical-spreads', income: true },
    { id: 'iron_condor', name: 'Iron condor', outlook: 'Neutral', lesson: 'iron-condor', income: true },
    { id: 'iron_butterfly', name: 'Iron butterfly', outlook: 'Neutral', lesson: 'iron-butterfly', income: true },
    { id: 'butterfly', name: 'Long call butterfly', outlook: 'Neutral', lesson: 'long-butterfly' },
    { id: 'calendar', name: 'Calendar spread', outlook: 'Neutral', lesson: 'calendar-spread' },
    { id: 'long_straddle', name: 'Long straddle', outlook: 'Big move', lesson: 'straddle-strangle' },
    { id: 'long_strangle', name: 'Long strangle', outlook: 'Big move', lesson: 'straddle-strangle' },
    { id: 'collar', name: 'Collar', outlook: 'Hedge', lesson: 'collar' },
    { id: 'protective_put', name: 'Protective put', outlook: 'Hedge', lesson: 'collar' },
  ];

  function pickExp(exps, minDays, maxDays) {
    const now = Date.now();
    const days = exps.map((e) => [e, (expTs(e) - now) / 86400e3]);
    return (days.find(([, d]) => d >= minDays && d <= maxDays) || days.find(([, d]) => d >= minDays) || days[days.length - 1])[0];
  }

  function buildTemplate(id, ctx) {
    const { rows, S } = ctx;
    const strikes = rows.map((r) => r.strike);
    const atmI = strikes.reduce((b, k, i) => (Math.abs(k - S) < Math.abs(strikes[b] - S) ? i : b), 0);
    const at = (i) => strikes[Math.max(0, Math.min(strikes.length - 1, i))];
    const byDelta = (right, target) => {
      let best = rows[atmI];
      for (const r of rows) {
        const o = right === 'C' ? r.call : r.put;
        if (!o || o.delta == null) continue;
        const bo = right === 'C' ? best.call : best.put;
        if (Math.abs(Math.abs(o.delta) - target) < Math.abs(Math.abs(bo.delta) - target)) best = r;
      }
      return strikes.indexOf(best.strike);
    };
    // Strike index roughly `pct` of the price away from strike index i (at least one strike).
    const away = (i, dir, pct) => {
      const goal = strikes[i] + dir * S * pct;
      let best = Math.max(0, Math.min(strikes.length - 1, i + dir));
      for (let j = i + dir; j >= 0 && j < strikes.length; j += dir) if (Math.abs(strikes[j] - goal) < Math.abs(strikes[best] - goal)) best = j;
      return best;
    };
    const L = (side, right, k, exp, ratio = 1) => ({ side, right, strike: k, exp: exp || ctx.exp, ratio });
    const stock = (side) => ({ side, right: 'S', ratio: 100 });
    switch (id) {
      case 'long_call': return [L('buy', 'C', at(atmI))];
      case 'long_put': return [L('buy', 'P', at(atmI))];
      case 'bull_call': { const i = atmI; return [L('buy', 'C', at(i)), L('sell', 'C', at(Math.max(i + 1, byDelta('C', 0.3))))]; }
      case 'bear_put': { const i = atmI; return [L('buy', 'P', at(i)), L('sell', 'P', at(Math.min(i - 1, byDelta('P', 0.3))))]; }
      case 'bull_put': { const i = byDelta('P', 0.3); return [L('sell', 'P', at(i)), L('buy', 'P', at(away(i, -1, 0.015)))]; }
      case 'bear_call': { const i = byDelta('C', 0.3); return [L('sell', 'C', at(i)), L('buy', 'C', at(away(i, 1, 0.015)))]; }
      case 'csp': return [L('sell', 'P', at(byDelta('P', 0.3)))];
      case 'covered_call': return [stock('buy'), L('sell', 'C', at(byDelta('C', 0.3)))];
      case 'iron_condor': { const p = byDelta('P', 0.2), c = byDelta('C', 0.2); return [L('buy', 'P', at(away(p, -1, 0.015))), L('sell', 'P', at(p)), L('sell', 'C', at(c)), L('buy', 'C', at(away(c, 1, 0.015)))]; }
      case 'iron_butterfly': return [L('buy', 'P', at(away(atmI, -1, 0.03))), L('sell', 'P', at(atmI)), L('sell', 'C', at(atmI)), L('buy', 'C', at(away(atmI, 1, 0.03)))];
      case 'butterfly': { const w = Math.min(atmI - away(atmI, -1, 0.025), away(atmI, 1, 0.025) - atmI); return [L('buy', 'C', at(atmI - w)), L('sell', 'C', at(atmI), null, 2), L('buy', 'C', at(atmI + w))]; }
      case 'long_straddle': return [L('buy', 'C', at(atmI)), L('buy', 'P', at(atmI))];
      case 'long_strangle': return [L('buy', 'C', at(byDelta('C', 0.3))), L('buy', 'P', at(byDelta('P', 0.3)))];
      case 'calendar': { const back = pickExp(ctx.exps, (expTs(ctx.exp) - Date.now()) / 86400e3 + 21, 120); return [L('sell', 'C', at(atmI)), L('buy', 'C', at(atmI), back)]; }
      case 'collar': return [stock('buy'), L('buy', 'P', at(byDelta('P', 0.3))), L('sell', 'C', at(byDelta('C', 0.3)))];
      case 'protective_put': return [stock('buy'), L('buy', 'P', at(byDelta('P', 0.4)))];
      default: return [];
    }
  }

  // ---------- view ----------
  function viewBuilder(el, arg) {
    const S = window.PD.S;
    let symbol = (arg || LS.get('bldSymbol', S.optSymbol || 'SPY')).toUpperCase();
    LS.set('bldSymbol', symbol);
    const chains = new Map(); // exp -> chain response
    let exps = [], exp = null, legs = [], under = null, template = null, qty = 1, risk = null;
    let daysFwd = 0, ivShift = 0, preview = null;

    el.innerHTML = `<div class="bld-grid">
      <section class="stack">
        <div class="panel">
          <div class="panel-h" style="margin-bottom:12px">
            <form class="row" id="bSymForm"><input id="bSym" value="${esc(symbol)}" style="width:110px;text-transform:uppercase" spellcheck="false"><button class="btn sm">Load</button></form>
            <div class="quote-h" id="bQh"></div>
            <label class="f" style="min-width:170px">Expiration<select id="bExp"></select></label>
          </div>
          <div class="tmpl" id="bTmpl"></div>
        </div>
        <div class="panel">
          <div class="panel-h"><h2>Legs</h2><div class="row"><button class="btn sm" id="bLoadPos" title="Analyze the options you already hold on this symbol">Load my positions</button><button class="btn sm" id="bAdd">+ Add leg</button></div></div>
          <div id="bLegs"></div>
        </div>
        <div class="panel">
          <div class="panel-h"><h2>Profit / loss</h2>
            <div class="row" style="gap:14px">
              <label class="chk" style="font-size:12px">Days forward <input type="range" id="bDays" min="0" max="60" value="0" style="width:120px"><span class="mono" id="bDaysV">today</span></label>
              <label class="chk" style="font-size:12px">IV shift <input type="range" id="bIv" min="-50" max="50" value="0" style="width:100px"><span class="mono" id="bIvV">+0%</span></label>
            </div></div>
          <div class="payoff" id="bPayoff"></div>
          <div class="faint" style="font-size:11px">Solid line: P/L at the first expiration. Dashed: estimated P/L on the selected day (Black–Scholes with each leg's IV). Hover to inspect.</div>
        </div>
      </section>
      <section class="panel ticket-col"><div class="ticket" id="bTicket"></div></section>
    </div>`;

    $('#bSymForm', el).addEventListener('submit', (e) => { e.preventDefault(); location.hash = `#/builder/${encodeURIComponent($('#bSym', el).value.trim().toUpperCase())}`; });
    $('#bExp', el).addEventListener('change', async (e) => { exp = e.target.value; await loadChain(exp); if (template) apply(template); else render(); });
    $('#bTmpl', el).addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) apply(b.dataset.t); });
    $('#bAdd', el).addEventListener('click', () => { legs.push({ side: 'buy', right: 'C', strike: nearest(), exp, ratio: 1 }); template = null; refreshLegs(); });
    $('#bLoadPos', el).addEventListener('click', loadPositions);
    $('#bDays', el).addEventListener('input', (e) => { daysFwd = Number(e.target.value); $('#bDaysV', el).textContent = daysFwd ? `+${daysFwd}d` : 'today'; drawPayoff(); });
    $('#bIv', el).addEventListener('input', (e) => { ivShift = Number(e.target.value); $('#bIvV', el).textContent = `${ivShift >= 0 ? '+' : ''}${ivShift}%`; drawPayoff(); });

    const nearest = () => { const rows = (chains.get(exp) || {}).chain || []; return rows.length ? rows.reduce((b, r) => (Math.abs(r.strike - under.price) < Math.abs(b.strike - under.price) ? r : b)).strike : 0; };

    async function loadChain(e) {
      if (chains.has(e)) return chains.get(e);
      const d = await api(`/options/${encodeURIComponent(symbol)}/chain?pid=${S.pid}&exp=${e}`);
      chains.set(d.expiry, d);
      under = d.underlying;
      return d;
    }
    async function init() {
      try {
        const d = await loadChain('');
        exps = d.expirations;
        exp = pickExp(exps, 25, 50);
        if (exp !== d.expiry) await loadChain(exp);
        $('#bExp', el).innerHTML = exps.map((e) => `<option value="${e}" ${e === exp ? 'selected' : ''}>${new Date(e + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: '2-digit' })} · ${Math.max(0, Math.round((expTs(e) - Date.now()) / 86400e3))}d</option>`).join('');
        $('#bTmpl', el).innerHTML = ['Bullish', 'Bearish', 'Neutral', 'Neutral–bullish', 'Big move', 'Hedge'].map((o) => {
          const items = T.filter((t) => t.outlook === o);
          return items.length ? `<div class="tmpl-g"><div class="ac-gt">${o}</div>${items.map((t) => `<button class="tmpl-b" data-t="${t.id}">${t.name}${t.income ? ' <i>income</i>' : ''}</button>`).join('')}</div>` : '';
        }).join('');
        header();
        const want = LS.get('bldTemplate', null);
        apply(window.PD.pendingTemplate || want || 'bull_put');
        window.PD.pendingTemplate = null;
      } catch (e) { $('#bLegs', el).innerHTML = `<div class="empty down">${esc(e.message)}</div>`; }
    }
    function header() {
      const src = (chains.get(exp) || {}).source;
      $('#bQh', el).innerHTML = `<span class="s">${esc(symbol)}</span><span class="p" data-qp="${esc(symbol)}">${px(under.price)}</span><span class="c ${under.change >= 0 ? 'up' : 'down'}" data-qc="${esc(symbol)}">${pct(under.changePct)}</span><span class="tag">${src === 'alpaca' ? 'Alpaca quotes' : 'Model prices'}</span>`;
    }
    async function apply(id) {
      template = id;
      LS.set('bldTemplate', id);
      $$('#bTmpl [data-t]', el).forEach((b) => b.classList.toggle('on', b.dataset.t === id));
      const ctx = { rows: (chains.get(exp) || {}).chain || [], S: under.price, exp, exps };
      legs = buildTemplate(id, ctx);
      for (const l of legs) if (l.exp && !chains.has(l.exp)) await loadChain(l.exp);
      refreshLegs();
    }
    async function loadPositions() {
      const pos = (S.summary ? S.summary.positions : []).filter((p) => (p.asset_type === 'option' && p.underlying === symbol) || (p.asset_type === 'stock' && p.symbol === symbol));
      if (!pos.length) { toast(`You have no ${esc(symbol)} positions to analyze`); return; }
      legs = [];
      for (const p of pos) {
        if (p.asset_type === 'stock') { legs.push({ side: p.qty > 0 ? 'buy' : 'sell', right: 'S', ratio: Math.abs(p.qty), entry: p.avg_cost, held: true }); continue; }
        const m = OCC.exec(p.symbol);
        const e = `20${m[2]}-${m[3]}-${m[4]}`;
        if (!chains.has(e)) { try { await loadChain(e); } catch { /* model fallback below */ } }
        legs.push({ side: p.qty > 0 ? 'buy' : 'sell', right: m[5], strike: +m[6] / 1000, exp: e, ratio: Math.abs(p.qty), entry: p.avg_cost, held: true });
      }
      template = null; qty = 1;
      $$('#bTmpl [data-t]', el).forEach((b) => b.classList.remove('on'));
      refreshLegs(true);
    }

    function quoteFor(l) {
      if (l.right === 'S') return { bid: under.price, ask: under.price, mid: under.price, iv: null, delta: 1, gamma: 0, theta: 0, vega: 0, symbol };
      const ch = chains.get(l.exp);
      const row = ch && ch.chain.find((r) => Math.abs(r.strike - l.strike) < 1e-6);
      return row ? (l.right === 'C' ? row.call : row.put) : null;
    }
    const legSym = (l) => (l.right === 'S' ? symbol : occ(symbol, l.exp, l.right, l.strike));

    function refreshLegs(analyzeOnly = false) {
      const ch = chains.get(exp);
      const strikesFor = (e) => ((chains.get(e) || ch).chain || []).map((r) => r.strike);
      $('#bLegs', el).innerHTML = legs.length ? `<div class="tbl-wrap"><table class="legs"><thead><tr><th>Side</th><th>Qty</th><th>Type</th><th>Expiration</th><th>Strike</th><th class="n">Bid</th><th class="n">Ask</th><th class="n">Δ</th><th class="n">IV</th><th></th></tr></thead><tbody>
        ${legs.map((l, i) => {
          const q = quoteFor(l) || {};
          return `<tr data-i="${i}">
            <td><select data-f="side" class="${l.side}"><option value="buy" ${l.side === 'buy' ? 'selected' : ''}>Buy</option><option value="sell" ${l.side === 'sell' ? 'selected' : ''}>Sell</option></select></td>
            <td><input data-f="ratio" type="number" min="1" step="1" value="${l.ratio}" style="width:70px"></td>
            <td><select data-f="right"><option value="C" ${l.right === 'C' ? 'selected' : ''}>Call</option><option value="P" ${l.right === 'P' ? 'selected' : ''}>Put</option><option value="S" ${l.right === 'S' ? 'selected' : ''}>Stock</option></select></td>
            <td>${l.right === 'S' ? '<span class="faint">—</span>' : `<select data-f="exp">${exps.map((e) => `<option value="${e}" ${e === l.exp ? 'selected' : ''}>${e.slice(5)}</option>`).join('')}</select>`}</td>
            <td>${l.right === 'S' ? '<span class="faint">shares</span>' : `<select data-f="strike">${strikesFor(l.exp).map((k) => `<option value="${k}" ${Math.abs(k - l.strike) < 1e-6 ? 'selected' : ''}>${k}</option>`).join('')}</select>`}</td>
            <td class="n mono down">${q.bid != null ? q.bid.toFixed(2) : '—'}</td><td class="n mono up">${q.ask != null ? q.ask.toFixed(2) : '—'}</td>
            <td class="n mono">${q.delta != null ? (q.delta * (l.side === 'buy' ? 1 : -1)).toFixed(2) : '—'}</td>
            <td class="n mono">${q.iv != null ? (q.iv * 100).toFixed(0) + '%' : '—'}</td>
            <td class="n"><button class="btn sm ghost" data-rm="${i}">×</button></td></tr>`;
        }).join('')}</tbody></table></div>${analyzeOnly ? '<div class="info" style="margin-top:8px">Showing your current positions at your cost basis. Change anything to model a new trade.</div>' : ''}`
        : '<div class="empty">Pick a strategy above or add legs manually.</div>';
      render();
    }
    $('#bLegs', el).addEventListener('change', async (e) => {
      const tr = e.target.closest('tr[data-i]'); if (!tr) return;
      const l = legs[Number(tr.dataset.i)];
      const f = e.target.dataset.f;
      if (f === 'ratio') l.ratio = Math.max(1, Math.round(Number(e.target.value) || 1));
      else if (f === 'strike') l.strike = Number(e.target.value);
      else if (f === 'exp') { l.exp = e.target.value; await loadChain(l.exp); const ks = chains.get(l.exp).chain.map((r) => r.strike); if (!ks.includes(l.strike)) l.strike = ks.reduce((b, k) => (Math.abs(k - l.strike) < Math.abs(b - l.strike) ? k : b), ks[0]); }
      else if (f === 'right') { l.right = e.target.value; if (l.right === 'S') l.ratio = 100; else { l.ratio = 1; l.exp = l.exp || exp; l.strike = l.strike || nearest(); } }
      else l[f] = e.target.value;
      for (const x of legs) delete x.entry, delete x.held;
      template = null;
      refreshLegs();
    });
    $('#bLegs', el).addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { legs.splice(Number(b.dataset.rm), 1); template = null; refreshLegs(); } });

    // ---------- analysis ----------
    function analyze() {
      if (!legs.length) return null;
      const now = Date.now();
      const r = (window.PD.settings().risk_free ?? 0.04);
      const L = legs.map((l) => {
        const q = quoteFor(l);
        const entry = l.entry != null ? l.entry : q ? (l.side === 'buy' ? q.ask : q.bid) : null;
        return { ...l, q, entry, sign: l.side === 'buy' ? 1 : -1, units: l.right === 'S' ? l.ratio : l.ratio * 100 };
      });
      if (L.some((l) => l.entry == null || (l.right !== 'S' && !l.q))) return { error: 'Missing quotes for a leg' };
      const optLegs = L.filter((l) => l.right !== 'S');
      const firstExp = optLegs.length ? optLegs.map((l) => l.exp).sort()[0] : null;
      const firstTs = firstExp ? expTs(firstExp) : now + 30 * 86400e3;
      const value = (l, Sx, at, ivAdj = 0) => {
        if (l.right === 'S') return Sx;
        const iv = Math.max(0.03, (l.q.iv || 0.3) * (1 + ivAdj));
        return bs(Sx, l.strike, yrs(l.exp, at), r, iv, l.right);
      };
      const pnl = (Sx, at, ivAdj) => L.reduce((a, l) => a + l.sign * l.units * (value(l, Sx, at, ivAdj) - l.entry), 0) * qty;
      const netPerUnit = L.reduce((a, l) => a + l.sign * l.entry * l.units, 0) / 100; // + debit / − credit, per 100 units
      const strikes = optLegs.map((l) => l.strike);
      const S0 = under.price;
      const lo = Math.max(0.01, Math.min(S0, ...strikes) * 0.7), hi = Math.max(S0, ...strikes) * 1.3;
      const N = 240;
      const grid = Array.from({ length: N + 1 }, (_, i) => lo + ((hi - lo) * i) / N);
      const atExp = (Sx) => pnl(Sx, firstTs, 0);
      const expCurve = grid.map((x) => ({ x, y: atExp(x) }));
      // Max profit/loss incl. tails (0 and far above)
      const probe = [0.01, ...grid, ...strikes, hi * 3, hi * 10].map((x) => atExp(x));
      const slopeHi = atExp(hi * 10) - atExp(hi * 5);
      const maxProfit = slopeHi > 0.5 ? Infinity : Math.max(...probe);
      const maxLoss = slopeHi < -0.5 ? -Infinity : Math.min(...probe);
      const bes = [];
      for (let i = 1; i < expCurve.length; i++) {
        const a = expCurve[i - 1], b = expCurve[i];
        if ((a.y < 0 && b.y >= 0) || (a.y >= 0 && b.y < 0)) bes.push(a.x + ((0 - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
      // POP: lognormal on first expiration with average IV of option legs
      const avgIv = optLegs.length ? optLegs.reduce((a, l) => a + (l.q.iv || 0.3), 0) / optLegs.length : 0.3;
      const Tf = Math.max(1 / 365, (firstTs - now) / (365 * 86400e3));
      const mu = Math.log(S0) + (r - avgIv * avgIv / 2) * Tf, sd = avgIv * Math.sqrt(Tf);
      const cdf = (x) => (x <= 0 ? 0 : ncdf((Math.log(x) - mu) / sd));
      let pop = 0;
      const pg = Array.from({ length: 801 }, (_, i) => S0 * Math.exp(-5 * sd + (10 * sd * i) / 800));
      for (let i = 1; i < pg.length; i++) if (atExp((pg[i] + pg[i - 1]) / 2) > 0) pop += cdf(pg[i]) - cdf(pg[i - 1]);
      if (atExp(pg[0]) > 0) pop += cdf(pg[0]);
      if (atExp(pg[pg.length - 1]) > 0) pop += 1 - cdf(pg[pg.length - 1]);
      // Greeks (per position)
      const g = { delta: 0, gamma: 0, theta: 0, vega: 0 };
      for (const l of L) {
        const k = l.sign * l.units * qty;
        g.delta += (l.right === 'S' ? 1 : l.q.delta || 0) * k;
        if (l.right !== 'S') { g.gamma += (l.q.gamma || 0) * k; g.theta += (l.q.theta || 0) * k; g.vega += (l.q.vega || 0) * k; }
      }
      const comm = optLegs.reduce((a, l) => a + l.ratio * qty, 0) * (window.PD.settings().commission_per_contract || 0);
      return { L, pnl, grid, expCurve, maxProfit, maxLoss, bes, pop, greeks: g, net: netPerUnit, netTotal: netPerUnit * 100 * qty, firstTs, firstExp, comm, lo, hi };
    }

    function render() {
      risk = analyze();
      drawPayoff();
      ticket();
      schedulePreview();
    }

    function drawPayoff() {
      const box = $('#bPayoff', el);
      if (!risk || risk.error) { box.innerHTML = `<div class="empty">${risk ? esc(risk.error) : 'No legs yet.'}</div>`; return; }
      const W = Math.max(320, box.clientWidth || 700), H = 300, pad = { l: 64, r: 14, t: 14, b: 28 };
      const now = Date.now();
      const at = Math.min(risk.firstTs - 60000, now + daysFwd * 86400e3);
      const tCurve = risk.grid.map((x) => ({ x, y: risk.pnl(x, at, ivShift / 100) }));
      const ys = [...risk.expCurve.map((p) => p.y), ...tCurve.map((p) => p.y)];
      let ymin = Math.min(0, ...ys), ymax = Math.max(0, ...ys);
      const padY = (ymax - ymin) * 0.08 || 10; ymin -= padY; ymax += padY;
      const X = (x) => pad.l + ((x - risk.lo) / (risk.hi - risk.lo)) * (W - pad.l - pad.r);
      const Y = (y) => pad.t + ((ymax - y) / (ymax - ymin)) * (H - pad.t - pad.b);
      const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
      const y0 = Y(0);
      const area = `${path(risk.expCurve)}L${X(risk.hi)},${y0}L${X(risk.lo)},${y0}Z`;
      const ticksY = [];
      const stepY = niceStep((ymax - ymin) / 5);
      for (let v = Math.ceil(ymin / stepY) * stepY; v <= ymax; v += stepY) ticksY.push(v);
      const stepX = niceStep((risk.hi - risk.lo) / 6);
      const ticksX = [];
      for (let v = Math.ceil(risk.lo / stepX) * stepX; v <= risk.hi; v += stepX) ticksX.push(v);
      const strikes = [...new Set(risk.L.filter((l) => l.right !== 'S').map((l) => l.strike))];
      box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" class="payoff-svg">
        <defs><clipPath id="cpUp"><rect x="0" y="0" width="${W}" height="${y0}"/></clipPath><clipPath id="cpDn"><rect x="0" y="${y0}" width="${W}" height="${H - y0}"/></clipPath></defs>
        ${ticksY.map((v) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${pad.l - 6}" y="${Y(v) + 4}" text-anchor="end">${fmtK(v)}</text>`).join('')}
        ${ticksX.map((v) => `<text x="${X(v)}" y="${H - 8}" text-anchor="middle">${v.toFixed(v < 10 ? 1 : 0)}</text>`).join('')}
        <path d="${area}" class="fill-up" clip-path="url(#cpUp)"/><path d="${area}" class="fill-dn" clip-path="url(#cpDn)"/>
        <line x1="${pad.l}" x2="${W - pad.r}" y1="${y0}" y2="${y0}" class="zero"/>
        ${strikes.map((k) => `<line x1="${X(k)}" x2="${X(k)}" y1="${pad.t}" y2="${H - pad.b}" class="strike"/>`).join('')}
        <line x1="${X(under.price)}" x2="${X(under.price)}" y1="${pad.t}" y2="${H - pad.b}" class="spot"/>
        <text x="${X(under.price) + 4}" y="${pad.t + 10}" class="spot-t">now ${under.price.toFixed(2)}</text>
        ${risk.bes.map((b) => `<circle cx="${X(b)}" cy="${y0}" r="3.5" class="be"/>`).join('')}
        <path d="${path(tCurve)}" class="tline"/>
        <path d="${path(risk.expCurve)}" class="eline"/>
        <line class="hover-l" x1="0" x2="0" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/>
        <g class="hover-t" visibility="hidden"><rect rx="6" width="170" height="54"/><text class="t1" x="8" y="18"></text><text class="t2" x="8" y="34"></text><text class="t3" x="8" y="48"></text></g>
        <rect x="${pad.l}" y="${pad.t}" width="${W - pad.l - pad.r}" height="${H - pad.t - pad.b}" fill="transparent" class="hit"/>
      </svg>`;
      const svg = $('svg', box);
      const hit = $('.hit', svg), hl = $('.hover-l', svg), ht = $('.hover-t', svg);
      hit.addEventListener('mousemove', (e) => {
        const rect = svg.getBoundingClientRect();
        const sx = ((e.clientX - rect.left) / rect.width) * W;
        const x = risk.lo + ((sx - pad.l) / (W - pad.l - pad.r)) * (risk.hi - risk.lo);
        const ye = risk.pnl(x, risk.firstTs, 0), yt = risk.pnl(x, at, ivShift / 100);
        hl.setAttribute('x1', sx); hl.setAttribute('x2', sx); hl.setAttribute('visibility', 'visible');
        ht.setAttribute('visibility', 'visible');
        ht.setAttribute('transform', `translate(${Math.min(sx + 8, W - 178)},${pad.t + 4})`);
        $('.t1', ht).textContent = `${esc(symbol)} at ${x.toFixed(2)} (${(((x / under.price) - 1) * 100).toFixed(1)}%)`;
        $('.t2', ht).textContent = `Expiry: ${ye >= 0 ? '+' : ''}${ye.toFixed(0)}`;
        $('.t3', ht).textContent = `${daysFwd ? `+${daysFwd}d` : 'Today'}: ${yt >= 0 ? '+' : ''}${yt.toFixed(0)}`;
      });
      hit.addEventListener('mouseleave', () => { hl.setAttribute('visibility', 'hidden'); ht.setAttribute('visibility', 'hidden'); });
    }
    const niceStep = (raw) => { const p = 10 ** Math.floor(Math.log10(Math.abs(raw) || 1)); const n = raw / p; return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p; };
    const fmtK = (v) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : v.toFixed(0));

    function ticket() {
      const box = $('#bTicket', el);
      const tdef = T.find((t) => t.id === template);
      if (!risk || risk.error) { box.innerHTML = '<div class="empty">Build a strategy to see its numbers.</div>'; return; }
      const debit = risk.net >= 0;
      const fmtMax = (v) => (v === Infinity ? 'Unlimited' : v === -Infinity ? 'Unlimited' : money(v));
      const rr = Number.isFinite(risk.maxProfit) && Number.isFinite(risk.maxLoss) && risk.maxLoss < 0 ? (risk.maxProfit / -risk.maxLoss) : null;
      const held = legs.some((l) => l.held);
      box.innerHTML = `
        <div class="panel-h"><h2>${esc(tdef ? tdef.name : held ? 'Your position' : 'Custom strategy')}</h2>${tdef ? `<a href="#/learn/${tdef.lesson}" class="muted" style="font-size:12px">How it works →</a>` : ''}</div>
        <div class="stat-grid">
          <div><span class="l" data-tip="${debit ? 'debit' : 'credit'}">${debit ? 'Net debit' : 'Net credit'}</span><span class="v">${money(Math.abs(risk.netTotal))}</span><span class="s">${Math.abs(risk.net).toFixed(2)} per unit</span></div>
          <div><span class="l" data-tip="pop">Prob. of profit</span><span class="v">${(risk.pop * 100).toFixed(0)}%</span><span class="s">at ${risk.firstExp ? risk.firstExp.slice(5) : 'expiry'}</span></div>
          <div><span class="l">Max profit</span><span class="v up">${fmtMax(risk.maxProfit)}</span></div>
          <div><span class="l" data-tip="max loss">Max loss</span><span class="v down">${fmtMax(risk.maxLoss)}</span></div>
          <div><span class="l" data-tip="breakeven">Breakeven${risk.bes.length > 1 ? 's' : ''}</span><span class="v">${risk.bes.map((b) => b.toFixed(2)).join(' / ') || '—'}</span></div>
          <div><span class="l">Reward / risk</span><span class="v">${rr != null ? rr.toFixed(2) + '×' : '—'}</span></div>
        </div>
        <div class="greeks">
          <div><div class="l" data-tip="delta">Delta</div><div class="v">${risk.greeks.delta.toFixed(1)}</div></div>
          <div><div class="l" data-tip="gamma">Gamma</div><div class="v">${risk.greeks.gamma.toFixed(2)}</div></div>
          <div><div class="l" data-tip="theta">Theta/day</div><div class="v ${risk.greeks.theta >= 0 ? 'up' : 'down'}">${risk.greeks.theta.toFixed(2)}</div></div>
          <div><div class="l" data-tip="vega">Vega</div><div class="v">${risk.greeks.vega.toFixed(2)}</div></div>
        </div>
        <div class="grid2">
          <label class="f">Quantity (×)<input id="bQty" type="number" min="1" step="1" value="${qty}"></label>
          <label class="f">Order type<select id="bType"><option value="market">Market (natural)</option><option value="limit">Limit (net)</option></select></label>
        </div>
        <label class="f" id="bLimWrap" hidden>Net price per unit <span class="faint">(+ debit / − credit)</span><input id="bLim" type="number" step="0.01" value="${risk.net.toFixed(2)}"></label>
        <label class="f">Setup / reason <input id="bSetup" placeholder="e.g. Range-bound after earnings" list="setupList"></label>
        <div class="est" id="bBp"><div><span class="muted">Buying power impact</span><span>checking…</span></div></div>
        <button class="btn ${debit ? 'buy' : 'sell'}" id="bPlace" ${held ? 'disabled title="This is your existing position — change a leg to model a new trade"' : ''}>${held ? 'Analyzing existing position' : `Place ${debit ? 'debit' : 'credit'} order`}</button>
        <div class="err" id="bErr"></div>`;
      $('#bQty', box).addEventListener('change', (e) => { qty = Math.max(1, Math.round(Number(e.target.value) || 1)); render(); });
      $('#bType', box).addEventListener('change', (e) => { $('#bLimWrap', box).hidden = e.target.value !== 'limit'; });
      $('#bPlace', box).addEventListener('click', place);
      paintPreview();
    }
    let pvTimer = null;
    function schedulePreview() {
      clearTimeout(pvTimer);
      if (!risk || risk.error || legs.some((l) => l.held)) { preview = null; paintPreview(); return; }
      pvTimer = setTimeout(async () => {
        try { preview = await api(`/portfolios/${S.pid}/preview`, { method: 'POST', body: { legs: legs.map((l) => ({ symbol: legSym(l), side: l.side, ratio: l.ratio })), qty } }); } catch (e) { preview = { error: e.message }; }
        paintPreview();
      }, 250);
    }
    function paintPreview() {
      const b = $('#bBp', el);
      if (!b) return;
      if (!preview) { b.innerHTML = legs.some((l) => l.held) ? '<div><span class="muted">Existing position</span><span></span></div>' : '<div><span class="muted">Buying power impact</span><span>…</span></div>'; return; }
      if (preview.error && preview.bpBefore == null) { b.innerHTML = `<div><span class="down">${esc(preview.error)}</span></div>`; return; }
      const used = preview.bpBefore - preview.bpAfter;
      b.innerHTML = `<div><span class="muted">Buying power used</span><span>${money(used)}</span></div>
        <div><span class="muted">Buying power after</span><span class="${preview.bpAfter < 0 ? 'down' : ''}">${money(preview.bpAfter)}</span></div>
        <div><span class="muted">Est. commissions</span><span>${money(risk.comm)}</span></div>`;
    }
    async function place() {
      const err = $('#bErr', el);
      err.textContent = '';
      const type = $('#bType', el).value;
      const tdef = T.find((t) => t.id === template);
      const body = {
        legs: legs.map((l) => ({ symbol: legSym(l), side: l.side, ratio: l.ratio })), qty, type,
        limit_price: type === 'limit' ? Number($('#bLim', el).value) : undefined,
        strategy: tdef ? tdef.name : 'Custom', tif: 'day',
        plan: { setup: $('#bSetup', el).value || null, maxLoss: Number.isFinite(risk.maxLoss) ? -risk.maxLoss : null, maxProfit: Number.isFinite(risk.maxProfit) ? risk.maxProfit : null },
      };
      const btn = $('#bPlace', el);
      btn.disabled = true;
      try {
        const o = await api(`/portfolios/${S.pid}/orders`, { method: 'POST', body });
        if (o.status === 'open') toast(`<b>${esc(body.strategy)} working</b> — ${type === 'limit' ? `waiting for net ${o.limit_price}` : 'waits for market hours'}`);
        await window.PD.refreshSummary();
      } catch (e) { err.textContent = e.message; } finally { btn.disabled = false; }
    }

    init();
    let n = 0;
    return {
      async update() {
        if (++n % 4 || !exp || legs.some((l) => l.held)) return;
        const used = [...new Set(legs.filter((l) => l.right !== 'S').map((l) => l.exp))];
        for (const e of used) chains.delete(e);
        try { for (const e of used.length ? used : [exp]) await loadChain(e); header(); refreshLegs(); } catch { /* keep last */ }
      },
      onQuote(q) { if (q.symbol === symbol && under) { under = { ...under, ...q }; } },
    };
  }

  window.PD.views.builder = viewBuilder;
  window.PD.strategyTemplates = T;
})();
