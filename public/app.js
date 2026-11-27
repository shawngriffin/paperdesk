'use strict';
/* Paper Desk — single-page client (no build step). */

// ---------------- utilities ----------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
const nf2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ok = (x) => x != null && Number.isFinite(Number(x));
function money(x, sign = false) { if (!ok(x)) return '—'; return (x < 0 ? '-' : sign && x > 0 ? '+' : '') + '$' + nf2.format(Math.abs(x)); }
function px(x, sym) {
  if (!ok(x)) return '—';
  if (sym && parseOcc(sym)) return Number(x).toFixed(2);
  const a = Math.abs(x);
  const d = a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
function pct(x, sign = true) { if (!ok(x)) return '—'; return (sign && x > 0 ? '+' : '') + Number(x).toFixed(2) + '%'; }
function qtyf(x) { if (!ok(x)) return '—'; return Number.isInteger(x) ? x.toLocaleString() : String(+Number(x).toFixed(8)); }
const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
function when(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return new Date().toDateString() === d.toDateString()
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const OCC = /^([A-Z.]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;
function parseOcc(s) { const m = OCC.exec(s || ''); return m ? { underlying: m[1], expiry: `20${m[2]}-${m[3]}-${m[4]}`, right: m[5], strike: +m[6] / 1000 } : null; }
function describeOcc(s) { const o = parseOcc(s); if (!o) return s; const [y, mo, d] = o.expiry.split('-'); return `${o.underlying} ${mo}/${d}/${y.slice(2)} $${o.strike} ${o.right === 'C' ? 'Call' : 'Put'}`; }
const isCrypto = (s) => /^[A-Z0-9]{2,10}-USD$/.test(s);
const assetType = (s) => (parseOcc(s) ? 'option' : isCrypto(s) ? 'crypto' : 'stock');
const TYPE_LABEL = { market: 'Market', limit: 'Limit', stop: 'Stop', stop_limit: 'Stop limit', trailing_stop: 'Trailing stop' };

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api' + path, {
    method, credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 && !['/login', '/setup'].includes(path)) { showAuth(); throw new Error('Not signed in'); }
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error((data && data.error) || `HTTP ${r.status}`);
  return data;
}

function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.innerHTML = msg;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 6000);
}

function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }

// ---------------- state ----------------
const S = {
  pid: LS.get('pid', null),
  portfolios: [],
  summary: null,
  quotes: {},
  status: {},
  route: 'dashboard',
  symbol: LS.get('symbol', 'AAPL'),
  optSymbol: LS.get('optSymbol', 'SPY'),
  view: null,
};
const settings = () => (S.summary ? S.summary.portfolio.settings : {});
const positionOf = (sym) => (S.summary ? S.summary.positions.find((p) => p.symbol === sym) : null);

// ---------------- auth ----------------
let authMode = 'login';
async function boot() {
  document.documentElement.dataset.theme = LS.get('theme', 'dark');
  const a = await api('/auth').catch(() => ({ authed: false }));
  if (!a.authed) return showAuth(a.needsSetup);
  startApp();
}
function showAuth(setup = false) {
  authMode = setup ? 'setup' : 'login';
  $('#app').hidden = true;
  $('#auth').hidden = false;
  $('#authPw2').hidden = !setup;
  $('#authPw2').required = setup;
  $('#authMsg').textContent = setup ? 'First run: choose a password for this desk.' : 'Sign in to your trading desk.';
  $('#authBtn').textContent = setup ? 'Create password' : 'Sign in';
  $('#authPw').autocomplete = setup ? 'new-password' : 'current-password';
  setTimeout(() => $('#authPw').focus(), 50);
}
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#authErr').textContent = '';
  const pw = $('#authPw').value;
  try {
    if (authMode === 'setup') {
      if (pw !== $('#authPw2').value) throw new Error('Passwords do not match');
      await api('/setup', { method: 'POST', body: { password: pw } });
    } else {
      await api('/login', { method: 'POST', body: { password: pw } });
    }
    $('#authPw').value = ''; $('#authPw2').value = '';
    startApp();
  } catch (err) { $('#authErr').textContent = err.message; }
});

// ---------------- app shell ----------------
let started = false;
async function startApp() {
  $('#auth').hidden = true;
  $('#app').hidden = false;
  await loadPortfolios();
  await refreshSummary();
  if (!started) {
    started = true;
    window.addEventListener('hashchange', route);
    $('#pfSelect').addEventListener('change', (e) => switchPortfolio(Number(e.target.value)));
    connectStream();
    setInterval(tickRefresh, 4000);
    setInterval(refreshStatus, 15000);
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        e.preventDefault();
        if (S.route !== 'trade') location.hash = '#/trade';
        setTimeout(() => $('#srch') && $('#srch').focus(), 50);
      }
    });
  }
  refreshStatus();
  route();
}

async function loadPortfolios() {
  S.portfolios = await api('/portfolios');
  if (!S.portfolios.find((p) => p.id === S.pid)) S.pid = S.portfolios[0].id;
  LS.set('pid', S.pid);
  $('#pfSelect').innerHTML = S.portfolios.map((p) => `<option value="${p.id}" ${p.id === S.pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
}
async function switchPortfolio(id) {
  S.pid = id; LS.set('pid', id);
  await refreshSummary();
  route();
}

let refreshing = false;
async function refreshSummary() {
  if (refreshing) return;
  refreshing = true;
  try {
    S.summary = await api(`/portfolios/${S.pid}/summary`);
    renderTop();
  } catch (e) { if (e.message !== 'Not signed in') console.warn(e); } finally { refreshing = false; }
}
async function tickRefresh() {
  if (document.hidden || $('#app').hidden) return;
  await refreshSummary();
  if (S.view && S.view.update) S.view.update();
}
async function refreshStatus() {
  try { S.status = await api('/status'); renderPills(); } catch { /* ignore */ }
}

function renderTop() {
  const s = S.summary;
  if (!s) return;
  $('#topKpis').innerHTML = `
    <div class="kpi"><span class="l">Equity</span><span class="v">${money(s.equity)}</span></div>
    <div class="kpi"><span class="l">Day P/L</span><span class="v ${cls(s.dayPL)}">${money(s.dayPL, true)} <small>${pct(s.dayPLPct)}</small></span></div>
    <div class="kpi"><span class="l">Total P/L</span><span class="v ${cls(s.totalPL)}">${money(s.totalPL, true)} <small>${pct(s.totalPLPct)}</small></span></div>
    <div class="kpi"><span class="l">Buying power</span><span class="v ${s.bp < 0 ? 'down' : ''}">${money(s.bp)}</span></div>
    <div class="kpi"><span class="l">Cash</span><span class="v">${money(s.cash)}</span></div>`;
}
function renderPills() {
  const st = S.status;
  const sp = $('#sessionPill');
  const sessLabel = { regular: 'Market open', pre: 'Pre-market', post: 'After hours', closed: 'Market closed' }[st.session] || st.session;
  sp.textContent = st.hoursMode === 'always' ? 'Always open' : sessLabel;
  sp.className = 'pill ' + (st.session === 'regular' ? 'on' : st.session === 'closed' ? 'off' : 'warn');
  sp.title = st.hoursMode === 'always' ? 'MARKET_HOURS=always: orders fill any time' : (st.nextOpen ? 'Next open: ' + new Date(st.nextOpen).toLocaleString() : '');
  const dp = $('#dataPill');
  if (st.mode === 'live') {
    dp.textContent = st.wsConnected ? 'Finnhub live' : 'Finnhub REST';
    dp.className = 'pill ' + (st.wsConnected ? 'on' : 'warn');
    dp.title = `${st.apiCallsLastMinute}/${st.apiRateLimit} API calls in the last minute · ${st.wsSubscriptions} streaming symbols`;
  } else {
    dp.textContent = 'Simulated data';
    dp.className = 'pill warn';
    dp.title = 'No FINNHUB_API_KEY set — prices are a random walk';
  }
  $('#navFoot').innerHTML = st.mode === 'live'
    ? `<span>API ${st.apiCallsLastMinute}/${st.apiRateLimit} per min</span><span>${st.wsSubscriptions} streaming</span>${st.lastError && Date.now() - st.lastError.at < 120000 ? `<span class="down">${esc(st.lastError.message)}</span>` : ''}`
    : '<span>Simulated market</span>';
}

// ---------------- live stream ----------------
function connectStream() {
  const es = new EventSource('/api/stream');
  es.addEventListener('quotes', (e) => {
    for (const q of JSON.parse(e.data)) {
      const prev = S.quotes[q.symbol];
      S.quotes[q.symbol] = { ...prev, ...q };
      paintQuote(q, prev);
      if (S.view && S.view.onQuote) S.view.onQuote(q);
    }
  });
  es.addEventListener('fill', async (e) => {
    const d = JSON.parse(e.data);
    if (d.portfolio_id !== S.pid) return;
    if (d.expiration) toast(`<b>Option expired:</b> ${esc(describeOcc(d.symbol))}`);
    else if (d.order) {
      const o = d.order;
      const name = o.asset_type === 'option' ? describeOcc(o.symbol) : o.symbol;
      toast(`<b>Filled:</b> ${o.side === 'buy' ? 'Bought' : 'Sold'} ${qtyf(o.qty)} ${esc(name)} @ ${px(o.avg_fill_price, o.symbol)}${d.trade && d.trade.realized_pl != null ? ` · <span class="${cls(d.trade.realized_pl)}">${money(d.trade.realized_pl - d.trade.commission, true)}</span>` : ''}`, 'ok');
    }
    await refreshSummary();
    if (S.view && S.view.update) S.view.update();
  });
  es.addEventListener('reject', (e) => {
    const d = JSON.parse(e.data);
    if (d.portfolio_id === S.pid) toast(`<b>Order rejected:</b> ${esc(d.order.symbol)} — ${esc(d.order.reason)}`, 'bad');
  });
  es.addEventListener('alert', (e) => { const d = JSON.parse(e.data); toast(`🔔 <b>Alert:</b> ${esc(d.message)}`, 'ok'); if (S.route === 'alerts' && S.view.onOrders) S.view.onOrders(); });
  es.addEventListener('orders', debounce(() => { if (S.view && S.view.onOrders) S.view.onOrders(); }, 300));
  es.addEventListener('ping', (e) => { const d = JSON.parse(e.data); if (S.status.session !== d.session) refreshStatus(); });
}
function paintQuote(q, prev) {
  for (const el of $$(`[data-qp="${CSS.escape(q.symbol)}"]`)) {
    el.textContent = px(q.price);
    if (prev && prev.price !== q.price) {
      el.classList.remove('flash-up', 'flash-down');
      void el.offsetWidth;
      el.classList.add(q.price > prev.price ? 'flash-up' : 'flash-down');
    }
  }
  for (const el of $$(`[data-qc="${CSS.escape(q.symbol)}"]`)) {
    el.textContent = el.dataset.mode === 'full' ? `${q.change >= 0 ? '+' : ''}${px(q.change)} (${pct(q.changePct)})` : pct(q.changePct);
    el.className = el.className.replace(/\b(up|down)\b/g, '').trim() + ' ' + cls(q.change);
  }
}

// ---------------- router ----------------
const VIEWS = { dashboard: viewDashboard, trade: viewTrade, options: viewOptions, orders: viewOrders, journal: viewJournal, analytics: viewAnalytics, settings: viewSettings, learn: viewLearn, challenges: viewChallenges, alerts: viewAlerts };
function route() {
  const [name, arg] = location.hash.replace(/^#\/?/, '').split('/');
  const all = { ...VIEWS, ...PD.views };
  const v = all[name] ? name : 'dashboard';
  if (S.view && S.view.destroy) S.view.destroy();
  hideTip();
  S.route = v;
  $$('#navLinks a').forEach((a) => a.classList.toggle('active', a.dataset.route === v));
  const host = $('#view');
  host.innerHTML = '';
  // Each view gets a fresh container so late async callbacks from the previous view write into a detached node.
  const el = document.createElement('div');
  host.append(el);
  S.view = all[v](el, arg ? decodeURIComponent(arg) : null) || {};
  window.scrollTo(0, 0);
}
function goTrade(sym) {
  if (parseOcc(sym)) { const o = parseOcc(sym); location.hash = `#/options/${o.underlying}`; return; }
  location.hash = `#/trade/${encodeURIComponent(sym)}`;
}

// ---------------- charts ----------------
function chartBase(el, opts = {}) {
  const LC = window.LightweightCharts;
  const chart = LC.createChart(el, {
    autoSize: true,
    layout: { background: { type: 'solid', color: 'transparent' }, textColor: cssVar('--muted'), fontFamily: 'IBM Plex Mono, ui-monospace, monospace', fontSize: 11 },
    grid: { vertLines: { color: cssVar('--line') }, horzLines: { color: cssVar('--line') } },
    rightPriceScale: { borderColor: cssVar('--line') },
    timeScale: {
      borderColor: cssVar('--line'), timeVisible: true, secondsVisible: false,
      tickMarkFormatter: (t, type) => {
        const d = new Date(t * 1000);
        if (type <= 1) return d.toLocaleDateString([], { year: 'numeric', month: 'short' });
        if (type === 2) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      },
    },
    localization: { timeFormatter: (t) => new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) },
    crosshair: { mode: 0 },
    ...opts,
  });
  return chart;
}

