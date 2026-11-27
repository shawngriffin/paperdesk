/* Backtester UI: visual rule builder, presets, results with charts and trade list. */
(function () {
  'use strict';
  const { $, $$, esc, money, pct, api, toast, LS } = window.PD;
  const REG = () => window.Indicators.REGISTRY;
  const ind = (id, params, out) => ({ kind: 'ind', id, params: params || {}, ...(out ? { out } : {}) });
  const price = (field = 'close') => ({ kind: 'price', field });
  const num = (value) => ({ kind: 'num', value });
  const C = (a, op, b) => ({ a, op, b });
  const PRESETS = {
    'golden-cross': { name: 'Golden cross (SMA 50/200)', lesson: 'trend-following', cfg: { entry: { logic: 'all', conds: [C(ind('sma', { n: 50 }), 'crosses_above', ind('sma', { n: 200 }))] }, exit: { logic: 'any', conds: [C(ind('sma', { n: 50 }), 'crosses_below', ind('sma', { n: 200 }))] } } },
    'ema-cross': { name: 'EMA 9/21 crossover', lesson: 'ma-crossover', cfg: { entry: { logic: 'all', conds: [C(ind('ema', { n: 9 }), 'crosses_above', ind('ema', { n: 21 }))] }, exit: { logic: 'any', conds: [C(ind('ema', { n: 9 }), 'crosses_below', ind('ema', { n: 21 }))] } } },
    rsi2: { name: 'RSI(2) mean reversion', lesson: 'mean-reversion', cfg: { entry: { logic: 'all', conds: [C(ind('rsi', { n: 2 }), '<', num(10)), C(price(), '>', ind('sma', { n: 200 }))] }, exit: { logic: 'any', conds: [C(ind('rsi', { n: 2 }), '>', num(70))] }, maxBars: 10 } },
    'macd-trend': { name: 'MACD cross + 200 SMA filter', lesson: 'macd-strategy', cfg: { entry: { logic: 'all', conds: [C(ind('macd', {}, 'macd'), 'crosses_above', ind('macd', {}, 'signal')), C(price(), '>', ind('sma', { n: 200 }))] }, exit: { logic: 'any', conds: [C(ind('macd', {}, 'macd'), 'crosses_below', ind('macd', {}, 'signal'))] } } },
    'psar-adx': { name: 'Parabolic SAR + ADX', lesson: 'sar-strategy', cfg: { entry: { logic: 'all', conds: [C(price(), 'crosses_above', ind('psar', {}, 'value')), C(ind('adx', {}, 'adx'), '>', num(20))] }, exit: { logic: 'any', conds: [C(price(), 'crosses_below', ind('psar', {}, 'value'))] } } },
    'donchian-breakout': { name: 'Donchian 20-day breakout', lesson: 'breakouts', cfg: { entry: { logic: 'all', conds: [C(price(), '>', ind('donchian', { n: 20 }, 'upper'))] }, exit: { logic: 'any', conds: [C(price(), '<', ind('donchian', { n: 10 }, 'lower'))] }, atrStop: 2 } },
    'bb-bounce': { name: 'Bollinger lower-band bounce', lesson: 'bollinger-strategy', cfg: { entry: { logic: 'all', conds: [C(price(), 'crosses_above', ind('bb', {}, 'lower')), C(ind('adx', {}, 'adx'), '<', num(25))] }, exit: { logic: 'any', conds: [C(price(), '>', ind('bb', {}, 'mid'))] }, stopPct: 5 } },
    'trend-pullback': { name: 'Trend pullback (RSI 40 bounce)', lesson: 'pullbacks', cfg: { entry: { logic: 'all', conds: [C(price(), '>', ind('sma', { n: 50 })), C(ind('rsi', { n: 14 }), 'crosses_above', num(40))] }, exit: { logic: 'any', conds: [C(price(), 'crosses_below', ind('sma', { n: 50 }))] }, trailPct: 8 } },
    'stoch-range': { name: 'Stochastic oversold cross (ranges)', lesson: 'ind-stochastic', cfg: { entry: { logic: 'all', conds: [C(ind('stoch', {}, 'k'), 'crosses_above', ind('stoch', {}, 'd')), C(ind('stoch', {}, 'k'), '<', num(25)), C(ind('adx', {}, 'adx'), '<', num(25))] }, exit: { logic: 'any', conds: [C(ind('stoch', {}, 'k'), '>', num(80))] }, stopPct: 4, maxBars: 15 } },
    'chaikin-confirm': { name: 'Chaikin money-flow breakout', lesson: 'ind-chaikin', cfg: { entry: { logic: 'all', conds: [C(ind('chaikin', {}, 'value'), 'crosses_above', num(0)), C(price(), '>', ind('sma', { n: 50 }))] }, exit: { logic: 'any', conds: [C(ind('chaikin', {}, 'value'), 'crosses_below', num(0))] }, stopPct: 6 } },
  };
  const OPS = [['crosses_above', 'crosses above'], ['crosses_below', 'crosses below'], ['>', 'is above'], ['<', 'is below'], ['>=', '≥'], ['<=', '≤']];
  const PRICE_FIELDS = ['close', 'open', 'high', 'low'];

  function label(o) {
    if (!o) return '?';
    if (o.kind === 'num') return String(o.value);
    if (o.kind === 'price') return o.field === 'close' ? 'Price' : `Price ${o.field}`;
    const d = REG()[o.id];
    const p = Object.values({ ...d.params, ...(o.params || {}) }).join(',');
    const out = o.out && o.out !== d.outputs[0] ? ` ${o.out}` : '';
    return `${d.short}${p ? `(${p})` : ''}${out}`;
  }
  function describe(cfg) {
    const g = (grp) => (grp.conds || []).map((c) => `${label(c.a)} ${(OPS.find((x) => x[0] === c.op) || [, c.op])[1]} ${label(c.b)}`).join(grp.logic === 'any' ? ' OR ' : ' AND ');
    const parts = [`${cfg.direction === 'short' ? 'Short' : 'Buy'} when ${g(cfg.entry) || '…'}.`];
    const exits = [];
    if (cfg.exit && cfg.exit.conds && cfg.exit.conds.length) exits.push(g(cfg.exit));
    if (cfg.stopPct) exits.push(`${cfg.stopPct}% stop-loss`);
    if (cfg.atrStop) exits.push(`${cfg.atrStop}× ATR stop`);
    if (cfg.targetPct) exits.push(`${cfg.targetPct}% take-profit`);
    if (cfg.trailPct) exits.push(`${cfg.trailPct}% trailing stop`);
    if (cfg.maxBars) exits.push(`after ${cfg.maxBars} bars`);
    parts.push(`Exit on ${exits.join(', or ') || '…'}.`);
    return parts.join(' ');
  }

  function viewBacktest(el, arg) {
    let cfg = LS.get('btCfg', null) || { symbol: 'SPY', res: 'D', capital: 10000, sizePct: 100, direction: 'long', commission: 0, slippageBps: 2, ...PRESETS['golden-cross'].cfg };
    if (arg && PRESETS[arg]) cfg = { ...cfg, stopPct: 0, targetPct: 0, trailPct: 0, maxBars: 0, atrStop: 0, ...JSON.parse(JSON.stringify(PRESETS[arg].cfg)) };
    let charts = [];
    el.innerHTML = `<div class="bt-grid">
      <section class="panel bt-cfg">
        <div class="panel-h"><h2>Strategy</h2><select id="btPreset" style="width:auto"><option value="">Load a preset…</option>${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.name)}</option>`).join('')}</select></div>
        <div class="grid2">
          <label class="f">Symbol<input id="btSym" style="text-transform:uppercase"></label>
          <label class="f">Timeframe<select id="btRes"><option value="D">Daily</option><option value="W">Weekly</option><option value="60">1 hour</option><option value="15">15 min</option></select></label>
          <label class="f">From<input id="btStart" type="date"></label>
          <label class="f">To<input id="btEnd" type="date"></label>
        </div>
        <h3 class="bt-h">Entry <select id="btEntryLogic" class="inline-sel"><option value="all">all conditions (AND)</option><option value="any">any condition (OR)</option></select></h3>
        <div id="btEntry"></div><button class="btn sm" data-addc="entry">+ Condition</button>
        <h3 class="bt-h">Exit <select id="btExitLogic" class="inline-sel"><option value="any">any condition (OR)</option><option value="all">all conditions (AND)</option></select></h3>
        <div id="btExit"></div><button class="btn sm" data-addc="exit">+ Condition</button>
        <div class="grid2" style="margin-top:10px">
          <label class="f">Stop-loss %<input id="btStop" type="number" min="0" step="any"></label>
          <label class="f">Take-profit %<input id="btTarget" type="number" min="0" step="any"></label>
          <label class="f">Trailing stop %<input id="btTrail" type="number" min="0" step="any"></label>
          <label class="f">ATR stop (× ATR14)<input id="btAtr" type="number" min="0" step="any"></label>
          <label class="f">Max bars held<input id="btMaxBars" type="number" min="0" step="1"></label>
          <label class="f">Direction<select id="btDir"><option value="long">Long only</option><option value="short">Short only</option></select></label>
        </div>
        <details class="adv"><summary>Capital and costs</summary><div class="grid2">
          <label class="f">Starting capital<input id="btCap" type="number" min="100" step="any"></label>
          <label class="f">Position size (% equity)<input id="btSize" type="number" min="1" max="100" step="any"></label>
          <label class="f">Commission per trade $<input id="btComm" type="number" min="0" step="any"></label>
          <label class="f">Slippage (bps)<input id="btSlip" type="number" min="0" step="any"></label></div></details>
        <div class="info" id="btDesc" style="margin-top:10px"></div>
        <div class="row" style="margin-top:10px"><button class="btn primary" id="btRun">Run backtest</button><button class="btn" id="btSave">Save</button><select id="btSaved" style="width:auto"><option value="">Saved tests…</option></select></div>
        <div class="err" id="btErr"></div>
      </section>
      <section class="stack" id="btOut"><div class="panel"><div class="empty">Pick a preset or build your own rules, then press <b>Run backtest</b>.<br><br>Signals are checked on each bar's close and filled at the <b>next bar's open</b>, so the test can't peek into the future. <a href="#/learn/backtesting-pitfalls">Backtesting pitfalls →</a></div></div></section>
    </div>`;

    const opEditor = (o, path) => {
      const kind = o.kind;
      let inner = '';
      if (kind === 'price') inner = `<select data-p="${path}.field">${PRICE_FIELDS.map((f) => `<option ${f === o.field ? 'selected' : ''}>${f}</option>`).join('')}</select>`;
      else if (kind === 'num') inner = `<input data-p="${path}.value" type="number" step="any" value="${o.value}" style="width:80px">`;
      else {
        const d = REG()[o.id];
        inner = `<select data-p="${path}.id">${Object.entries(REG()).map(([k, v]) => `<option value="${k}" ${k === o.id ? 'selected' : ''}>${v.short}</option>`).join('')}</select>`
          + Object.keys(d.params).map((k) => `<input data-p="${path}.params.${k}" type="number" step="any" value="${(o.params || {})[k] ?? d.params[k]}" title="${k}" style="width:58px">`).join('')
          + (d.outputs.length > 1 ? `<select data-p="${path}.out">${d.outputs.map((x) => `<option ${x === (o.out || d.outputs[0]) ? 'selected' : ''}>${x}</option>`).join('')}</select>` : '');
      }
      return `<span class="opnd"><select data-p="${path}.kind" class="k"><option value="price" ${kind === 'price' ? 'selected' : ''}>Price</option><option value="ind" ${kind === 'ind' ? 'selected' : ''}>Indicator</option><option value="num" ${kind === 'num' ? 'selected' : ''}>Number</option></select>${inner}</span>`;
    };
    function paintRules() {
      for (const grp of ['entry', 'exit']) {
        const g = cfg[grp] = cfg[grp] || { logic: grp === 'entry' ? 'all' : 'any', conds: [] };
        $(`#bt${grp === 'entry' ? 'Entry' : 'Exit'}`, el).innerHTML = g.conds.map((c, i) => `<div class="cond">${opEditor(c.a, `${grp}.${i}.a`)}
          <select data-p="${grp}.${i}.op" class="op">${OPS.map(([v, l]) => `<option value="${v}" ${v === c.op ? 'selected' : ''}>${l}</option>`).join('')}</select>
          ${opEditor(c.b, `${grp}.${i}.b`)}<button class="btn sm ghost" data-rmc="${grp}.${i}">×</button></div>`).join('') || '<div class="faint" style="font-size:12px;margin-bottom:6px">No conditions</div>';
        $(`#bt${grp === 'entry' ? 'Entry' : 'Exit'}Logic`, el).value = g.logic || 'all';
      }
      $('#btDesc', el).textContent = describe(cfg);
    }
    function paintFields() {
      $('#btSym', el).value = cfg.symbol; $('#btRes', el).value = cfg.res;
      $('#btStart', el).value = cfg.start || new Date(Date.now() - 3 * 365 * 86400e3).toISOString().slice(0, 10);
      $('#btEnd', el).value = cfg.end || new Date().toISOString().slice(0, 10);
      $('#btStop', el).value = cfg.stopPct || ''; $('#btTarget', el).value = cfg.targetPct || ''; $('#btTrail', el).value = cfg.trailPct || '';
      $('#btAtr', el).value = cfg.atrStop || ''; $('#btMaxBars', el).value = cfg.maxBars || ''; $('#btDir', el).value = cfg.direction || 'long';
      $('#btCap', el).value = cfg.capital; $('#btSize', el).value = cfg.sizePct; $('#btComm', el).value = cfg.commission; $('#btSlip', el).value = cfg.slippageBps;
      paintRules();
    }
    function readFields() {
      cfg.symbol = $('#btSym', el).value.trim().toUpperCase(); cfg.res = $('#btRes', el).value;
      cfg.start = $('#btStart', el).value; cfg.end = $('#btEnd', el).value;
      cfg.stopPct = Number($('#btStop', el).value) || 0; cfg.targetPct = Number($('#btTarget', el).value) || 0; cfg.trailPct = Number($('#btTrail', el).value) || 0;
      cfg.atrStop = Number($('#btAtr', el).value) || 0; cfg.maxBars = Number($('#btMaxBars', el).value) || 0; cfg.direction = $('#btDir', el).value;
      cfg.capital = Number($('#btCap', el).value) || 10000; cfg.sizePct = Number($('#btSize', el).value) || 100;
      cfg.commission = Number($('#btComm', el).value) || 0; cfg.slippageBps = Number($('#btSlip', el).value) || 0;
      cfg.entry.logic = $('#btEntryLogic', el).value; cfg.exit.logic = $('#btExitLogic', el).value;
      LS.set('btCfg', cfg);
      $('#btDesc', el).textContent = describe(cfg);
    }
    const setPath = (path, v) => {
      const parts = path.split('.');
      let o = cfg;
      for (let i = 0; i < parts.length - 1; i++) o = o[isNaN(parts[i]) ? parts[i] : Number(parts[i])] ??= {};
      o[parts[parts.length - 1]] = v;
    };
    el.addEventListener('change', (e) => {
      const p = e.target.dataset.p;
      if (p) {
        let v = e.target.value;
        if (e.target.type === 'number') v = Number(v);
        if (p.endsWith('.kind')) {
          const base = p.slice(0, -5);
          setPath(base, v === 'num' ? num(0) : v === 'price' ? price() : ind('sma', { n: 20 }));
        } else if (p.endsWith('.id')) {
          const base = p.slice(0, -3);
          setPath(base, ind(v, {}));
        } else setPath(p, v);
        paintRules();
      }
      readFields();
    });
    el.addEventListener('click', (e) => {
      const add = e.target.closest('[data-addc]');
      if (add) { cfg[add.dataset.addc].conds.push(C(price(), '>', ind('sma', { n: 50 }))); paintRules(); return; }
      const rm = e.target.closest('[data-rmc]');
      if (rm) { const [g, i] = rm.dataset.rmc.split('.'); cfg[g].conds.splice(Number(i), 1); paintRules(); }
    });
    $('#btPreset', el).addEventListener('change', (e) => {
      const p = PRESETS[e.target.value];
      if (!p) return;
      Object.assign(cfg, { stopPct: 0, targetPct: 0, trailPct: 0, maxBars: 0, atrStop: 0 }, JSON.parse(JSON.stringify(p.cfg)));
      cfg.name = p.name;
      paintFields(); readFields();
      e.target.value = '';
    });
    async function loadSaved() {
      const list = await api('/backtests');
      $('#btSaved', el).innerHTML = '<option value="">Saved tests…</option>' + list.map((b) => `<option value="${b.id}">${esc(b.name)}${b.summary ? ` · ${b.summary.totalReturn.toFixed(1)}%` : ''}</option>`).join('');
      $('#btSaved', el).onchange = (e) => { const b = list.find((x) => x.id === Number(e.target.value)); if (b) { cfg = b.config; paintFields(); readFields(); } };
    }
    let lastResult = null;
    $('#btSave', el).addEventListener('click', async () => {
      readFields();
      const name = prompt('Name this backtest', cfg.name || `${cfg.symbol} ${describe(cfg).slice(0, 40)}`);
      if (!name) return;
      await api('/backtests', { method: 'POST', body: { name, config: cfg, summary: lastResult ? lastResult.stats : null } });
      toast('Saved', 'ok'); loadSaved();
    });
    $('#btRun', el).addEventListener('click', run);

    async function run() {
      readFields();
      const err = $('#btErr', el);
      err.textContent = '';
      const btn = $('#btRun', el);
      btn.disabled = true; btn.textContent = 'Running…';
      try {
        const r = await api('/backtest', { method: 'POST', body: cfg });
        lastResult = r;
        showResults(r);
      } catch (e) { err.textContent = e.message; } finally { btn.disabled = false; btn.textContent = 'Run backtest'; }
    }

    function showResults(r) {
      for (const c of charts) c.destroy ? c.destroy() : c.remove();
      charts = [];
      const s = r.stats;
      const card = (l, v, sub = '', c = '', tipKey = '') => `<div class="card"><div class="l" ${tipKey ? `data-tip="${tipKey}"` : ''}>${l}</div><div class="v ${c}">${v}</div><div class="s">${sub}</div></div>`;
      const beat = s.totalReturn - s.buyHoldReturn;
      const out = $('#btOut', el);
      out.innerHTML = `
        <div class="panel"><div class="panel-h"><h2>${esc(r.symbol)} · ${new Date(s.from * 1000).toLocaleDateString()} → ${new Date(s.to * 1000).toLocaleDateString()}</h2><span class="tag">${r.source === 'alpaca' ? 'Alpaca history' : 'Simulated history'}</span></div>
          <div class="verdict ${beat >= 0 ? 'good' : 'bad'}">${verdict(s)}</div></div>
        <div class="cards">
          ${card('Total return', pct(s.totalReturn), `buy & hold ${pct(s.buyHoldReturn)}`, s.totalReturn >= 0 ? 'up' : 'down')}
          ${card('CAGR', s.cagr == null ? '—' : pct(s.cagr), 'per year', '', 'cagr')}
          ${card('Max drawdown', pct(s.maxDrawdown, false), `buy & hold ${pct(s.buyHoldMaxDrawdown, false)}`, 'down', 'drawdown')}
          ${card('Sharpe', s.sharpe == null ? '—' : s.sharpe.toFixed(2), 'risk-adjusted', '', 'sharpe')}
          ${card('Trades', s.trades, `${s.avgBars == null ? '—' : s.avgBars.toFixed(1)} bars avg`)}
          ${card('Win rate', s.winRate == null ? '—' : s.winRate.toFixed(1) + '%', `avg ${s.avgTradePct == null ? '—' : pct(s.avgTradePct)}/trade`, '', 'win rate')}
          ${card('Profit factor', s.profitFactor == null ? '—' : s.profitFactor.toFixed(2), `win ${money(s.avgWin)} / loss ${money(s.avgLoss)}`, '', 'profit factor')}
          ${card('Exposure', s.exposure.toFixed(0) + '%', 'time in market', '', 'exposure')}
        </div>
        <div class="panel"><div class="panel-h"><h2>Equity: strategy vs buy & hold</h2></div><div class="chart" id="btEq"></div></div>
        <div class="panel"><div class="panel-h"><h2>Trades on the chart</h2></div><div id="btPx"></div></div>
        <div class="panel"><div class="panel-h"><h2>Trade list</h2><span class="muted">${s.trades} trades</span></div><div id="btTrades"></div></div>`;
      // Equity chart
      const ec = window.LightweightCharts.createChart($('#btEq', out), chartOpts());
      const a = ec.addAreaSeries({ lineColor: cssVar('--accent'), topColor: 'rgba(232,184,74,.25)', bottomColor: 'rgba(232,184,74,0)', lineWidth: 2, title: 'Strategy' });
      a.setData(dedupe(r.equity));
      const b = ec.addLineSeries({ color: cssVar('--muted'), lineWidth: 1, lineStyle: 2, title: 'Buy & hold' });
      b.setData(dedupe(r.buyHold));
      ec.timeScale().fitContent();
      charts.push(ec);
      // Price chart with the rule indicators and trade markers
      const used = [];
      for (const g of [cfg.entry, cfg.exit]) for (const c of (g && g.conds) || []) for (const o of [c.a, c.b]) if (o.kind === 'ind' && !used.some((u) => u.id === o.id && JSON.stringify(u.params) === JSON.stringify({ ...REG()[o.id].params, ...o.params }))) used.push({ id: o.id, params: { ...REG()[o.id].params, ...o.params } });
      try { localStorage.setItem('btInds', JSON.stringify(used)); } catch { /* ignore */ }
      const pc = new window.AdvancedChart($('#btPx', out), { storeKey: 'btInds', persistDrawings: false, height: 380 });
      pc.inds = used;
      pc.renderChips(); pc.renderMenu();
      pc.setData(r.bars);
      const mk = [];
      for (const t of r.trades) {
        mk.push({ time: t.entryTime, position: cfg.direction === 'short' ? 'aboveBar' : 'belowBar', color: '#26c281', shape: cfg.direction === 'short' ? 'arrowDown' : 'arrowUp', text: '' });
        mk.push({ time: t.exitTime, position: cfg.direction === 'short' ? 'belowBar' : 'aboveBar', color: t.pnl >= 0 ? '#26c281' : '#f2546b', shape: 'circle', text: `${t.pnlPct >= 0 ? '+' : ''}${t.pnlPct.toFixed(1)}%` });
      }
      pc.setMarkers(mk);
      charts.push(pc);
      $('#btTrades', out).innerHTML = r.trades.length ? `<div class="tbl-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th>Entry</th><th class="n">Price</th><th>Exit</th><th class="n">Price</th><th class="n">Shares</th><th class="n">P/L</th><th class="n">%</th><th class="n">Bars</th><th>Reason</th></tr></thead><tbody>
        ${r.trades.map((t) => `<tr><td>${fmtT(t.entryTime, r.res)}</td><td class="n mono">${t.entryPrice.toFixed(2)}</td><td>${fmtT(t.exitTime, r.res)}</td><td class="n mono">${t.exitPrice.toFixed(2)}</td><td class="n mono">${+t.qty.toFixed(4)}</td>
          <td class="n mono ${t.pnl >= 0 ? 'up' : 'down'}">${money(t.pnl, true)}</td><td class="n mono ${t.pnl >= 0 ? 'up' : 'down'}">${pct(t.pnlPct)}</td><td class="n mono">${t.bars}</td><td>${esc(t.reason)}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">The entry rules never triggered in this period. Loosen a condition or widen the dates.</div>';
    }
    function verdict(s) {
      const parts = [];
      if (s.trades < 20) parts.push(`Only ${s.trades} trades, so this is too few to trust statistically.`);
      const beat = s.totalReturn - s.buyHoldReturn;
      parts.push(beat >= 0 ? `Beat buy & hold by ${beat.toFixed(1)} points.` : `Trailed buy & hold by ${(-beat).toFixed(1)} points.`);
      if (s.maxDrawdown > s.buyHoldMaxDrawdown + 1) parts.push(`It also had a smaller worst drawdown (${s.maxDrawdown.toFixed(1)}% vs ${s.buyHoldMaxDrawdown.toFixed(1)}%), which can matter more than raw return.`);
      if (s.profitFactor != null && s.profitFactor < 1) parts.push('Profit factor is below 1, so losers outweighed winners.');
      parts.push('Re-test on a different period and symbol before trusting it.');
      return parts.join(' ');
    }
    const fmtT = (t, res) => new Date(t * 1000).toLocaleString([], res === 'D' || res === 'W' ? { year: '2-digit', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const dedupe = (arr) => { const seen = new Set(); return arr.filter((p) => (seen.has(p.time) ? false : seen.add(p.time))); };
    const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const chartOpts = () => ({ autoSize: true, layout: { background: { type: 'solid', color: 'transparent' }, textColor: cssVar('--muted'), fontFamily: 'IBM Plex Mono, monospace', fontSize: 11 }, grid: { vertLines: { color: cssVar('--line') }, horzLines: { color: cssVar('--line') } }, rightPriceScale: { borderColor: cssVar('--line') }, timeScale: { borderColor: cssVar('--line') } });

    paintFields();
    loadSaved();
    if (arg && PRESETS[arg]) run();
    return { destroy() { for (const c of charts) c.destroy ? c.destroy() : c.remove(); } };
  }

  window.PD.views.backtest = viewBacktest;
  window.PD.backtestPresets = PRESETS;
})();