function drawEquity(el, rows, { benchmark = true } = {}) {
  el.innerHTML = '';
  if (!rows.length) { el.innerHTML = '<div class="empty">No history yet.</div>'; return null; }
  const chart = chartBase(el);
  const seen = new Set();
  const pts = rows.map((r) => ({ ...r, time: Math.floor(r.ts / 1000) })).filter((r) => (seen.has(r.time) ? false : seen.add(r.time)));
  const eq = chart.addAreaSeries({
    lineColor: cssVar('--accent'), topColor: 'rgba(232,184,74,.28)', bottomColor: 'rgba(232,184,74,0)', lineWidth: 2,
    priceFormat: { type: 'custom', formatter: (v) => '$' + nf2.format(v) },
  });
  eq.setData(pts.map((r) => ({ time: r.time, value: r.equity })));
  if (benchmark) {
    const first = pts.find((r) => r.benchmark);
    if (first) {
      const b = chart.addLineSeries({ color: cssVar('--muted'), lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, title: 'SPY' });
      b.setData(pts.filter((r) => r.benchmark).map((r) => ({ time: r.time, value: (r.benchmark / first.benchmark) * first.equity })));
    }
  }
  chart.timeScale().fitContent();
  return chart;
}

// ---------------- shared tables ----------------
function positionsTable(rows, { actions = true } = {}) {
  if (!rows.length) return '<div class="empty">No open positions. Head to <a href="#/trade">Trade</a> to place your first order.</div>';
  return `<div class="tbl-wrap"><table><thead><tr>
    <th>Symbol</th><th class="n">Qty</th><th class="n">Avg cost</th><th class="n">Last</th><th class="n">Day</th>
    <th class="n">Mkt value</th><th class="n">Unrealized</th><th class="n">Weight</th>${actions ? '<th></th>' : ''}</tr></thead><tbody>
    ${rows.map((p) => {
      const isOpt = p.asset_type === 'option';
      return `<tr>
        <td><span class="sym" data-go="${esc(p.symbol)}">${esc(isOpt ? p.description : p.symbol)}</span>
          <span class="sub">${p.asset_type}${p.qty < 0 ? ' · short' : ''}${isOpt && ok(p.dte) ? ` · ${Math.max(0, p.dte).toFixed(1)} DTE · Δ ${(p.delta * Math.sign(p.qty)).toFixed(2)}` : ''}${p.stale ? ' · <span class="down">stale price</span>' : ''}${p.plan && p.plan.setup ? ` · ${esc(p.plan.setup)}` : ''}${p.plan && p.plan.strategy ? ` · ${esc(p.plan.strategy)}` : ''}</span></td>
        <td class="n ${p.qty < 0 ? 'down' : ''}">${qtyf(p.qty)}</td>
        <td class="n">${px(p.avg_cost, p.symbol)}</td>
        <td class="n" ${isOpt ? '' : `data-qp="${esc(p.symbol)}"`}>${px(p.price, p.symbol)}</td>
        <td class="n ${cls(p.dayChange)}">${p.dayChange == null ? '—' : money(p.dayChange, true)}</td>
        <td class="n">${money(p.mv)}</td>
        <td class="n ${cls(p.upl)}">${money(p.upl, true)}<span class="sub">${pct(p.uplPct)}${p.openR != null ? ` · ${p.openR >= 0 ? '+' : ''}${p.openR.toFixed(2)}R` : ''}</span></td>
        <td class="n">${p.weight.toFixed(1)}%</td>
        ${actions ? `<td class="n"><button class="btn sm" data-go="${esc(p.symbol)}">Trade</button> <button class="btn sm danger" data-close="${esc(p.symbol)}">Close</button></td>` : ''}
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

function ordersTable(rows, { actions = true, compact = false } = {}) {
  if (!rows.length) return '<div class="empty">No orders.</div>';
  return `<div class="tbl-wrap"><table><thead><tr>
    <th>Placed</th><th>Symbol</th><th>Side</th><th>Type</th><th class="n">Qty</th><th class="n">Price</th>${compact ? '' : '<th>TIF</th>'}<th>Status</th><th class="n">Fill</th>${actions ? '<th></th>' : ''}</tr></thead><tbody>
    ${rows.map((o) => {
      const prices = o.asset_type === 'combo' ? (o.limit_price != null ? `net ${o.limit_price >= 0 ? o.limit_price.toFixed(2) + ' db' : (-o.limit_price).toFixed(2) + ' cr'}` : 'MKT') : [o.limit_price != null ? `L ${px(o.limit_price, o.symbol)}` : '', o.stop_price != null ? `S ${px(o.stop_price, o.symbol)}` : '', o.trail_percent ? `trail ${o.trail_percent}%` : o.trail_amount ? `trail $${o.trail_amount}` : ''].filter(Boolean).join(' · ') || 'MKT';
      return `<tr>
        <td>${when(o.created_at)}</td>
        <td><span class="sym" data-go="${esc(o.symbol)}">${esc(o.asset_type === 'combo' ? `${o.strategy || 'Combo'} · ${o.symbol}` : o.description || o.symbol)}</span>${o.asset_type === 'combo' ? `<span class="sub">${(JSON.parse(o.legs || '[]')).map((l) => `${l.side === 'buy' ? '+' : '−'}${l.ratio} ${l.type === 'stock' ? 'shares' : describeOcc(l.symbol).replace(o.symbol + ' ', '')}`).join(', ')}</span>` : ''}${o.parent_id ? '<span class="sub">bracket exit</span>' : o.take_profit || o.stop_loss ? `<span class="sub">bracket TP ${px(o.take_profit)} / SL ${px(o.stop_loss)}</span>` : ''}${o.note && !o.parent_id ? `<span class="sub" title="${esc(o.note)}">📝 ${esc(o.note.slice(0, 40))}</span>` : ''}</td>
        <td><span class="tag ${o.side}">${o.side}</span></td>
        <td>${TYPE_LABEL[o.type]}${o.type === 'stop_limit' && o.triggered ? ' <span class="tag">triggered</span>' : ''}${o.extended ? ' <span class="tag">ext</span>' : ''}</td>
        <td class="n">${qtyf(o.qty)}</td>
        <td class="n">${prices}</td>
        ${compact ? '' : `<td>${o.tif.toUpperCase()}</td>`}
        <td><span class="tag ${o.status}">${o.status}</span>${o.reason && o.status !== 'filled' ? `<span class="sub" title="${esc(o.reason)}">${esc(o.reason.slice(0, 40))}</span>` : ''}</td>
        <td class="n">${o.avg_fill_price != null ? px(o.avg_fill_price, o.symbol) : '—'}${o.filled_at ? `<span class="sub">${when(o.filled_at)}</span>` : ''}</td>
        ${actions ? `<td class="n">${o.status === 'open' ? `<button class="btn sm" data-edit="${o.id}">Edit</button> <button class="btn sm danger" data-cancel="${o.id}">Cancel</button>` : ''}</td>` : ''}
      </tr>`;
    }).join('')}</tbody></table></div>`;
}

// Delegated actions used across views.
document.addEventListener('click', async (e) => {
  const go = e.target.closest('[data-go]');
  if (go) { goTrade(go.dataset.go); return; }
  const cancel = e.target.closest('[data-cancel]');
  if (cancel) {
    cancel.disabled = true;
    try { await api(`/orders/${cancel.dataset.cancel}`, { method: 'DELETE' }); toast('Order cancelled'); } catch (err) { toast(esc(err.message), 'bad'); }
    S.view && S.view.update && S.view.update();
    return;
  }
  const edit = e.target.closest('[data-edit]');
  if (edit) { editOrder(Number(edit.dataset.edit)); return; }
  const close = e.target.closest('[data-close]');
  if (close) {
    const sym = close.dataset.close;
    const p = positionOf(sym);
    const name = p && p.asset_type === 'option' ? describeOcc(sym) : sym;
    const okd = await confirmModal(`Close ${name}?`, `Sends a market order to ${p && p.qty > 0 ? 'sell' : 'buy'} ${p ? qtyf(Math.abs(p.qty)) : ''} ${name}. Open bracket exits for it are cancelled.`, 'Close position');
    if (!okd) return;
    try {
      const o = await api(`/portfolios/${S.pid}/close`, { method: 'POST', body: { symbol: sym } });
      if (o.status !== 'filled') toast(`Close order queued (${o.status}) — it fills when the market opens.`);
    } catch (err) { toast(esc(err.message), 'bad'); }
    await refreshSummary();
    S.view && S.view.update && S.view.update();
  }
});

// ---------------- modal helpers ----------------
function modal(html, onSubmit) {
  const dlg = $('#modal');
  const form = $('#modalForm');
  form.innerHTML = html;
  dlg.showModal();
  return new Promise((resolve) => {
    form.onsubmit = async (e) => {
      const btn = e.submitter;
      if (!btn || btn.value === 'cancel') { dlg.close(); resolve(null); return; }
      e.preventDefault();
      try {
        const r = onSubmit ? await onSubmit(form) : true;
        dlg.close(); resolve(r ?? true);
      } catch (err) { const er = $('.err', form); if (er) er.textContent = err.message; }
    };
    dlg.onclose = () => resolve(null);
  });
}
function confirmModal(title, body, okLabel = 'Confirm', danger = true) {
  return modal(`<h3>${esc(title)}</h3><p class="muted" style="margin:0">${esc(body)}</p>
    <div class="row" style="justify-content:flex-end"><button class="btn ghost" value="cancel">Cancel</button><button class="btn ${danger ? 'sell' : 'primary'}" value="ok">${esc(okLabel)}</button></div>`);
}
async function editOrder(id) {
  const orders = await api(`/portfolios/${S.pid}/orders?status=open`);
  const o = orders.find((x) => x.id === id);
  if (!o) return toast('Order is no longer open', 'bad');
  const field = (k, label) => (o[k] != null ? `<label class="f">${label}<input name="${k}" type="number" step="any" min="0" value="${o[k]}"></label>` : '');
  await modal(`<h3>Edit order #${o.id}</h3><div class="muted">${o.side.toUpperCase()} ${esc(o.description || o.symbol)} · ${TYPE_LABEL[o.type]}</div>
    <label class="f">Quantity<input name="qty" type="number" step="any" min="0" value="${o.qty}"></label>
    ${field('limit_price', 'Limit price')}${field('stop_price', o.type === 'trailing_stop' ? 'Current stop (auto)' : 'Stop price')}
    ${field('trail_percent', 'Trail %')}${field('trail_amount', 'Trail $')}
    <label class="f">Time in force<select name="tif"><option value="day" ${o.tif === 'day' ? 'selected' : ''}>Day</option><option value="gtc" ${o.tif === 'gtc' ? 'selected' : ''}>GTC</option></select></label>
    <div class="err"></div>
    <div class="row" style="justify-content:flex-end"><button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="ok">Save changes</button></div>`,
  async (form) => {
    const body = Object.fromEntries(new FormData(form));
    if (o.type === 'trailing_stop') delete body.stop_price;
    await api(`/orders/${o.id}`, { method: 'PATCH', body });
    toast('Order updated', 'ok');
  });
  S.view && S.view.update && S.view.update();
}

// ---------------- order ticket ----------------
function makeTicket(el, { onPlaced } = {}) {
  const t = { sym: null, type: 'stock', side: 'buy', q: null };
  el.innerHTML = `
    <div class="panel-h"><h2>Order ticket</h2><span class="mono muted" id="tkSym" style="font-size:12px"></span></div>
    <div id="tkGreeks" class="greeks" hidden></div>
    <div class="seg full side" id="tkSide"><button type="button" data-v="buy" class="on">Buy</button><button type="button" data-v="sell">Sell</button></div>
    <div class="grid2">
      <label class="f"><span id="tkQtyLbl">Shares</span><input id="tkQty" type="number" min="0" step="any" value="1" inputmode="decimal"></label>
      <label class="f">Order type<select id="tkType"></select></label>
    </div>
    <label class="f" id="tkUsdWrap">Amount (USD)<input id="tkUsd" type="number" min="0" step="any" inputmode="decimal" placeholder="Spend this many dollars"></label>
    <div class="grid2">
      <label class="f" data-for="limit">Limit price<input id="tkLimit" type="number" step="any" min="0" inputmode="decimal"></label>
      <label class="f" data-for="stop">Stop price<input id="tkStop" type="number" step="any" min="0" inputmode="decimal"></label>
      <label class="f" data-for="trail" style="grid-column:1/-1">Trail by
        <div class="row" style="flex-wrap:nowrap"><input id="tkTrail" type="number" step="any" min="0" value="2"><select id="tkTrailU" style="width:80px"><option value="pct">%</option><option value="amt">$</option></select></div></label>
    </div>
    <div class="grid2">
      <label class="f">Time in force<select id="tkTif"><option value="day">Day</option><option value="gtc">Good 'til canceled</option></select></label>
      <label class="chk" id="tkExtWrap" style="align-self:end;padding-bottom:9px"><input type="checkbox" id="tkExt"> Extended hours</label>
    </div>
    <details class="adv" id="tkBracketWrap"><summary>Bracket exit (take-profit / stop-loss)</summary>
      <div class="grid2"><label class="f">Take-profit<input id="tkTp" type="number" step="any" min="0"></label><label class="f">Stop-loss<input id="tkSl" type="number" step="any" min="0"></label></div></details>
    <details class="adv" id="tkPlanWrap" ${LS.get('planOpen', true) ? 'open' : ''}><summary>Trade plan &amp; position sizing</summary><div>
      <div class="grid2">
        <label class="f"><span data-tip="setup">Setup</span><input id="tkSetup" list="setupList" placeholder="e.g. Breakout"></label>
        <label class="f" data-plan="px"><span data-tip="position sizing">Risk % of equity</span><input id="tkRiskPct" type="number" step="0.1" min="0.05" value="${LS.get('riskPct', 1)}"></label>
        <label class="f" data-plan="px">Plan stop<input id="tkPlanStop" type="number" step="any" min="0"></label>
        <label class="f" data-plan="px">Plan target<input id="tkPlanTarget" type="number" step="any" min="0"></label>
      </div>
      <div class="row" data-plan="px"><button class="btn sm" type="button" id="tkSize">Size by risk</button><label class="chk" style="font-size:12px"><input type="checkbox" id="tkPlanBracket" ${LS.get('planBracket', true) ? 'checked' : ''}> Place stop &amp; target as bracket exits</label></div>
      <div class="plan-out" id="tkPlanOut"></div>
      <textarea id="tkNote" placeholder="Thesis: why this trade, and what would prove you wrong?"></textarea></div></details>
    <div class="est" id="tkEst"></div>
    <div class="effect" id="tkEffect"></div>
    <button class="btn buy" id="tkSubmit" type="button">Buy</button>
    <div class="err" id="tkErr"></div>`;

  const qty = $('#tkQty', el), type = $('#tkType', el), usd = $('#tkUsd', el);
  const ref = () => {
    if (!t.q) return null;
    if (t.type === 'option') return t.side === 'buy' ? t.q.ask : t.q.bid;
    return t.q.price;
  };
  const execRef = () => {
    const ot = type.value;
    const lim = Number($('#tkLimit', el).value);
    if ((ot === 'limit' || ot === 'stop_limit') && lim > 0) return lim;
    if (ot === 'stop' && Number($('#tkStop', el).value) > 0) return Number($('#tkStop', el).value);
    return ref();
  };

  function layout() {
    const ot = type.value;
    const show = (k, on) => { const n = $(`[data-for="${k}"]`, el); if (n) n.hidden = !on; };
    show('limit', ot === 'limit' || ot === 'stop_limit');
    show('stop', ot === 'stop' || ot === 'stop_limit');
    show('trail', ot === 'trailing_stop');
    $('#tkExtWrap', el).hidden = !(t.type === 'stock' && (ot === 'limit' || ot === 'stop_limit'));
    $('#tkBracketWrap', el).hidden = t.type === 'option' || !(ot === 'market' || ot === 'limit');
    $$('[data-plan="px"]', el).forEach((n) => { n.hidden = t.type === 'option'; });
    const fractional = t.type === 'crypto' || (t.type === 'stock' && settings().allow_fractional);
    $('#tkUsdWrap', el).hidden = !fractional;
    qty.step = fractional ? 'any' : '1';
    $('#tkQtyLbl', el).textContent = t.type === 'option' ? 'Contracts' : t.type === 'crypto' ? 'Units' : 'Shares';
    $$('#tkSide button', el).forEach((b) => b.classList.toggle('on', b.dataset.v === t.side));
    const sub = $('#tkSubmit', el);
    sub.className = 'btn ' + (t.side === 'buy' ? 'buy' : 'sell');
    sub.textContent = `${t.side === 'buy' ? 'Buy' : 'Sell'} ${t.sym ? (t.type === 'option' ? 'contract' + (Number(qty.value) === 1 ? '' : 's') : t.sym) : ''}`;
    estimate();
  }

  function estimate() {
    const s = settings();
    const n = Number(qty.value) || 0;
    const p = execRef();
    const k = t.type === 'option' ? 100 : 1;
    const notional = p ? n * p * k : null;
    const comm = t.type === 'option' ? (s.commission_per_contract || 0) * n : t.type === 'crypto' ? (notional || 0) * (s.crypto_fee_bps || 0) / 1e4 : (s.commission_per_trade || 0);
    const pos = positionOf(t.sym);
    const cur = pos ? pos.qty : 0;
    const next = cur + (t.side === 'buy' ? n : -n);
    let effect = '';
    if (n > 0 && t.sym) {
      const unit = t.type === 'option' ? 'contract(s)' : t.type === 'crypto' ? '' : 'share(s)';
      if (cur === 0) effect = t.side === 'buy' ? `Opens a long position` : `Opens a short position`;
      else if (Math.sign(cur) === Math.sign(next) || next === 0) {
        effect = Math.abs(next) > Math.abs(cur) ? `Adds to your ${cur > 0 ? 'long' : 'short'} (${qtyf(cur)} → ${qtyf(next)})` : `Closes ${qtyf(Math.abs(cur - next))} of ${qtyf(Math.abs(cur))} ${unit}`;
      } else effect = `Closes ${qtyf(Math.abs(cur))} and flips to ${next > 0 ? 'long' : 'short'} ${qtyf(Math.abs(next))}`;
      if (t.type === 'option') {
        const o = parseOcc(t.sym);
        if (next < 0 && Math.abs(next) > Math.abs(Math.min(cur, 0))) effect += o.right === 'C' ? ' · covered call (needs 100 shares/contract)' : ` · cash-secured put (reserves ${money(o.strike * 100 * Math.abs(next))})`;
      }
    }
    $('#tkEffect', el).textContent = effect;
    const rows = [
      [t.type === 'option' ? (t.side === 'buy' ? 'Ask' : 'Bid') : 'Last price', p ? px(ref(), t.sym) : '—'],
      [t.side === 'buy' ? 'Est. cost' : 'Est. proceeds', notional != null ? money(notional) : '—'],
      ['Commission / fees', money(comm)],
      ['Buying power', S.summary ? money(S.summary.bp) : '—'],
    ];
    if (t.type === 'option' && t.q) {
      const be = t.q.right === 'C' ? t.q.strike + (p || 0) : t.q.strike - (p || 0);
      rows.splice(2, 0, ['Breakeven at expiry', px(be)]);
      if (t.side === 'buy') rows.splice(3, 0, ['Max loss', money(notional + comm)]);
    }
    if (type.value === 'market' && t.type !== 'option' && s.slippage_bps) rows.push(['Simulated slippage', `${s.slippage_bps} bps`]);
    $('#tkEst', el).innerHTML = rows.map(([a, b]) => `<div><span class="muted">${a}</span><span>${b}</span></div>`).join('');
    // Trade-plan readout: risk in $, % of equity and reward:risk.
    const stopV = Number($('#tkPlanStop', el).value), tgtV = Number($('#tkPlanTarget', el).value);
    const out = $('#tkPlanOut', el);
    if (t.type === 'option') {
      out.innerHTML = t.side === 'buy' && notional ? `Max risk is the premium: <b>${money(notional)}</b>${S.summary ? ` (${((notional / S.summary.equity) * 100).toFixed(2)}% of equity)` : ''}.` : '';
    } else if (stopV > 0 && p) {
      const rpu = Math.abs(p - stopV);
      const risk = rpu * n;
      const eq = S.summary ? S.summary.equity : null;
      const wrong = t.side === 'buy' ? stopV >= p : stopV <= p;
      const rr = tgtV > 0 ? Math.abs(tgtV - p) / rpu : null;
      out.innerHTML = wrong ? `<span class="down">Stop should be ${t.side === 'buy' ? 'below' : 'above'} the entry for a ${t.side === 'buy' ? 'long' : 'short'}.</span>`
        : `Risking <b>${money(risk)}</b>${eq ? ` = <b class="${risk / eq > 0.02 ? 'down' : ''}">${((risk / eq) * 100).toFixed(2)}%</b> of equity` : ''} (1R = ${money(rpu)}/${t.type === 'crypto' ? 'unit' : 'share'})${rr != null ? ` · reward:risk <b class="${rr >= 2 ? 'up' : rr < 1 ? 'down' : ''}">${rr.toFixed(2)}R</b>` : ''}`;
    } else out.innerHTML = '<span class="faint">Add a stop to see your risk in dollars and size the position.</span>';
  }

  $('#tkSide', el).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { t.side = b.dataset.v; layout(); } });
  type.addEventListener('change', () => {
    const p = ref();
    if (p) {
      const dec = p >= 1 ? 2 : 6;
      if (!$('#tkLimit', el).value) $('#tkLimit', el).value = p.toFixed(dec);
      if (!$('#tkStop', el).value) $('#tkStop', el).value = p.toFixed(dec);
    }
    layout();
  });
  qty.addEventListener('input', () => { const p = execRef(); if (p && !$('#tkUsdWrap', el).hidden) usd.value = (Number(qty.value) * p).toFixed(2); layout(); });
  usd.addEventListener('input', () => { const p = execRef(); if (p) qty.value = +(Number(usd.value) / p).toFixed(8); estimate(); });
  $$('input, select', el).forEach((i) => i.addEventListener('input', estimate));
  $('#tkPlanWrap', el).addEventListener('toggle', (e) => LS.set('planOpen', e.target.open));
  $('#tkRiskPct', el).addEventListener('change', (e) => LS.set('riskPct', Number(e.target.value) || 1));
  $('#tkPlanBracket', el).addEventListener('change', (e) => LS.set('planBracket', e.target.checked));
  $('#tkSize', el).addEventListener('click', () => {
    const p = execRef(), stopV = Number($('#tkPlanStop', el).value);
    if (!p || !(stopV > 0) || stopV === p) { $('#tkErr', el).textContent = 'Enter a plan stop first, then size by risk.'; return; }
    const eq = S.summary ? S.summary.equity : 0;
    const riskD = (eq * (Number($('#tkRiskPct', el).value) || 1)) / 100;
    let n = riskD / Math.abs(p - stopV);
    const frac = t.type === 'crypto' || settings().allow_fractional;
    n = frac ? +n.toFixed(6) : Math.floor(n);
    const maxAff = S.summary ? S.summary.bp / p : n;
    if (t.side === 'buy' && n > maxAff) n = frac ? +maxAff.toFixed(6) : Math.floor(maxAff);
    qty.value = Math.max(frac ? 0 : 1, n);
    $('#tkErr', el).textContent = '';
    layout();
  });

  $('#tkSubmit', el).addEventListener('click', async () => {
    const err = $('#tkErr', el);
    err.textContent = '';
    if (!t.sym) { err.textContent = 'Choose a symbol first'; return; }
    const ot = type.value;
    const body = {
      symbol: t.sym, side: t.side, qty: Number(qty.value), type: ot, tif: $('#tkTif', el).value,
      extended: $('#tkExt', el).checked && !$('#tkExtWrap', el).hidden,
      note: $('#tkNote', el).value || undefined,
    };
    const setup = $('#tkSetup', el).value.trim(), pStop = $('#tkPlanStop', el).value, pTgt = $('#tkPlanTarget', el).value;
    if (setup || pStop || pTgt || body.note) {
      body.plan = { setup: setup || null, thesis: body.note || null, stop: t.type === 'option' ? null : pStop || null, target: t.type === 'option' ? null : pTgt || null, bracket: $('#tkPlanBracket', el).checked && !$('#tkBracketWrap', el).hidden };
      if (setup) rememberSetup(setup);
    }
    if (ot === 'limit' || ot === 'stop_limit') body.limit_price = $('#tkLimit', el).value;
    if (ot === 'stop' || ot === 'stop_limit') body.stop_price = $('#tkStop', el).value;
    if (ot === 'trailing_stop') body[$('#tkTrailU', el).value === 'pct' ? 'trail_percent' : 'trail_amount'] = $('#tkTrail', el).value;
    if (!$('#tkBracketWrap', el).hidden && $('#tkBracketWrap', el).open) { body.take_profit = $('#tkTp', el).value || undefined; body.stop_loss = $('#tkSl', el).value || undefined; }
    const btn = $('#tkSubmit', el);
    btn.disabled = true;
    try {
      const o = await api(`/portfolios/${S.pid}/orders`, { method: 'POST', body });
      const name = t.type === 'option' ? describeOcc(o.symbol) : o.symbol;
      if (o.status === 'filled') { /* the fill toast arrives over the stream */ }
      else if (o.status === 'open') toast(`<b>Order working:</b> ${o.side} ${qtyf(o.qty)} ${esc(name)} · ${TYPE_LABEL[o.type]}${S.status.session !== 'regular' && o.asset_type !== 'crypto' ? ' · waits for market hours' : ''}`);
      else toast(`Order ${o.status}: ${esc(o.reason || '')}`, 'bad');
      $('#tkNote', el).value = '';
      $('#tkTp', el).value = ''; $('#tkSl', el).value = '';
      $('#tkPlanStop', el).value = ''; $('#tkPlanTarget', el).value = '';
      await refreshSummary();
      onPlaced && onPlaced(o);
    } catch (e2) { err.textContent = e2.message; } finally { btn.disabled = false; }
  });

  return {
    set(sym, q, opts = {}) {
      const changed = sym !== t.sym;
      t.sym = sym; t.type = assetType(sym); t.q = q;
      if (opts.side) t.side = opts.side;
      $('#tkSym', el).textContent = t.type === 'option' ? describeOcc(sym) : sym;
      const types = t.type === 'option' ? ['market', 'limit'] : ['market', 'limit', 'stop', 'stop_limit', 'trailing_stop'];
      if (changed) {
        type.innerHTML = types.map((x) => `<option value="${x}">${TYPE_LABEL[x]}</option>`).join('');
        $('#tkLimit', el).value = ''; $('#tkStop', el).value = ''; usd.value = '';
        qty.value = t.type === 'crypto' ? (q && q.price > 1000 ? '0.01' : '1') : '1';
        $('#tkTif', el).value = t.type === 'crypto' ? 'gtc' : 'day';
      }
      if (opts.limit != null) { type.value = 'limit'; $('#tkLimit', el).value = opts.limit; }
      if (opts.qty != null) qty.value = opts.qty;
      if (opts.stop != null) { $('#tkPlanStop', el).value = opts.stop; $('#tkPlanWrap', el).open = true; }
      this.greeks();
      layout();
    },
    quote(q) { t.q = q; this.greeks(); estimate(); },
    greeks() {
      const g = $('#tkGreeks', el);
      if (t.type !== 'option' || !t.q) { g.hidden = true; return; }
      g.hidden = false;
      g.innerHTML = [['Delta', t.q.delta?.toFixed(3)], ['Gamma', t.q.gamma?.toFixed(4)], ['Theta', t.q.theta?.toFixed(3)], ['Vega', t.q.vega?.toFixed(3)], ['IV', pct(t.q.iv * 100, false)], ['DTE', t.q.dte?.toFixed(1)], ['Bid', px(t.q.bid, t.sym)], ['Ask', px(t.q.ask, t.sym)]]
        .map(([l, v]) => `<div><div class="l">${l}</div><div class="v">${v ?? '—'}</div></div>`).join('');
    },
    refresh: estimate,
    get symbol() { return t.sym; },
  };
}

// ---------------- Dashboard ----------------
function viewDashboard(el) {
  let range = LS.get('eqRange', 0);
  let chart = null;
  el.innerHTML = `<div class="stack">
    <div id="dashAlert"></div>
    <div class="cards" id="dashCards"></div>
    <div class="panel"><div class="panel-h"><h2>Equity vs SPY</h2>
      <div class="seg" id="eqRange">${[[1, '1D'], [7, '1W'], [30, '1M'], [90, '3M'], [0, 'All']].map(([d, l]) => `<button data-d="${d}" class="${d === range ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="chart" id="eqChart"></div></div>
    <div class="panel"><div class="panel-h"><h2>Positions</h2><span class="muted" id="posCount"></span></div><div id="dashPos"></div></div>
    <div class="panel" id="greeksPanel" hidden><div class="panel-h"><h2>Portfolio Greeks</h2><a href="#/learn/greeks">What are these? →</a></div><div id="dashGreeks"></div></div>
    <div class="two">
      <div class="panel"><div class="panel-h"><h2>Working orders</h2><a href="#/orders">All orders →</a></div><div id="dashOrders"></div></div>
      <div class="panel"><div class="panel-h"><h2>Recent activity</h2><a href="#/journal">Journal →</a></div><div id="dashFills"></div></div>
    </div></div>`;
  $('#eqRange', el).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    range = Number(b.dataset.d); LS.set('eqRange', range);
    $$('#eqRange button', el).forEach((x) => x.classList.toggle('on', x === b));
    loadEquity();
  });
  async function loadEquity() {
    const rows = await api(`/portfolios/${S.pid}/equity?days=${range}`);
    if (chart) chart.remove();
    chart = drawEquity($('#eqChart', el), rows);
  }
  function cards() {
    const s = S.summary; if (!s) return;
    $('#dashAlert', el).innerHTML = s.marginCall ? `<div class="alert">Buying power is negative (${money(s.bp)}). Your short positions need more collateral — cover some shorts or add cash in Settings.</div>` : '';
    const card = (l, v, sub = '', c = '') => `<div class="card"><div class="l">${l}</div><div class="v ${c}">${v}</div><div class="s">${sub}</div></div>`;
    $('#dashCards', el).innerHTML = [
      card('Account equity', money(s.equity), `started ${money(s.portfolio.starting_cash)}`),
      card('Today', money(s.dayPL, true), pct(s.dayPLPct), cls(s.dayPL)),
      card('All-time', money(s.totalPL, true), pct(s.totalPLPct), cls(s.totalPL)),
      card('Unrealized', money(s.unrealized, true), `${s.positions.length} position${s.positions.length === 1 ? '' : 's'}`, cls(s.unrealized)),
      card('Buying power', money(s.bp), s.optionReserve || s.shortRequirement ? `collateral ${money(s.optionReserve + s.shortRequirement)}` : 'cash account', s.bp < 0 ? 'down' : ''),
      card('Cash', money(s.cash), `long ${money(s.longMV)} · opt ${money(s.optMV)}`),
    ].join('');
    $('#dashPos', el).innerHTML = positionsTable(s.positions);
    const hasOpt = s.positions.some((p) => p.asset_type === 'option');
    $('#greeksPanel', el).hidden = !hasOpt;
    if (hasOpt) {
      $('#dashGreeks', el).innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>Underlying</th><th class="n" data-tip="delta">Delta (shares)</th><th class="n">$ Delta</th><th class="n" data-tip="gamma">Gamma</th><th class="n" data-tip="theta">Theta $/day</th><th class="n" data-tip="vega">Vega $/IV pt</th><th class="n" data-tip="collateral">Collateral</th><th></th></tr></thead><tbody>
        ${s.greeks.map((g) => `<tr><td><b>${esc(g.underlying)}</b></td><td class="n mono ${cls(g.delta)}">${g.delta.toFixed(1)}</td><td class="n mono">${money(g.dollarDelta)}</td><td class="n mono">${g.gamma.toFixed(2)}</td><td class="n mono ${cls(g.theta)}">${money(g.theta, true)}</td><td class="n mono">${money(g.vega, true)}</td><td class="n mono">${money((s.reserveByUnderlying || {})[g.underlying] || 0)}</td><td class="n"><a class="btn sm" href="#/builder/${encodeURIComponent(g.underlying)}">Analyze</a></td></tr>`).join('')}
        <tr><td><b>Total</b></td><td></td><td class="n mono"><b>${money(s.greekTotals.dollarDelta)}</b></td><td></td><td class="n mono ${cls(s.greekTotals.theta)}"><b>${money(s.greekTotals.theta, true)}</b></td><td class="n mono"><b>${money(s.greekTotals.vega, true)}</b></td><td></td><td></td></tr></tbody></table></div>`;
    }
    const ch = s.portfolio.challenge;
    $('#dashAlert', el).innerHTML += ch ? `<div class="info">🏁 This portfolio is the <b>${esc(ch.title)}</b> challenge (${ch.status || 'active'}). <a href="#/challenges">Check progress →</a></div>` : '';
    $('#posCount', el).textContent = s.positions.length ? `${s.positions.length} open` : '';
  }
  async function lists() {
    const [orders, trades] = await Promise.all([api(`/portfolios/${S.pid}/orders?status=open&limit=20`), api(`/portfolios/${S.pid}/trades?limit=8`)]);
    $('#dashOrders', el).innerHTML = ordersTable(orders, { compact: true });
    $('#dashFills', el).innerHTML = trades.length ? `<div class="tbl-wrap"><table><thead><tr><th>Time</th><th>Activity</th><th class="n">Price</th><th class="n">P/L</th></tr></thead><tbody>
      ${trades.map((t) => `<tr><td>${when(t.ts)}</td><td>${t.kind === 'cash' ? `<span class="tag">${t.side}</span> ${money(t.qty)}` : `<span class="tag ${t.side}">${t.kind === 'expiration' ? 'expired' : t.side}</span> ${qtyf(t.qty)} <span class="sym" data-go="${esc(t.symbol)}">${esc(t.description || t.symbol)}</span>`}</td>
        <td class="n">${t.kind === 'cash' ? '' : px(t.price, t.symbol)}</td><td class="n ${cls(t.realized_pl)}">${t.realized_pl != null ? money(t.realized_pl - t.commission, true) : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No trades yet.</div>';
  }
  cards(); loadEquity(); lists();
  let n = 0;
  return {
    update() { cards(); lists(); if (++n % 15 === 0) loadEquity(); },
    onOrders: lists,
    destroy() { if (chart) chart.remove(); },
  };
}

// ---------------- Trade ----------------
function viewTrade(el, arg) {
  if (arg) S.symbol = arg.toUpperCase();
  LS.set('symbol', S.symbol);
  let tf = LS.get('tf2', '5');
  const TF = [['1', 1, '1D'], ['5', 5, '5D'], ['15', 10, '10D'], ['60', 30, '1M'], ['D', 180, '6M'], ['D', 365, '1Y'], ['W', 1825, '5Y']];
  let tfIdx = Math.max(0, TF.findIndex((x) => `${x[0]}|${x[1]}` === tf));
  let ac = null, watch = [], lastBar = null;
  el.innerHTML = `<div class="trade-grid">
    <section class="panel">
      <div class="search"><input id="srch" placeholder="Search symbol or company  ( / )" autocomplete="off" spellcheck="false"><div class="search-results" id="srchRes" hidden></div></div>
      <div class="panel-h" style="margin:14px 0 0"><h2>Watchlist</h2></div>
      <div class="watch" id="watch"></div>
    </section>
    <section class="stack">
      <div class="panel">
        <div class="panel-h"><div class="quote-h" id="qh"></div>
          <div class="row"><button class="btn sm ghost" id="wlToggle"></button><button class="btn sm ghost" id="alertBtn" title="Price alert">🔔 Alert</button>
            <div class="seg" id="tf">${TF.map((x, i) => `<button data-i="${i}" class="${i === tfIdx ? 'on' : ''}">${x[2]}</button>`).join('')}</div></div></div>
        <div id="pchart"></div>
        <div class="faint" id="chartNote" style="font-size:11px;margin-top:6px"></div>
      </div>
      <div class="panel"><div class="panel-h"><h2>Your position</h2><div class="row" id="posActions"></div></div><div id="posBox"></div></div>
      <div class="panel"><div class="panel-h"><h2>Orders for <span id="ooSym"></span></h2></div><div id="symOrders"></div></div>
    </section>
    <section class="panel ticket-col"><div class="ticket" id="ticket"></div></section>
  </div>`;
  const ticket = makeTicket($('#ticket', el), { onPlaced: () => { symOrders(); posBox(); loadMarkers(); } });
  ac = new AdvancedChart($('#pchart', el), { symbol: S.symbol, storeKey: 'chartInds', height: 400 });
  ac.loadDrawings();

  // search
  const srch = $('#srch', el), res = $('#srchRes', el);
  let results = [];
  const doSearch = debounce(async () => {
    const q = srch.value.trim();
    if (!q) { res.hidden = true; return; }
    try { results = await api('/search?q=' + encodeURIComponent(q)); } catch { results = []; }
    res.innerHTML = results.length ? results.map((r, i) => `<div data-s="${esc(r.symbol)}" class="${i === 0 ? 'hl' : ''}"><b>${esc(r.symbol)}</b><small>${esc(r.name || '')} · ${esc(r.type || '')}</small></div>`).join('') : '<div class="muted">No matches — press Enter to try it anyway</div>';
    res.hidden = false;
  }, 220);
  srch.addEventListener('input', doSearch);
  srch.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const typed = srch.value.trim().toUpperCase(); const s = results[0] && typed !== results[0].symbol && !typed.includes('-') && !results.some((r) => r.symbol === typed) ? results[0].symbol : typed; if (s) pick(s); }
    if (e.key === 'Escape') { res.hidden = true; srch.blur(); }
  });
  res.addEventListener('mousedown', (e) => { const d = e.target.closest('[data-s]'); if (d) pick(d.dataset.s); });
  srch.addEventListener('blur', () => setTimeout(() => (res.hidden = true), 150));
  function pick(sym) { srch.value = ''; res.hidden = true; location.hash = `#/trade/${encodeURIComponent(sym)}`; }

  // watchlist
  async function loadWatch() {
    watch = await api('/watchlist');
    const qs = watch.length ? await api('/quotes?symbols=' + watch.map((w) => w.symbol).join(',')) : {};
    Object.assign(S.quotes, qs);
    $('#watch', el).innerHTML = watch.map((w) => {
      const q = qs[w.symbol] || {};
      return `<div class="watch-row ${w.symbol === S.symbol ? 'sel' : ''}" data-w="${esc(w.symbol)}">
        <b>${esc(w.symbol)}</b><span class="p" data-qp="${esc(w.symbol)}">${px(q.price)}</span>
        <span class="nm">${esc(w.name || q.name || '')}</span><span class="c ${cls(q.change)}" data-qc="${esc(w.symbol)}">${pct(q.changePct)}</span>
        <button class="x" data-unwatch="${esc(w.symbol)}" title="Remove">×</button></div>`;
    }).join('') || '<div class="empty">Search a symbol and press ☆ to watch it.</div>';
    $('#wlToggle', el).textContent = watch.some((w) => w.symbol === S.symbol) ? '★ Watching' : '☆ Watch';
  }
  $('#watch', el).addEventListener('click', async (e) => {
    const x = e.target.closest('[data-unwatch]');
    if (x) { e.stopPropagation(); await api('/watchlist/' + encodeURIComponent(x.dataset.unwatch), { method: 'DELETE' }); loadWatch(); return; }
    const r = e.target.closest('[data-w]');
    if (r) location.hash = `#/trade/${encodeURIComponent(r.dataset.w)}`;
  });
  $('#wlToggle', el).addEventListener('click', async () => {
    try {
      if (watch.some((w) => w.symbol === S.symbol)) await api('/watchlist/' + encodeURIComponent(S.symbol), { method: 'DELETE' });
      else await api('/watchlist', { method: 'POST', body: { symbol: S.symbol } });
      loadWatch();
    } catch (e) { toast(esc(e.message), 'bad'); }
  });
  $('#alertBtn', el).addEventListener('click', () => newAlert(S.symbol, S.quotes[S.symbol] && S.quotes[S.symbol].price));

  function header(q) {
    $('#qh', el).innerHTML = q ? `<span class="s">${esc(S.symbol)}</span><span class="p" data-qp="${esc(S.symbol)}">${px(q.price)}</span>
      <span class="c ${cls(q.change)}" data-qc="${esc(S.symbol)}" data-mode="full">${q.change >= 0 ? '+' : ''}${px(q.change)} (${pct(q.changePct)})</span>
      <span class="muted">${esc(q.name || '')}${assetType(S.symbol) === 'crypto' ? ' · 24/7' : ''}</span>
      ${assetType(S.symbol) === 'stock' ? `<a href="#/options/${encodeURIComponent(S.symbol)}" class="btn sm ghost">Chain →</a><a href="#/builder/${encodeURIComponent(S.symbol)}" class="btn sm ghost">Strategies →</a>` : ''}`
      : `<span class="s">${esc(S.symbol)}</span><span class="muted">Loading…</span>`;
  }
  async function loadQuote() {
    try {
      const q = await api('/quote/' + encodeURIComponent(S.symbol));
      S.quotes[S.symbol] = q;
      header(q);
      ticket.set(S.symbol, q);
    } catch (e) {
      $('#qh', el).innerHTML = `<span class="s">${esc(S.symbol)}</span><span class="down">${esc(e.message)}</span>`;
    }
  }
  async function loadChart() {
    const [r, days] = TF[tfIdx];
    const d = await api(`/bars/${encodeURIComponent(S.symbol)}?res=${r}&days=${days}`).catch(() => ({ bars: [] }));
    ac.setData(d.bars);
    lastBar = d.bars[d.bars.length - 1] || null;
    loadMarkers();
    $('#chartNote', el).textContent = d.source === 'alpaca' ? `History from Alpaca · ${d.bars.length} bars`
      : d.source === 'recorded' ? `History recorded by your server while it runs (${d.bars.length} bars). Add Alpaca keys for full history.`
      : d.source === 'finnhub' ? 'Candles from Finnhub' : `${d.bars.length} simulated bars`;
  }
  async function loadMarkers() {
    try {
      const trades = await api(`/portfolios/${S.pid}/trades?limit=1000`);
      ac.setMarkers(trades.filter((t) => t.symbol === S.symbol && t.kind === 'fill').map((t) => ({
        time: Math.floor(t.ts / 1000), position: t.side === 'buy' ? 'belowBar' : 'aboveBar', color: t.side === 'buy' ? '#26c281' : '#f2546b',
        shape: t.side === 'buy' ? 'arrowUp' : 'arrowDown', text: `${t.side === 'buy' ? 'B' : 'S'} ${qtyf(t.qty)}${t.r_multiple != null ? ` ${t.r_multiple >= 0 ? '+' : ''}${t.r_multiple.toFixed(1)}R` : ''}`,
      })));
    } catch { /* ignore */ }
  }
  $('#tf', el).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    tfIdx = Number(b.dataset.i); LS.set('tf2', `${TF[tfIdx][0]}|${TF[tfIdx][1]}`);
    $$('#tf button', el).forEach((x) => x.classList.toggle('on', x === b));
    loadChart();
  });

  function posBox() {
    const p = positionOf(S.symbol);
    $('#posActions', el).innerHTML = p ? `<button class="btn sm danger" data-close="${esc(S.symbol)}">Close position</button>` : '';
    const related = S.summary ? S.summary.positions.filter((x) => x.asset_type === 'option' && x.underlying === S.symbol) : [];
    const plan = p && p.plan;
    $('#posBox', el).innerHTML = (p ? `<div class="pos-box">
      <div><span class="l">Quantity</span><span class="v ${p.qty < 0 ? 'down' : ''}">${qtyf(p.qty)}${p.qty < 0 ? ' short' : ''}</span></div>
      <div><span class="l">Avg cost</span><span class="v">${px(p.avg_cost)}</span></div>
      <div><span class="l">Market value</span><span class="v">${money(p.mv)}</span></div>
      <div><span class="l">Unrealized</span><span class="v ${cls(p.upl)}">${money(p.upl, true)} <small>${pct(p.uplPct)}</small></span></div>
      <div><span class="l">Today</span><span class="v ${cls(p.dayChange)}">${p.dayChange == null ? '—' : money(p.dayChange, true)}</span></div>
      ${p.openR != null ? `<div><span class="l" data-tip="r-multiple">Open R</span><span class="v ${cls(p.openR)}">${p.openR >= 0 ? '+' : ''}${p.openR.toFixed(2)}R</span></div>` : `<div><span class="l">Weight</span><span class="v">${p.weight.toFixed(1)}%</span></div>`}</div>
      ${plan && (plan.setup || plan.stop || plan.thesis) ? `<div class="plan-card"><b>Plan:</b> ${esc(plan.setup || 'No setup name')}${plan.stop ? ` · stop ${px(plan.stop)}` : ''}${plan.target ? ` · target ${px(plan.target)}` : ''}${plan.rr ? ` · ${plan.rr.toFixed(1)}R planned` : ''}${plan.thesis ? `<div class="muted">${esc(plan.thesis)}</div>` : ''}</div>` : ''}`
      : `<div class="muted">No position in ${esc(S.symbol)}.</div>`)
      + (related.length ? `<div style="margin-top:12px">${positionsTable(related)}</div>` : '');
  }
  async function symOrders() {
    $('#ooSym', el).textContent = S.symbol;
    const all = await api(`/portfolios/${S.pid}/orders?limit=200`);
    const mine = all.filter((o) => o.symbol === S.symbol).slice(0, 12);
    $('#symOrders', el).innerHTML = ordersTable(mine, { compact: true });
  }

  header(S.quotes[S.symbol]);
  loadWatch(); loadQuote(); loadChart(); posBox(); symOrders();

  return {
    update() { posBox(); ticket.refresh(); },
    onOrders: () => { symOrders(); loadMarkers(); },
    onQuote(q) {
      if (q.symbol !== S.symbol) return;
      ticket.quote({ ...S.quotes[S.symbol] });
      if (!lastBar) return;
      const [r] = TF[tfIdx];
      const t = Math.floor(q.ts / 1000);
      const size = r === 'D' || r === 'W' ? 0 : Number(r) * 60;
      const bucket = size ? Math.floor(t / size) * size : lastBar.time;
      if (bucket > lastBar.time) lastBar = { time: bucket, open: lastBar.close, high: Math.max(lastBar.close, q.price), low: Math.min(lastBar.close, q.price), close: q.price, volume: 0 };
      else lastBar = { ...lastBar, high: Math.max(lastBar.high, q.price), low: Math.min(lastBar.low, q.price), close: q.price };
      ac.update(lastBar);
    },
    destroy() { ac.destroy(); },
  };
}

// ---------------- Options ----------------
function viewOptions(el, arg) {
  if (arg) S.optSymbol = arg.toUpperCase();
  LS.set('optSymbol', S.optSymbol);
  let exp = null, data = null, near = LS.get('optNear', true), selected = null;
  el.innerHTML = `<div class="opt-grid">
    <section class="panel stack" style="gap:12px">
      <div class="panel-h" style="margin:0">
        <form class="row" id="optForm"><input id="optSym" value="${esc(S.optSymbol)}" style="width:110px;text-transform:uppercase" spellcheck="false"><button class="btn sm">Load chain</button></form>
        <div class="quote-h" id="optQh"></div>
        <div class="row"><div class="seg" id="optNear"><button data-v="1" class="${near ? 'on' : ''}">Near money</button><button data-v="0" class="${near ? '' : 'on'}">All strikes</button></div>
        <a class="btn sm primary" href="#/builder/${encodeURIComponent(S.optSymbol)}">Strategy builder →</a></div>
      </div>
      <div class="chips" id="exps"></div>
      <div class="tbl-wrap" id="chainWrap"><div class="empty">Loading chain…</div></div>
      <div class="info" id="optInfo"></div>
    </section>
    <section class="panel"><div class="ticket" id="optTicket"><div class="empty">Pick a contract from the chain.</div></div></section>
  </div>`;
  let ticket = null;
  $('#optForm', el).addEventListener('submit', (e) => { e.preventDefault(); location.hash = `#/options/${encodeURIComponent($('#optSym', el).value.trim().toUpperCase())}`; });
  $('#optNear', el).addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; near = b.dataset.v === '1'; LS.set('optNear', near); $$('#optNear button', el).forEach((x) => x.classList.toggle('on', x === b)); render(); });
  $('#exps', el).addEventListener('click', (e) => { const c = e.target.closest('[data-exp]'); if (c) { exp = c.dataset.exp; load(); } });

  async function load() {
    try {
      data = await api(`/options/${encodeURIComponent(S.optSymbol)}/chain?pid=${S.pid}${exp ? `&exp=${exp}` : ''}`);
      exp = data.expiry;
      render();
      if (selected && ticket) {
        const row = data.chain.flatMap((r) => [r.call, r.put]).find((c) => c.symbol === selected);
        if (row) ticket.quote(row);
      }
    } catch (e) { $('#chainWrap', el).innerHTML = `<div class="empty down">${esc(e.message)}</div>`; }
  }
  function render() {
    if (!data) return;
    const u = data.underlying;
    $('#optInfo', el).innerHTML = (data.source === 'alpaca'
      ? `Live chain from Alpaca (${esc((S.status.alpaca || {}).optionFeed || 'indicative')} feed) with real bid/ask, IV and Greeks.`
      : `Model chain: Black–Scholes prices off the live underlying, base IV <b>${pct(data.iv * 100, false)}</b> with a skew (change it in Settings). Add Alpaca keys for real option quotes.`)
      + (data.note ? ` <span class="down">${esc(data.note)}</span>` : '')
      + ' Click a <span class="down">bid</span> to sell or an <span class="up">ask</span> to buy. Expired options settle in cash at intrinsic value at 4:00 PM ET. Uncovered short calls are blocked; use spreads in the <a href="#/builder/' + encodeURIComponent(data.symbol) + '">Strategy builder</a>. <a href="#/learn/options-chain">Reading a chain →</a>';
    $('#optQh', el).innerHTML = `<span class="s">${esc(data.symbol)}</span><span class="p" data-qp="${esc(data.symbol)}">${px(u.price)}</span><span class="c ${cls(u.change)}" data-qc="${esc(data.symbol)}">${pct(u.changePct)}</span>`;
    $('#exps', el).innerHTML = data.expirations.map((e) => {
      const d = new Date(e + 'T12:00:00');
      const dte = Math.max(0, Math.ceil((d - new Date()) / 86400e3));
      return `<button class="chip ${e === exp ? 'on' : ''}" data-exp="${e}">${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}${d.getFullYear() !== new Date().getFullYear() ? " '" + String(d.getFullYear()).slice(2) : ''} · ${dte}d</button>`;
    }).join('');
    const held = new Set((S.summary ? S.summary.positions : []).map((p) => p.symbol));
    let rows = data.chain;
    const atmIdx = rows.reduce((bi, r, i) => (Math.abs(r.strike - u.price) < Math.abs(rows[bi].strike - u.price) ? i : bi), 0);
    if (near) rows = rows.slice(Math.max(0, atmIdx - 8), atmIdx + 9);
    const atmStrike = data.chain[atmIdx].strike;
    const firstAbove = rows.find((r) => r.strike >= u.price);
    const cell = (c, side) => `<td class="q ${side} ${c.intrinsic > 0 ? 'itm' : ''}" data-opt="${c.symbol}" data-side="${side === 'bid' ? 'sell' : 'buy'}">${c[side].toFixed(2)}</td>`;
    $('#chainWrap', el).innerHTML = `<table class="chain"><thead class="chain-head">
      <tr><th colspan="5" class="side">Calls</th><th></th><th colspan="5" class="side">Puts</th></tr>
      <tr><th data-tip="delta">Δ</th><th data-tip="iv">IV</th><th data-tip="theta">θ</th><th data-tip="bid">Bid</th><th data-tip="ask">Ask</th><th class="k" data-tip="strike">Strike</th><th data-tip="bid">Bid</th><th data-tip="ask">Ask</th><th data-tip="theta">θ</th><th data-tip="iv">IV</th><th data-tip="delta">Δ</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="${r === firstAbove ? 'atm' : ''} ${held.has(r.call.symbol) || held.has(r.put.symbol) ? 'held' : ''}">
        <td class="${r.call.intrinsic > 0 ? 'itm' : ''}">${r.call.delta.toFixed(2)}</td><td class="${r.call.intrinsic > 0 ? 'itm' : ''}">${(r.call.iv * 100).toFixed(0)}%</td><td class="${r.call.intrinsic > 0 ? 'itm' : ''}">${r.call.theta.toFixed(2)}</td>
        ${cell(r.call, 'bid')}${cell(r.call, 'ask')}
        <td class="k" title="${r.strike === atmStrike ? 'At the money' : ''}">${r.strike}</td>
        ${cell(r.put, 'bid')}${cell(r.put, 'ask')}
        <td class="${r.put.intrinsic > 0 ? 'itm' : ''}">${r.put.theta.toFixed(2)}</td><td class="${r.put.intrinsic > 0 ? 'itm' : ''}">${(r.put.iv * 100).toFixed(0)}%</td><td class="${r.put.intrinsic > 0 ? 'itm' : ''}">${r.put.delta.toFixed(2)}</td>
      </tr>`).join('')}</tbody></table>`;
  }
  $('#chainWrap', el).addEventListener('click', (e) => {
    const c = e.target.closest('[data-opt]'); if (!c || !data) return;
    const q = data.chain.flatMap((r) => [r.call, r.put]).find((x) => x.symbol === c.dataset.opt);
    selected = q.symbol;
    if (!ticket) ticket = makeTicket($('#optTicket', el), { onPlaced: load });
    ticket.set(q.symbol, q, { side: c.dataset.side, limit: c.dataset.side === 'buy' ? q.ask : q.bid });
  });
  load();
  return { update() { load(); if (ticket) ticket.refresh(); } };
}

// ---------------- Orders ----------------
function viewOrders(el) {
  let status = LS.get('ordFilter', 'open');
  el.innerHTML = `<div class="panel"><div class="panel-h">
      <div class="seg" id="ordSeg">${['open', 'filled', 'cancelled', 'expired', 'rejected', 'all'].map((s) => `<button data-s="${s}" class="${s === status ? 'on' : ''}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}</div>
      <button class="btn sm danger" id="cancelAll">Cancel all open</button></div>
    <div id="ordTbl"></div></div>`;
  $('#ordSeg', el).addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; status = b.dataset.s; LS.set('ordFilter', status); $$('#ordSeg button', el).forEach((x) => x.classList.toggle('on', x === b)); load(); });
  $('#cancelAll', el).addEventListener('click', async () => {
    if (!(await confirmModal('Cancel all open orders?', 'Every working order in this portfolio, including bracket exits, will be cancelled.', 'Cancel all'))) return;
    const r = await api(`/portfolios/${S.pid}/cancel-all`, { method: 'POST' });
    toast(`${r.cancelled} order(s) cancelled`); load();
  });
  async function load() { $('#ordTbl', el).innerHTML = ordersTable(await api(`/portfolios/${S.pid}/orders?status=${status}&limit=500`)); }
  load();
  return { update: () => status === 'open' && load(), onOrders: load };
}

// ---------------- Journal ----------------
function viewJournal(el) {
  let rows = [], filter = '';
  el.innerHTML = `<div class="panel"><div class="panel-h">
      <div class="row"><h2>Trade journal</h2><input id="jf" placeholder="Filter by symbol, tag or note" style="width:240px"></div>
      <a class="btn sm" id="csv" download>Export CSV</a></div>
    <p class="muted" style="margin:0 0 10px;font-size:13px">Every fill, expiration and cash movement. Click a note or tag to edit it — reviewing why you took a trade is most of the value of paper trading.</p>
    <div id="jTbl"></div></div>`;
  $('#csv', el).href = `/api/portfolios/${S.pid}/trades.csv`;
  $('#jf', el).addEventListener('input', debounce((e) => { filter = e.target.value.toLowerCase(); render(); }, 150));
  function render() {
    const list = rows.filter((t) => !filter || [t.symbol, t.description, t.tags, t.note, t.setup, t.strategy].some((v) => (v || '').toLowerCase().includes(filter)));
    $('#jTbl', el).innerHTML = list.length ? `<div class="tbl-wrap"><table><thead><tr><th>Time</th><th>Symbol</th><th>Side</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Fees</th><th class="n">Realized</th><th class="n" data-tip="r-multiple">R</th><th>Setup</th><th>Tags</th><th>Note</th></tr></thead><tbody>
      ${list.map((t) => `<tr>
        <td>${when(t.ts)}</td>
        <td>${t.kind === 'cash' ? 'Cash' : `<span class="sym" data-go="${esc(t.symbol)}">${esc(t.description || t.symbol)}</span>`}<span class="sub">${t.kind === 'fill' ? t.asset_type : t.kind}</span></td>
        <td><span class="tag ${t.side}">${t.side}</span></td>
        <td class="n">${t.kind === 'cash' ? money(t.qty) : qtyf(t.qty)}</td>
        <td class="n">${t.kind === 'cash' ? '' : px(t.price, t.symbol)}</td>
        <td class="n">${t.commission ? money(t.commission) : '—'}</td>
        <td class="n ${cls(t.realized_pl)}">${t.realized_pl != null ? money(t.realized_pl - t.commission, true) : '—'}</td>
        <td class="n mono ${cls(t.r_multiple)}">${t.r_multiple != null ? (t.r_multiple >= 0 ? '+' : '') + t.r_multiple.toFixed(2) + 'R' : '—'}</td>
        <td>${esc(t.setup || t.strategy || '')}</td>
        <td><input class="inline" data-tid="${t.id}" data-f="tags" value="${esc(t.tags || '')}" placeholder="breakout, earnings…"></td>
        <td><input class="inline" data-tid="${t.id}" data-f="note" value="${esc(t.note || '')}" placeholder="Add a note" style="min-width:220px"></td>
      </tr>`).join('')}</tbody></table></div>` : '<div class="empty">Nothing here yet.</div>';
  }
  $('#jTbl', el).addEventListener('change', async (e) => {
    const i = e.target.closest('[data-tid]'); if (!i) return;
    try {
      await api(`/trades/${i.dataset.tid}`, { method: 'PATCH', body: { [i.dataset.f]: i.value } });
      const t = rows.find((r) => r.id === Number(i.dataset.tid)); if (t) t[i.dataset.f] = i.value;
      toast('Saved', 'ok');
    } catch (err) { toast(esc(err.message), 'bad'); }
  });
  async function load() { rows = await api(`/portfolios/${S.pid}/trades?limit=5000`); render(); }
  load();
  return { onOrders: () => { if (!el.contains(document.activeElement) || document.activeElement.id === 'jf') load(); } };
}

// ---------------- Analytics ----------------
function viewAnalytics(el) {
  let c1 = null, c2 = null;
  el.innerHTML = `<div class="stack">
    <div class="cards" id="anCards"></div>
    <div class="two">
      <div class="panel"><div class="panel-h"><h2>Equity vs SPY</h2></div><div class="chart" id="anEq"></div></div>
      <div class="panel"><div class="panel-h"><h2>Drawdown</h2></div><div class="chart" id="anDd"></div></div>
    </div>
    <div class="two">
      <div class="panel"><div class="panel-h"><h2>Realized P/L by symbol</h2></div><div id="anSym"></div></div>
      <div class="panel"><div class="panel-h"><h2>Breakdown</h2></div><div id="anMore"></div></div>
    </div>
    <div class="two">
      <div class="panel"><div class="panel-h"><h2>By setup</h2><a href="#/learn/r-multiples">What is R? →</a></div><div id="anSetup"></div></div>
      <div class="panel"><div class="panel-h"><h2>By strategy</h2></div><div id="anStrat"></div></div>
    </div>
    <div class="panel"><div class="panel-h"><h2>R-multiple distribution</h2><span class="muted" id="anRNote"></span></div><div id="anR"></div></div>
    </div>`;
  async function load() {
    const [a, eq] = await Promise.all([api(`/portfolios/${S.pid}/analytics`), api(`/portfolios/${S.pid}/equity`)]);
    const s = S.summary;
    const card = (l, v, sub = '', c = '') => `<div class="card"><div class="l">${l}</div><div class="v ${c}">${v}</div><div class="s">${sub}</div></div>`;
    const ret = s ? s.totalPLPct : null;
    $('#anCards', el).innerHTML = [
      card('Total return', pct(ret), a.benchmarkReturnPct != null ? `SPY ${pct(a.benchmarkReturnPct)} same period` : '', cls(ret)),
      card('Realized (net)', money(a.realizedNet, true), `${a.closedTrades} closing trades`, cls(a.realizedNet)),
      card('Win rate', a.winRate == null ? '—' : a.winRate.toFixed(1) + '%', `${a.wins}W / ${a.losses}L`),
      card('Profit factor', a.profitFactor == null ? (a.wins && !a.losses ? '∞' : '—') : a.profitFactor.toFixed(2), 'gross wins ÷ gross losses'),
      card('Expectancy', money(a.expectancy, true), 'avg net per closing trade', cls(a.expectancy)),
      card('Avg win / loss', `${money(a.avgWin)}`, `loss ${money(a.avgLoss)}`),
      card('Max drawdown', pct(a.maxDrawdownPct, false), money(a.maxDrawdown), a.maxDrawdownPct < 0 ? 'down' : ''),
      card('Fees paid', money(a.totalCommission), `${a.totalFills} fills`),
      card('Average R', a.avgR == null ? '—' : `${a.avgR >= 0 ? '+' : ''}${a.avgR.toFixed(2)}R`, `${a.rCount} trades with a stop`, cls(a.avgR)),
      card('Planned entries', a.planRate == null ? '—' : a.planRate.toFixed(0) + '%', 'entries with a trade plan'),
    ].join('');
    const groupTable = (rows) => rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>Name</th><th class="n">Trades</th><th class="n">Win %</th><th class="n" data-tip="r-multiple">Avg R</th><th class="n">Net P/L</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td>${esc(x.key)}</td><td class="n mono">${x.trades}</td><td class="n mono">${x.winRate.toFixed(0)}%</td><td class="n mono ${cls(x.avgR)}">${x.avgR == null ? '—' : (x.avgR >= 0 ? '+' : '') + x.avgR.toFixed(2)}</td><td class="n mono ${cls(x.net)}">${money(x.net, true)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">Name your setups in the order ticket\'s trade plan to compare them here.</div>';
    $('#anSetup', el).innerHTML = groupTable(a.bySetup.filter((x) => x.key !== '(none)').concat(a.bySetup.filter((x) => x.key === '(none)')));
    $('#anStrat', el).innerHTML = groupTable(a.byStrategy);
    const buckets = [-3, -2, -1, 0, 1, 2, 3, 4, 5];
    const maxN = Math.max(1, ...buckets.map((b) => a.rHist[b] || 0));
    $('#anRNote', el).textContent = a.rCount ? `${a.rCount} trades · expectancy ${a.avgR >= 0 ? '+' : ''}${a.avgR.toFixed(2)}R per trade` : '';
    $('#anR', el).innerHTML = a.rCount ? `<div class="rhist">${buckets.map((b) => `<div class="rcol"><div class="rbar ${b < 0 ? 'neg' : 'pos'}" style="height:${((a.rHist[b] || 0) / maxN) * 100}%"><span>${a.rHist[b] || ''}</span></div><div class="rlab">${b <= -3 ? '≤−3R' : b >= 5 ? '≥5R' : `${b}…${b + 1}R`}</div></div>`).join('')}</div>`
      : '<div class="empty">Add a stop to your trade plan when you enter. Paper Desk then measures every close in R so you can see your edge.</div>';
    if (c1) c1.remove();
    c1 = drawEquity($('#anEq', el), eq);
    if (c2) c2.remove();
    $('#anDd', el).innerHTML = '';
    if (a.drawdown.length) {
      c2 = chartBase($('#anDd', el));
      const seen = new Set();
      const s2 = c2.addBaselineSeries({ baseValue: { type: 'price', price: 0 }, topLineColor: cssVar('--muted'), topFillColor1: 'rgba(0,0,0,0)', topFillColor2: 'rgba(0,0,0,0)', bottomLineColor: cssVar('--down'), bottomFillColor1: 'rgba(242,84,107,.05)', bottomFillColor2: 'rgba(242,84,107,.3)', lineWidth: 1, priceFormat: { type: 'custom', formatter: (v) => v.toFixed(2) + '%' } });
      s2.setData(a.drawdown.map((d) => ({ time: Math.floor(d.ts / 1000), value: d.dd })).filter((d) => (seen.has(d.time) ? false : seen.add(d.time))));
      c2.timeScale().fitContent();
    } else $('#anDd', el).innerHTML = '<div class="empty">No history yet.</div>';
    const maxAbs = Math.max(1, ...a.bySymbol.map((x) => Math.abs(x.net)));
    $('#anSym', el).innerHTML = a.bySymbol.length ? `<div class="bars">${a.bySymbol.slice(0, 20).map((x) => {
      const w = (Math.abs(x.net) / maxAbs) * 50;
      return `<div class="bar-row"><span class="mono">${esc(x.symbol)}</span><div class="bar-track"><div class="bar-fill" style="${x.net >= 0 ? `left:50%;width:${w}%;background:var(--up)` : `right:50%;width:${w}%;background:var(--down)`}"></div></div><span class="mono n ${cls(x.net)}" style="text-align:right">${money(x.net, true)}</span></div>`;
    }).join('')}</div>` : '<div class="empty">Close a position to see realized P/L here.</div>';
    $('#anMore', el).innerHTML = `<div class="kv">
      <span>Largest win</span><span class="mono up">${money(a.largestWin, true)}</span>
      <span>Largest loss</span><span class="mono down">${money(a.largestLoss, true)}</span>
      <span>Best win streak</span><span class="mono">${a.bestStreak}</span>
      <span>Worst losing streak</span><span class="mono">${a.worstStreak}</span>
      ${Object.entries(a.byType).map(([k, v]) => `<span>${k[0].toUpperCase() + k.slice(1)} realized</span><span class="mono ${cls(v)}">${money(v, true)}</span>`).join('')}
      <span>Win/loss by symbol</span><span>${a.bySymbol.slice(0, 6).map((x) => `${esc(x.symbol)} ${x.wins}/${x.trades}`).join(' · ') || '—'}</span>
    </div>`;
  }
  load();
  return { onOrders: load, destroy() { if (c1) c1.remove(); if (c2) c2.remove(); } };
}

// ---------------- Settings ----------------
function viewSettings(el) {
  el.innerHTML = `<div class="settings-grid">
    <div class="panel"><div class="panel-h"><h2>Portfolios</h2></div><div class="stack" style="gap:8px" id="pfList"></div>
      <form class="form" id="newPf" style="margin-top:14px"><h3 style="font-size:14px">New portfolio</h3>
        <div class="grid2"><label class="f">Name<input name="name" placeholder="Swing trades" required></label>
        <label class="f">Starting cash<input name="starting_cash" type="number" min="1" step="any" value="100000"></label></div>
        <button class="btn primary">Create portfolio</button><div class="err"></div></form></div>
    <div class="panel"><div class="panel-h"><h2>Trading rules · <span id="curName"></span></h2></div>
      <form class="form" id="rules"></form></div>
    <div class="panel stack" style="gap:16px">
      <div><div class="panel-h"><h2>Cash</h2></div>
        <form class="form" id="cashForm"><label class="f">Deposit (+) or withdraw (−)<input name="amount" type="number" step="any" placeholder="e.g. 5000 or -2000"></label>
        <button class="btn">Apply</button><div class="err"></div></form></div>
      <div><div class="panel-h"><h2>Danger zone</h2></div>
        <div class="row"><button class="btn danger" id="resetPf">Reset portfolio…</button><button class="btn danger" id="delPf">Delete portfolio</button></div></div>
    </div>
    <div class="panel stack" style="gap:16px">
      <div><div class="panel-h"><h2>Data feed</h2></div><div class="kv" id="feed"></div></div>
      <div><div class="panel-h"><h2>Phone notifications</h2><a href="https://ntfy.sh" target="_blank" rel="noopener">What is ntfy?</a></div>
        <form class="form" id="ntfyForm">
          <label class="f">ntfy topic URL<input name="ntfy_url" placeholder="https://ntfy.sh/your-secret-topic"></label>
          <label class="f">ntfy access token (optional, for protected servers)<input name="ntfy_token" type="password" autocomplete="off"></label>
          <label class="f">Webhook URL (Discord or generic, optional)<input name="webhook_url" placeholder="https://discord.com/api/webhooks/…"></label>
          <div class="row" style="gap:14px"><label class="chk"><input type="checkbox" name="fills"> Fills</label><label class="chk"><input type="checkbox" name="alerts"> Price alerts</label><label class="chk"><input type="checkbox" name="expiry"> Option expiry</label><label class="chk"><input type="checkbox" name="rejects"> Rejections</label></div>
          <div class="row"><button class="btn">Save</button><button class="btn ghost" type="button" id="ntfyTest">Send test</button></div><div class="err"></div></form></div>
      <div><div class="panel-h"><h2>Appearance</h2></div>
        <div class="seg" id="theme"><button data-t="dark">Dark</button><button data-t="light">Light</button></div></div>
      <div><div class="panel-h"><h2>Security</h2></div>
        <form class="form" id="pwForm"><label class="f">Current password<input name="current" type="password" autocomplete="current-password"></label>
          <label class="f">New password<input name="password" type="password" minlength="6" autocomplete="new-password" required></label>
          <div class="row"><button class="btn">Change password</button><button class="btn ghost" type="button" id="logout">Sign out</button></div><div class="err"></div></form></div>
    </div></div>`;

  function renderList() {
    $('#pfList', el).innerHTML = S.portfolios.map((p) => `<div class="pf-item ${p.id === S.pid ? 'cur' : ''}">
      <div><b>${esc(p.name)}</b><div class="muted mono" style="font-size:12px">cash ${money(p.cash)} · started ${money(p.starting_cash)}</div></div>
      <div class="row">${p.id === S.pid ? '<span class="tag open">active</span>' : `<button class="btn sm" data-switch="${p.id}">Switch</button>`}<button class="btn sm ghost" data-rename="${p.id}">Rename</button></div></div>`).join('');
    const cur = S.portfolios.find((p) => p.id === S.pid);
    $('#curName', el).textContent = cur ? cur.name : '';
    const s = cur ? cur.settings : {};
    $('#rules', el).innerHTML = `
      <div class="grid2">
        <label class="f">Stock commission ($/order)<input name="commission_per_trade" type="number" min="0" step="any" value="${s.commission_per_trade}"></label>
        <label class="f">Option commission ($/contract)<input name="commission_per_contract" type="number" min="0" step="any" value="${s.commission_per_contract}"></label>
        <label class="f">Crypto fee (bps)<input name="crypto_fee_bps" type="number" min="0" step="any" value="${s.crypto_fee_bps}"></label>
        <label class="f">Market-order slippage (bps)<input name="slippage_bps" type="number" min="0" step="any" value="${s.slippage_bps}"></label>
        <label class="f">Options base IV (%)<input name="default_iv" type="number" min="1" max="300" step="any" value="${(s.default_iv * 100).toFixed(0)}"></label>
        <label class="f">Risk-free rate (%)<input name="risk_free" type="number" min="0" max="20" step="any" value="${(s.risk_free * 100).toFixed(2)}"></label>
      </div>
      <label class="chk"><input type="checkbox" name="allow_short" ${s.allow_short ? 'checked' : ''}> Allow short selling stocks (150% collateral)</label>
      <label class="chk"><input type="checkbox" name="allow_fractional" ${s.allow_fractional ? 'checked' : ''}> Allow fractional shares</label>
      <label class="chk"><input type="checkbox" name="options_enabled" ${s.options_enabled ? 'checked' : ''}> Enable options trading</label>
      <label class="chk"><input type="checkbox" name="require_plan" ${s.require_plan ? 'checked' : ''}> Require a stop-loss in the trade plan for every new stock/crypto position</label>
      <label class="f">Max risk per trade (% of equity, 0 = off)<input name="max_risk_pct" type="number" min="0" max="100" step="any" value="${s.max_risk_pct || 0}"></label>
      <button class="btn primary">Save rules</button><div class="err"></div>`;
  }
  async function reloadPf() { await loadPortfolios(); renderList(); await refreshSummary(); }
  renderList();

  $('#pfList', el).addEventListener('click', async (e) => {
    const sw = e.target.closest('[data-switch]');
    if (sw) { await switchPortfolio(Number(sw.dataset.switch)); return; }
    const rn = e.target.closest('[data-rename]');
    if (rn) {
      const p = S.portfolios.find((x) => x.id === Number(rn.dataset.rename));
      await modal(`<h3>Rename portfolio</h3><label class="f">Name<input name="name" value="${esc(p.name)}" required></label><div class="err"></div>
        <div class="row" style="justify-content:flex-end"><button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="ok">Save</button></div>`,
      async (f) => api(`/portfolios/${p.id}`, { method: 'PATCH', body: { name: new FormData(f).get('name') } }));
      reloadPf();
    }
  });
  $('#newPf', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api('/portfolios', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      e.target.reset();
      S.pid = r.id; LS.set('pid', r.id);
      await reloadPf();
      toast('Portfolio created and selected', 'ok');
    } catch (err) { $('.err', e.target).textContent = err.message; }
  });
  $('#rules', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = {};
    for (const k of ['commission_per_trade', 'commission_per_contract', 'crypto_fee_bps', 'slippage_bps']) body[k] = Number(f.get(k));
    body.default_iv = Number(f.get('default_iv')) / 100;
    body.risk_free = Number(f.get('risk_free')) / 100;
    for (const k of ['allow_short', 'allow_fractional', 'options_enabled', 'require_plan']) body[k] = f.get(k) === 'on';
    body.max_risk_pct = Number(f.get('max_risk_pct')) || 0;
    try { await api(`/portfolios/${S.pid}`, { method: 'PATCH', body: { settings: body } }); toast('Rules saved', 'ok'); reloadPf(); } catch (err) { $('.err', e.target).textContent = err.message; }
  });
  $('#cashForm', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api(`/portfolios/${S.pid}/cash`, { method: 'POST', body: { amount: Number(new FormData(e.target).get('amount')) } }); e.target.reset(); toast('Cash updated', 'ok'); reloadPf(); } catch (err) { $('.err', e.target).textContent = err.message; }
  });
  $('#resetPf', el).addEventListener('click', async () => {
    const cur = S.portfolios.find((p) => p.id === S.pid);
    const r = await modal(`<h3>Reset "${esc(cur.name)}"?</h3><p class="muted" style="margin:0">Deletes every position, order, trade and equity snapshot in this portfolio and starts fresh.</p>
      <label class="f">Starting cash<input name="starting_cash" type="number" min="1" step="any" value="${cur.starting_cash}"></label><div class="err"></div>
      <div class="row" style="justify-content:flex-end"><button class="btn ghost" value="cancel">Cancel</button><button class="btn sell" value="ok">Reset portfolio</button></div>`,
    async (f) => api(`/portfolios/${S.pid}/reset`, { method: 'POST', body: { starting_cash: Number(new FormData(f).get('starting_cash')) } }));
    if (r) { toast('Portfolio reset', 'ok'); reloadPf(); }
  });
  $('#delPf', el).addEventListener('click', async () => {
    const cur = S.portfolios.find((p) => p.id === S.pid);
    if (!(await confirmModal(`Delete "${cur.name}"?`, 'This permanently removes the portfolio and its whole history.', 'Delete'))) return;
    try { await api(`/portfolios/${S.pid}`, { method: 'DELETE' }); S.pid = null; await reloadPf(); toast('Portfolio deleted'); } catch (err) { toast(esc(err.message), 'bad'); }
  });
  const st = S.status;
  const al = st.alpaca || {};
  $('#feed', el).innerHTML = `<span>Live quotes</span><span>${st.mode === 'live' ? (st.quotesFrom === 'finnhub' ? 'Finnhub' : 'Alpaca (polling)') : 'Simulated random walk'}</span>
    <span>Alpaca</span><span>${al.enabled ? `connected · stocks ${esc(al.stockFeed)} · options ${esc(al.optionFeed)} · ${al.callsLastMinute}/${al.rateLimit} calls/min${al.lastError && Date.now() - al.lastError.at < 300000 ? ` · <span class="down">${esc(al.lastError.message)}</span>` : ''}` : 'not configured (add ALPACA_KEY_ID / ALPACA_SECRET_KEY)'}</span>
    <span>Streaming</span><span>${st.mode === 'live' ? (st.wsConnected ? `connected · ${st.wsSubscriptions} symbols` : 'disconnected (using REST)') : 'n/a'}</span>
    <span>API usage</span><span>${st.mode === 'live' ? `${st.apiCallsLastMinute} / ${st.apiRateLimit} per minute` : 'n/a'}</span>
    <span>Market hours</span><span>${st.hoursMode === 'always' ? 'Always open (MARKET_HOURS=always)' : 'NYSE calendar'}</span>
    <span>History</span><span>${al.enabled ? 'Alpaca (since 2016)' : st.mode === 'sim' ? 'Simulated' : 'Recorded locally'}</span>`;
  $$('#theme button', el).forEach((b) => b.classList.toggle('on', b.dataset.t === document.documentElement.dataset.theme));
  api('/notify').then((c) => {
    const f = $('#ntfyForm', el);
    f.ntfy_url.value = c.ntfy_url || ''; f.ntfy_token.value = c.ntfy_token || ''; f.webhook_url.value = c.webhook_url || '';
    for (const k of ['fills', 'alerts', 'expiry', 'rejects']) f[k].checked = c[k] !== false;
  });
  $('#ntfyForm', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/notify', { method: 'PUT', body: { ntfy_url: f.ntfy_url.value, ntfy_token: f.ntfy_token.value, webhook_url: f.webhook_url.value, fills: f.fills.checked, alerts: f.alerts.checked, expiry: f.expiry.checked, rejects: f.rejects.checked } });
      toast('Notification settings saved', 'ok'); $('.err', f).textContent = '';
    } catch (err) { $('.err', f).textContent = err.message; }
  });
  $('#ntfyTest', el).addEventListener('click', async () => {
    try { const r = await api('/notify/test', { method: 'POST' }); toast('Test sent: ' + esc(JSON.stringify(r)), 'ok'); } catch (err) { toast(esc(err.message), 'bad'); }
  });
  $('#theme', el).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    document.documentElement.dataset.theme = b.dataset.t; LS.set('theme', b.dataset.t);
    $$('#theme button', el).forEach((x) => x.classList.toggle('on', x === b));
  });
  $('#pwForm', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); e.target.reset(); toast('Password changed', 'ok'); } catch (err) { $('.err', e.target).textContent = err.message; }
  });
  $('#logout', el).addEventListener('click', async () => { await api('/logout', { method: 'POST' }); location.reload(); });
  return { update() {} };
}


// ---------------- Learn ----------------
function viewLearn(el, arg) {
  const { lessons, glossary, cats } = window.LEARN;
  let progress = {};
  el.innerHTML = `<div class="learn-grid">
    <aside class="panel learn-nav"><input id="lnSearch" placeholder="Search lessons and terms…"><div id="lnList"></div></aside>
    <article class="panel learn-body" id="lnBody"></article></div>`;
  const list = $('#lnList', el), body = $('#lnBody', el);
  function renderList(filter = '') {
    const f = filter.toLowerCase();
    list.innerHTML = cats.map((c) => {
      const items = lessons.filter((l) => l.cat === c && (!f || (l.title + l.summary + l.body).toLowerCase().includes(f)));
      if (!items.length) return '';
      const done = items.filter((l) => progress[l.id]).length;
      return `<div class="ln-cat"><div class="ln-ct">${esc(c)} <span class="faint">${done}/${items.length}</span></div>${items.map((l) => `<a href="#/learn/${l.id}" class="${l.id === arg ? 'on' : ''}">${progress[l.id] ? '<i class="ok">✓</i>' : '<i></i>'}${esc(l.title)}</a>`).join('')}</div>`;
    }).join('') + `<div class="ln-cat"><a href="#/learn/glossary" class="${arg === 'glossary' ? 'on' : ''}"><i></i>Glossary (${Object.keys(glossary).length} terms)</a></div>`;
  }
  function tryButtons(l) {
    const btns = [];
    if (l.try) btns.push(`<button class="btn primary" data-try='${esc(JSON.stringify(l.try))}'>${esc(l.try.label || 'Try it')}</button>`);
    for (const t of l.extraTemplates || []) {
      const def = (PD.strategyTemplates || []).find((x) => x.id === t);
      btns.push(`<button class="btn" data-try='${esc(JSON.stringify({ type: 'builder', template: t }))}'>Build ${esc(def ? def.name : t)}</button>`);
    }
    return btns.join('');
  }
  function renderBody() {
    if (arg === 'glossary') {
      body.innerHTML = `<h1>Glossary</h1><p class="muted">Hover any dotted-underlined label in the app to see these definitions.</p>
        <dl class="gloss">${Object.entries(glossary).sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
      return;
    }
    const l = lessons.find((x) => x.id === arg);
    if (!l) {
      const total = lessons.length, done = lessons.filter((x) => progress[x.id]).length;
      body.innerHTML = `<h1>Learn to trade</h1>
        <p class="muted">${total} lessons covering how markets work, every indicator on the chart, stock and options strategies, and the risk management that ties it together. Each lesson has a <b>Try it</b> button that opens the matching tool. This is education, not financial advice.</p>
        <div class="progress"><div style="width:${(done / total) * 100}%"></div></div><p class="faint" style="font-size:12px">${done} of ${total} lessons complete</p>
        <div class="lesson-cards">${cats.map((c) => {
          const items = lessons.filter((x) => x.cat === c);
          const d = items.filter((x) => progress[x.id]).length;
          const next = items.find((x) => !progress[x.id]) || items[0];
          return `<a class="lcard" href="#/learn/${next.id}"><div class="ac-gt">${esc(c)}</div><b>${items.length} lessons</b><span class="faint">${d} done · next: ${esc(next.title)}</span></a>`;
        }).join('')}</div>`;
      return;
    }
    const i = lessons.indexOf(l);
    const prev = lessons[i - 1], next = lessons[i + 1];
    body.innerHTML = `<div class="ac-gt">${esc(l.cat)}</div><h1>${esc(l.title)}</h1><p class="lead">${esc(l.summary)}</p>
      <div class="lesson">${l.body}</div>
      <div class="row lesson-actions">${tryButtons(l)}<label class="chk" style="margin-left:auto"><input type="checkbox" id="lnDone" ${progress[l.id] ? 'checked' : ''}> Mark as learned</label></div>
      <div class="row lesson-nav">${prev ? `<a class="btn ghost" href="#/learn/${prev.id}">← ${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a class="btn ghost" href="#/learn/${next.id}">${esc(next.title)} →</a>` : ''}</div>`;
    $('#lnDone', body).addEventListener('change', async (e) => {
      await api(`/lessons/${l.id}/done`, { method: 'POST', body: { done: e.target.checked } });
      if (e.target.checked) progress[l.id] = Date.now(); else delete progress[l.id];
      renderList($('#lnSearch', el).value);
    });
  }
  body.addEventListener('click', (e) => { const b = e.target.closest('[data-try]'); if (b) runTry(JSON.parse(b.dataset.try)); });
  $('#lnSearch', el).addEventListener('input', debounce((e) => renderList(e.target.value), 150));
  api('/lessons/progress').then((p) => { progress = p; renderList(); renderBody(); }).catch(() => { renderList(); renderBody(); });
  renderList(); renderBody();
  return {};
}
function runTry(t) {
  if (t.type === 'chart') {
    if (t.ind) {
      const inds = LS.get('chartInds', []);
      if (!inds.some((x) => x.id === t.ind)) { inds.push({ id: t.ind, params: { ...window.Indicators.REGISTRY[t.ind].params } }); LS.set('chartInds', inds); }
      if (window.Indicators.REGISTRY[t.ind].intradayOnly) LS.set('tf2', '5|5');
      else if (['psar', 'ichimoku', 'adx', 'chaikin', 'cmf', 'obv', 'mfi', 'donchian', 'keltner', 'bb', 'sma', 'macd'].includes(t.ind)) LS.set('tf2', 'D|365');
    }
    location.hash = `#/trade/${encodeURIComponent(S.symbol || 'SPY')}`;
  } else if (t.type === 'builder') { PD.pendingTemplate = t.template; LS.set('bldTemplate', t.template); location.hash = `#/builder/${encodeURIComponent(LS.get('bldSymbol', 'SPY'))}`; if (S.route === 'builder') route(); }
  else if (t.type === 'backtest') location.hash = `#/backtest/${t.preset}`;
  else if (t.type === 'route') location.hash = `#/${t.route}`;
}

// ---------------- Challenges ----------------
function viewChallenges(el) {
  el.innerHTML = `<div class="stack"><div class="panel"><div class="panel-h"><h2>Active challenges</h2></div><div id="chActive"></div></div>
    <div class="panel"><div class="panel-h"><h2>Pick a challenge</h2><span class="muted">Each one runs in its own fresh portfolio, so your main account isn't touched.</span></div><div class="ch-grid" id="chDefs"></div></div>
    <div class="panel"><div class="panel-h"><h2>History</h2></div><div id="chHist"></div></div></div>`;
  async function load() {
    const d = await api('/challenges');
    const active = d.runs.filter((r) => r.status === 'active');
    const done = d.runs.filter((r) => r.status !== 'active');
    const progressRow = (r) => {
      const limit = r.cmp === '>=' && r.target <= 0;
      const frac = limit ? (r.fail ? 0 : 1) : Math.max(0, Math.min(1, r.value / r.target));
      const unit = r.unit === '$' ? (v) => money(v) : r.unit === '%' ? (v) => `${v}%` : (v) => v;
      return `<div class="ch-row"><div class="row" style="justify-content:space-between"><span>${esc(r.label)}</span><span class="mono ${r.ok ? 'up' : r.fail ? 'down' : ''}">${unit(r.value)} ${limit ? `(limit ${unit(r.target)})` : `/ ${unit(r.target)}`} ${r.ok ? '✓' : ''}</span></div><div class="progress"><div class="${r.fail ? 'bad' : r.ok ? 'good' : ''}" style="width:${frac * 100}%"></div></div></div>`;
    };
    $('#chActive', el).innerHTML = active.length ? active.map((r) => {
      const def = d.defs.find((x) => x.id === r.id) || {};
      const left = Math.max(0, Math.ceil((r.endsAt - Date.now()) / 86400e3));
      return `<div class="ch-active"><div class="row" style="justify-content:space-between"><div><b>${esc(r.title)}</b> <span class="tag">${left} days left</span></div>
        <div class="row">${r.portfolioId ? `<button class="btn sm primary" data-switch="${r.portfolioId}">Trade this portfolio</button>` : '<a class="btn sm primary" href="#/replay">Open Replay</a>'}<button class="btn sm ghost" data-abandon='${esc(JSON.stringify({ portfolioId: r.portfolioId, id: r.id }))}'>Abandon</button></div></div>
        <p class="muted" style="margin:6px 0 10px">${esc(def.blurb || '')}</p>${r.rows.map(progressRow).join('')}</div>`;
    }).join('') : '<div class="empty">No active challenges. Start one below. "First Steps" is a good opener.</div>';
    $('#chDefs', el).innerHTML = d.defs.map((c) => `<div class="ch-card"><div class="row" style="justify-content:space-between"><b>${esc(c.title)}</b><span class="tag ${c.level === 'Beginner' ? 'filled' : c.level === 'Advanced' ? 'sell' : 'open'}">${esc(c.level)}</span></div>
      <p>${esc(c.blurb)}</p><div class="faint" style="font-size:12px">${c.days} days${c.cash ? ` · ${money(c.cash)} starting cash` : ' · uses Replay'}${c.settings ? ' · rules enforced' : ''}</div>
      <div class="row" style="margin-top:8px"><button class="btn sm primary" data-start="${c.id}" ${active.some((a) => a.id === c.id) ? 'disabled' : ''}>${active.some((a) => a.id === c.id) ? 'In progress' : 'Start'}</button><a class="btn sm ghost" href="#/learn/${c.lesson}">Related lesson</a></div></div>`).join('');
    $('#chHist', el).innerHTML = done.length ? `<div class="tbl-wrap"><table><thead><tr><th>Challenge</th><th>Started</th><th>Result</th><th></th></tr></thead><tbody>${done.map((r) => `<tr><td>${esc(r.title)}</td><td>${when(r.startedAt)}</td><td><span class="tag ${r.status === 'passed' ? 'filled' : 'sell'}">${esc(r.status)}</span></td><td class="n">${r.portfolioId ? `<button class="btn sm ghost" data-switch="${r.portfolioId}">View portfolio</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Finished challenges will appear here.</div>';
  }
  el.addEventListener('click', async (e) => {
    const st = e.target.closest('[data-start]');
    if (st) {
      const r = await api(`/challenges/${st.dataset.start}/start`, { method: 'POST' });
      toast('Challenge started — good luck!', 'ok');
      if (r.portfolioId) { await loadPortfolios(); await switchPortfolio(r.portfolioId); location.hash = '#/trade'; } else load();
      return;
    }
    const sw = e.target.closest('[data-switch]');
    if (sw) { await loadPortfolios(); await switchPortfolio(Number(sw.dataset.switch)); location.hash = '#/dashboard'; return; }
    const ab = e.target.closest('[data-abandon]');
    if (ab && await confirmModal('Abandon this challenge?', 'It will be marked as abandoned. The portfolio stays so you can review it.', 'Abandon')) {
      await api('/challenges/abandon', { method: 'POST', body: JSON.parse(ab.dataset.abandon) });
      load();
    }
  });
  load();
  return { onOrders: load };
}

// ---------------- Alerts ----------------
const ALERT_KINDS = { above: 'Price rises above', below: 'Price falls below', pct_up: 'Up by % from now', pct_down: 'Down by % from now' };
async function newAlert(symbol, price) {
  const r = await modal(`<h3>New price alert</h3>
    <label class="f">Symbol<input name="symbol" value="${esc(symbol || '')}" required style="text-transform:uppercase"></label>
    <div class="grid2"><label class="f">When<select name="kind">${Object.entries(ALERT_KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    <label class="f">Value<input name="value" type="number" step="any" value="${price ? (price * 1.02).toFixed(2) : ''}" required></label></div>
    <label class="f">Note (optional)<input name="note" placeholder="e.g. breakout above resistance"></label>
    <label class="chk"><input type="checkbox" name="repeat"> Keep the alert active after it fires</label>
    <div class="err"></div><div class="row" style="justify-content:flex-end"><button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="ok">Create alert</button></div>`,
  async (f) => {
    const d = Object.fromEntries(new FormData(f));
    return api('/alerts', { method: 'POST', body: { ...d, repeat: d.repeat === 'on' } });
  });
  if (r) toast(`Alert set for ${esc(r.symbol)}`, 'ok');
  if (S.view && S.view.onOrders) S.view.onOrders();
}
function viewAlerts(el) {
  el.innerHTML = `<div class="panel"><div class="panel-h"><h2>Price alerts</h2><div class="row"><a href="#/settings" class="muted" style="font-size:12px">Phone notifications →</a><button class="btn primary sm" id="alNew">+ New alert</button></div></div>
    <div id="alList"></div><div class="info" style="margin-top:12px">Alerts are checked every few seconds on the server, even with this page closed. To get them on your phone, add an ntfy topic in Settings.</div></div>`;
  async function load() {
    const rows = await api('/alerts');
    $('#alList', el).innerHTML = rows.length ? `<div class="tbl-wrap"><table><thead><tr><th>Symbol</th><th>Condition</th><th class="n">Last</th><th>Status</th><th>Note</th><th></th></tr></thead><tbody>
      ${rows.map((a) => `<tr><td><span class="sym" data-go="${esc(a.symbol)}">${esc(a.symbol)}</span></td>
        <td>${esc(ALERT_KINDS[a.kind])} <b class="mono">${a.kind.startsWith('pct') ? a.value + '%' : px(a.value)}</b>${a.kind.startsWith('pct') ? `<span class="sub">from ${px(a.ref_price)}</span>` : ''}</td>
        <td class="n mono" data-qp="${esc(a.symbol)}">${px(a.last_price)}</td>
        <td>${a.active ? '<span class="tag open">watching</span>' : '<span class="tag">off</span>'}${a.triggered_at ? `<span class="sub">fired ${when(a.triggered_at)}</span>` : ''}${a.repeat ? '<span class="sub">repeats</span>' : ''}</td>
        <td>${esc(a.note || '')}</td>
        <td class="n"><button class="btn sm" data-toggle="${a.id}" data-on="${a.active ? 0 : 1}">${a.active ? 'Pause' : 'Re-arm'}</button> <button class="btn sm danger" data-del="${a.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">No alerts yet. Create one here or with the 🔔 button on any chart.</div>';
  }
  $('#alNew', el).addEventListener('click', () => newAlert(S.symbol, S.quotes[S.symbol] && S.quotes[S.symbol].price));
  $('#alList', el).addEventListener('click', async (e) => {
    const t = e.target.closest('[data-toggle]');
    if (t) { await api(`/alerts/${t.dataset.toggle}`, { method: 'PATCH', body: { active: t.dataset.on === '1' } }); load(); }
    const d = e.target.closest('[data-del]');
    if (d) { await api(`/alerts/${d.dataset.del}`, { method: 'DELETE' }); load(); }
  });
  load();
  return { onOrders: load };
}

// ---------------- tooltips (glossary) ----------------
const tipEl = document.createElement('div');
tipEl.className = 'tip';
tipEl.hidden = true;
document.body.append(tipEl);
function hideTip() { tipEl.hidden = true; }
function showTip(target) {
  const key = target.dataset.tip.toLowerCase();
  const text = (window.LEARN && window.LEARN.glossary[key]) || target.dataset.tipText;
  if (!text) return;
  tipEl.innerHTML = `<b>${esc(key)}</b> ${esc(text)}`;
  tipEl.hidden = false;
  const r = target.getBoundingClientRect();
  const w = Math.min(300, window.innerWidth - 24);
  tipEl.style.maxWidth = w + 'px';
  const left = Math.min(Math.max(12, r.left), window.innerWidth - w - 12);
  tipEl.style.left = left + 'px';
  tipEl.style.top = (r.bottom + 6 + window.scrollY) + 'px';
}
document.addEventListener('mouseover', (e) => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); });
document.addEventListener('mouseout', (e) => { if (e.target.closest('[data-tip]')) hideTip(); });
document.addEventListener('touchstart', (e) => { const t = e.target.closest('[data-tip]'); if (t) showTip(t); else hideTip(); }, { passive: true });

// ---------------- setups datalist ----------------
const DEFAULT_SETUPS = ['Breakout', 'Pullback to 20 EMA', 'Pullback to 50 SMA', 'Support bounce', 'RSI2 dip', 'Bollinger squeeze', 'MACD cross', 'SAR flip', 'VWAP reclaim', 'Opening range breakout', 'Earnings play', 'Mean reversion', 'Trend continuation', 'Gap and go'];
function rememberSetup(name) {
  const list = LS.get('setups', []);
  if (!list.includes(name)) { list.unshift(name); LS.set('setups', list.slice(0, 40)); fillSetups(); }
}
function fillSetups() {
  const dl = document.getElementById('setupList');
  if (dl) dl.innerHTML = [...new Set([...LS.get('setups', []), ...DEFAULT_SETUPS])].map((x) => `<option value="${esc(x)}">`).join('');
}

// ---------------- public API for the other modules ----------------
const PD = window.PD = {
  $, $$, esc, money, px, pct, qtyf, when, api, toast, LS, modal, confirmModal, debounce,
  S, settings, refreshSummary, views: {}, pendingTemplate: null, positionOf,
};
window.addEventListener('load', () => { fillSetups(); boot(); });
