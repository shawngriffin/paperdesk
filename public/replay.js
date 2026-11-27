/* Replay mode: trade a past session bar-by-bar with a self-contained mini engine. */
(function () {
  'use strict';
  const { $, $$, esc, money, px, pct, api, toast, LS, when } = window.PD;
  const SPEEDS = [1, 2, 5, 10, 30, 60];

  function aggregate(bars, mins) {
    if (mins === 1) return bars.slice();
    const out = [];
    let cur = null;
    for (const b of bars) {
      const t = Math.floor(b.time / (mins * 60)) * mins * 60;
      if (!cur || cur.time !== t) { if (cur) out.push(cur); cur = { ...b, time: t }; }
      else { cur.high = Math.max(cur.high, b.high); cur.low = Math.min(cur.low, b.low); cur.close = b.close; cur.volume = (cur.volume || 0) + (b.volume || 0); }
    }
    if (cur) out.push(cur);
    return out;
  }

  function viewReplay(el) {
    let session = null;
    el.innerHTML = '<div id="rpRoot"></div>';
    const root = $('#rpRoot', el);

    // ---------- setup screen ----------
    async function setup() {
      if (session) session.stop();
      session = null;
      const last = LS.get('replayCfg', { symbol: 'SPY', cash: 25000, blind: false, tf: 1 });
      root.innerHTML = `<div class="two">
        <div class="panel"><div class="panel-h"><h2>New replay session</h2></div>
          <form class="form" id="rpForm">
            <div class="grid2"><label class="f">Symbol<input name="symbol" value="${esc(last.symbol)}" style="text-transform:uppercase" required></label>
            <label class="f">Date<input name="date" type="date" max="${new Date(Date.now() - 86400e3).toISOString().slice(0, 10)}" value="${last.date || ''}" required></label></div>
            <div class="grid2"><label class="f">Starting cash<input name="cash" type="number" min="1000" step="any" value="${last.cash}"></label>
            <label class="f">Candle size<select name="tf"><option value="1" ${last.tf === 1 ? 'selected' : ''}>1 minute</option><option value="5" ${last.tf === 5 ? 'selected' : ''}>5 minutes</option></select></label></div>
            <label class="chk"><input type="checkbox" name="blind" ${last.blind ? 'checked' : ''}> Blind mode — hide the symbol and date until the end</label>
            <div class="row"><button class="btn primary">Start replay</button><button class="btn" type="button" id="rpRandom">🎲 Random day</button><button class="btn ghost" type="button" id="rpRandomBlind">🎲 Random blind day</button></div>
            <div class="err"></div>
          </form>
          <div class="info" style="margin-top:12px">The day plays one candle at a time from the 9:30 ET open. You can buy, sell or short with market, limit and stop orders, add a bracket, and end whenever you like. Results are saved so you can track your progress. ${window.PD.S.status.alpaca && window.PD.S.status.alpaca.enabled ? 'Real 1-minute history comes from Alpaca.' : 'Without Alpaca keys, days are <b>simulated</b> (realistic shape, not real history).'} <a href="#/learn/replay-practice">How to practice →</a></div>
        </div>
        <div class="panel"><div class="panel-h"><h2>Your replay record</h2></div><div id="rpStats"></div><div id="rpHist"></div></div>
      </div>`;
      const form = $('#rpForm', root);
      form.addEventListener('submit', (e) => { e.preventDefault(); start(Object.fromEntries(new FormData(form))); });
      const rnd = async (blind) => { const r = await api('/replay/random' + (form.symbol.value && !blind ? `?symbol=${encodeURIComponent(form.symbol.value)}` : '')); form.symbol.value = r.symbol; form.date.value = r.date; form.blind.checked = blind; start(Object.fromEntries(new FormData(form))); };
      $('#rpRandom', root).addEventListener('click', () => rnd(false));
      $('#rpRandomBlind', root).addEventListener('click', () => rnd(true));
      const hist = await api('/replay/sessions');
      const n = hist.length, wins = hist.filter((h) => h.pnl > 0).length, tot = hist.reduce((a, h) => a + h.pnl, 0);
      $('#rpStats', root).innerHTML = n ? `<div class="stat-grid" style="margin-bottom:10px">
        <div><span class="l">Sessions</span><span class="v">${n}</span></div><div><span class="l">Profitable</span><span class="v">${((wins / n) * 100).toFixed(0)}%</span></div>
        <div><span class="l">Total P/L</span><span class="v ${tot >= 0 ? 'up' : 'down'}">${money(tot, true)}</span></div><div><span class="l">Avg / session</span><span class="v">${money(tot / n, true)}</span></div></div>` : '';
      $('#rpHist', root).innerHTML = n ? `<div class="tbl-wrap"><table><thead><tr><th>Played</th><th>Day</th><th class="n">Trades</th><th class="n">P/L</th><th class="n">Max DD</th><th></th></tr></thead><tbody>
        ${hist.map((h) => `<tr><td>${when(h.created_at)}</td><td><b>${esc(h.symbol)}</b> ${esc(h.date)}${h.blind ? ' <span class="tag">blind</span>' : ''}${h.note ? `<span class="sub">${esc(h.note.slice(0, 60))}</span>` : ''}</td><td class="n">${h.trades}</td>
          <td class="n ${h.pnl >= 0 ? 'up' : 'down'}">${money(h.pnl, true)}</td><td class="n">${h.max_dd.toFixed(2)}%</td><td class="n"><button class="btn sm ghost" data-del="${h.id}">×</button></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">No sessions yet. Try a random blind day.</div>';
      $('#rpHist', root).addEventListener('click', async (e) => { const b = e.target.closest('[data-del]'); if (b) { await api('/replay/sessions/' + b.dataset.del, { method: 'DELETE' }); setup(); } });
    }

    // ---------- session ----------
    async function start(cfg) {
      cfg.symbol = String(cfg.symbol).trim().toUpperCase();
      cfg.cash = Number(cfg.cash) || 25000;
      cfg.tf = Number(cfg.tf) || 1;
      cfg.blind = cfg.blind === 'on' || cfg.blind === true;
      LS.set('replayCfg', cfg);
      const err = $('.err', root);
      if (err) err.textContent = 'Loading day…';
      let data;
      try { data = await api(`/replay/data?symbol=${encodeURIComponent(cfg.symbol)}&date=${cfg.date}`); } catch (e) { if (err) err.textContent = e.message; return; }
      session = new Session(cfg, data);
    }

    class Session {
      constructor(cfg, data) {
        this.cfg = cfg; this.data = data;
        this.minute = data.session;
        this.i = 0; // number of session minute bars revealed
        this.cash = cfg.cash; this.pos = 0; this.avg = 0; this.realized = 0;
        this.orders = []; this.log = []; this.markers = []; this.eq = []; this.peak = cfg.cash; this.maxDD = 0;
        this.playing = false; this.speed = LS.get('replaySpeed', 2);
        this.oid = 0;
        this.render();
        this.reveal(cfg.tf === 5 ? 5 : 1);
        $('#rpQty', root).value = Math.max(1, Math.floor((cfg.cash * 0.25) / this.last().close));
      }
      label() { return this.cfg.blind ? 'Mystery stock' : `${this.data.symbol} · ${this.data.date}`; }
      render() {
        root.innerHTML = `<div class="trade-grid replay">
          <section class="stack" style="grid-column:1/3">
            <div class="panel">
              <div class="panel-h"><div class="quote-h"><span class="s">${esc(this.label())}</span><span class="p mono" id="rpPx"></span><span class="mono muted" id="rpClock"></span></div>
                <div class="row">
                  <button class="btn sm primary" id="rpPlay">▶ Play</button>
                  <button class="btn sm" id="rpStep" title="Next candle">⏭ 1 bar</button>
                  <button class="btn sm" id="rpSkip" title="Jump 15 minutes">+15m</button>
                  <div class="seg" id="rpSpeed">${SPEEDS.map((s) => `<button data-s="${s}" class="${s === this.speed ? 'on' : ''}">${s}×</button>`).join('')}</div>
                  <button class="btn sm danger" id="rpEnd">End session</button>
                </div></div>
              <div class="rp-progress"><div id="rpBar"></div></div>
              <div id="rpChart"></div>
            </div>
          </section>
          <section class="panel ticket-col"><div class="ticket">
            <div class="panel-h"><h2>Replay ticket</h2><span class="tag">practice</span></div>
            <div class="stat-grid" id="rpAcct"></div>
            <div class="grid2"><label class="f">Shares<input id="rpQty" type="number" min="1" step="1" value="100"></label>
              <label class="f">Order type<select id="rpType"><option value="market">Market</option><option value="limit">Limit</option><option value="stop">Stop</option></select></label></div>
            <label class="f" id="rpPxWrap" hidden>Price<input id="rpLim" type="number" step="0.01"></label>
            <details class="adv"><summary>Bracket (stop / target)</summary><div class="grid2"><label class="f">Stop-loss<input id="rpSl" type="number" step="0.01"></label><label class="f">Take-profit<input id="rpTp" type="number" step="0.01"></label></div>
              <div class="row"><label class="f" style="flex:1">Risk % of account<input id="rpRisk" type="number" step="0.1" value="1"></label><button class="btn sm" id="rpSize" type="button" style="align-self:end">Size by risk</button></div></details>
            <div class="seg full"><button class="btn buy" id="rpBuy" style="border-radius:6px">Buy</button><button class="btn sell" id="rpSell" style="border-radius:6px">Sell / Short</button></div>
            <button class="btn" id="rpFlat">Flatten position</button>
            <div class="err" id="rpErr"></div>
            <div class="panel-h" style="margin:6px 0 0"><h2>Working orders</h2></div><div id="rpOrders"></div>
            <div class="panel-h" style="margin:6px 0 0"><h2>Fills</h2></div><div id="rpLog" class="rp-log"></div>
          </div></section></div>`;
        this.chart = new window.AdvancedChart($('#rpChart', root), { storeKey: 'replayInds', persistDrawings: false, height: 400 });
        $('#rpPlay', root).addEventListener('click', () => (this.playing ? this.pause() : this.play()));
        $('#rpStep', root).addEventListener('click', () => { this.pause(); this.reveal(this.cfg.tf); });
        $('#rpSkip', root).addEventListener('click', () => { this.pause(); this.reveal(15); });
        $('#rpEnd', root).addEventListener('click', () => this.end());
        $('#rpSpeed', root).addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (!b) return; this.speed = Number(b.dataset.s); LS.set('replaySpeed', this.speed); $$('#rpSpeed button', root).forEach((x) => x.classList.toggle('on', x === b)); if (this.playing) { this.pause(); this.play(); } });
        $('#rpType', root).addEventListener('change', (e) => { $('#rpPxWrap', root).hidden = e.target.value === 'market'; if (!$('#rpLim', root).value) $('#rpLim', root).value = this.last().close.toFixed(2); });
        $('#rpBuy', root).addEventListener('click', () => this.submit('buy'));
        $('#rpSell', root).addEventListener('click', () => this.submit('sell'));
        $('#rpFlat', root).addEventListener('click', () => { if (this.pos) { this.orders = this.orders.filter((o) => !o.bracket); this.marketFill(this.pos > 0 ? 'sell' : 'buy', Math.abs(this.pos), 'Flatten'); } });
        $('#rpSize', root).addEventListener('click', () => {
          const sl = Number($('#rpSl', root).value), p = this.last().close;
          if (!(sl > 0) || sl === p) { $('#rpErr', root).textContent = 'Enter a stop-loss price first'; return; }
          const risk = (this.equity() * (Number($('#rpRisk', root).value) || 1)) / 100;
          $('#rpQty', root).value = Math.max(1, Math.floor(risk / Math.abs(p - sl)));
          $('#rpErr', root).textContent = '';
        });
        $('#rpOrders', root).addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (b) { this.orders = this.orders.filter((o) => o.id !== Number(b.dataset.x)); this.paintSide(); } });
        this.keys = (e) => { if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return; if (e.key === ' ') { e.preventDefault(); this.playing ? this.pause() : this.play(); } else if (e.key === 'ArrowRight') { this.pause(); this.reveal(this.cfg.tf); } };
        document.addEventListener('keydown', this.keys);
      }
      bars() { return aggregate(this.data.context.concat(this.minute.slice(0, this.i)), this.cfg.tf); }
      last() { return this.minute[Math.max(0, this.i - 1)]; }
      play() { this.playing = true; $('#rpPlay', root).textContent = '⏸ Pause'; this.timer = setInterval(() => this.reveal(1), 1000 / this.speed); }
      pause() { this.playing = false; clearInterval(this.timer); const b = $('#rpPlay', root); if (b) b.textContent = '▶ Play'; }
      stop() { if (this.stopped) return; this.stopped = true; this.pause(); document.removeEventListener('keydown', this.keys); if (this.chart) this.chart.destroy(); }
      reveal(n) {
        const first = this.i === 0;
        for (let k = 0; k < n && this.i < this.minute.length; k++) {
          const bar = this.minute[this.i];
          this.i++;
          this.matchOrders(bar);
          this.markEquity(bar);
        }
        const bars = this.bars();
        if (first) this.chart.setData(bars);
        else { const lb = bars[bars.length - 1]; this.chart.update(lb); }
        this.paintSide();
        if (this.i >= this.minute.length) { this.pause(); toast('Session over — the closing bell rang.'); this.end(); }
      }
      equity(price) { const p = price ?? this.last().close; return this.cash + this.pos * p; }
      markEquity(bar) {
        const e = this.equity(bar.close);
        this.eq.push({ time: bar.time, value: e });
        this.peak = Math.max(this.peak, e);
        this.maxDD = Math.min(this.maxDD, ((e - this.peak) / this.peak) * 100);
      }
      submit(side) {
        const err = $('#rpErr', root);
        err.textContent = '';
        const qty = Math.round(Number($('#rpQty', root).value));
        if (!(qty > 0)) { err.textContent = 'Enter a share quantity'; return; }
        const type = $('#rpType', root).value;
        const price = Number($('#rpLim', root).value);
        if (type !== 'market' && !(price > 0)) { err.textContent = 'Enter a price'; return; }
        const p = this.last().close;
        const after = this.pos + (side === 'buy' ? qty : -qty);
        const exposure = Math.abs(after) * p * (after < 0 ? 1.5 : 1);
        if (Math.abs(after) > Math.abs(this.pos) && exposure > this.equity() * 1.0001 + (after < 0 ? 0 : 0)) { err.textContent = `Not enough buying power for ${qty} shares`; return; }
        const sl = Number($('#rpSl', root).value) || null, tp = Number($('#rpTp', root).value) || null;
        const bracket = sl || tp ? { sl, tp } : null;
        if (bracket) {
          const ref = type === 'market' ? p : price;
          if (side === 'buy' && ((sl && sl >= ref) || (tp && tp <= ref))) { err.textContent = 'For a buy, stop must be below and target above the entry'; return; }
          if (side === 'sell' && ((sl && sl <= ref) || (tp && tp >= ref))) { err.textContent = 'For a short, stop must be above and target below the entry'; return; }
        }
        if (type === 'market') { this.marketFill(side, qty, 'Market', bracket); }
        else { this.orders.push({ id: ++this.oid, side, qty, type, price, bracket }); this.paintSide(); }
        $('#rpSl', root).value = ''; $('#rpTp', root).value = '';
      }
      marketFill(side, qty, label, bracket) {
        const p = this.last().close * (1 + (side === 'buy' ? 1 : -1) * 0.0002);
        this.fill(side, qty, Math.round(p * 100) / 100, label, this.last().time, bracket);
      }
      fill(side, qty, price, label, time, bracket) {
        const d = side === 'buy' ? qty : -qty;
        let pnl = null;
        if (this.pos === 0 || Math.sign(this.pos) === Math.sign(d)) {
          this.avg = (Math.abs(this.pos) * this.avg + qty * price) / (Math.abs(this.pos) + qty);
        } else {
          const closing = Math.min(Math.abs(this.pos), qty);
          pnl = closing * (price - this.avg) * Math.sign(this.pos);
          this.realized += pnl;
          if (qty > Math.abs(this.pos)) this.avg = price;
        }
        this.pos += d;
        this.cash -= d * price;
        if (this.pos === 0) { this.avg = 0; this.orders = this.orders.filter((o) => !o.bracket); }
        this.log.push({ t: time, side, qty, price, label, pnl });
        this.markers.push({ time, position: side === 'buy' ? 'belowBar' : 'aboveBar', color: side === 'buy' ? '#26c281' : '#f2546b', shape: side === 'buy' ? 'arrowUp' : 'arrowDown', text: `${side === 'buy' ? 'B' : 'S'} ${qty}` });
        this.chart.setMarkers(this.markers);
        if (bracket && this.pos !== 0) {
          const exit = this.pos > 0 ? 'sell' : 'buy', q = Math.abs(this.pos);
          if (bracket.sl) this.orders.push({ id: ++this.oid, side: exit, qty: q, type: 'stop', price: bracket.sl, bracket: true });
          if (bracket.tp) this.orders.push({ id: ++this.oid, side: exit, qty: q, type: 'limit', price: bracket.tp, bracket: true });
        }
        this.paintSide();
      }
      matchOrders(bar) {
        for (const o of [...this.orders]) {
          if (!this.orders.includes(o)) continue;
          let fillPx = null;
          if (o.type === 'limit') {
            if (o.side === 'buy' && bar.low <= o.price) fillPx = Math.min(bar.open, o.price);
            if (o.side === 'sell' && bar.high >= o.price) fillPx = Math.max(bar.open, o.price);
          } else if (o.type === 'stop') {
            if (o.side === 'buy' && bar.high >= o.price) fillPx = Math.max(bar.open, o.price);
            if (o.side === 'sell' && bar.low <= o.price) fillPx = Math.min(bar.open, o.price);
          }
          if (fillPx == null) continue;
          if (o.bracket) {
            // Bracket legs only close the position; the sibling is cancelled.
            if (this.pos === 0) { this.orders = this.orders.filter((x) => x !== o); continue; }
            o.qty = Math.min(o.qty, Math.abs(this.pos));
            this.orders = this.orders.filter((x) => !x.bracket);
          } else this.orders = this.orders.filter((x) => x !== o);
          this.fill(o.side, o.qty, Math.round(fillPx * 100) / 100, o.bracket ? (o.type === 'stop' ? 'Stop-loss' : 'Take-profit') : o.type === 'stop' ? 'Stop' : 'Limit', bar.time, o.bracket === true ? null : o.bracket);
        }
      }
      paintSide() {
        const p = this.last().close;
        const unreal = this.pos ? (p - this.avg) * this.pos : 0;
        const eq = this.equity();
        const t = new Date(this.last().time * 1000);
        $('#rpPx', root).textContent = px(p);
        $('#rpClock', root).textContent = this.cfg.blind ? `minute ${this.i} of ${this.minute.length}` : t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York' }) + ' ET';
        $('#rpBar', root).style.width = `${(this.i / this.minute.length) * 100}%`;
        $('#rpAcct', root).innerHTML = `
          <div><span class="l">Position</span><span class="v ${this.pos < 0 ? 'down' : ''}">${this.pos}${this.pos ? ` @ ${this.avg.toFixed(2)}` : ''}</span></div>
          <div><span class="l">Unrealized</span><span class="v ${unreal >= 0 ? 'up' : 'down'}">${money(unreal, true)}</span></div>
          <div><span class="l">Realized</span><span class="v ${this.realized >= 0 ? 'up' : 'down'}">${money(this.realized, true)}</span></div>
          <div><span class="l">Equity</span><span class="v">${money(eq)}</span><span class="s">${pct(((eq - this.cfg.cash) / this.cfg.cash) * 100)}</span></div>`;
        $('#rpOrders', root).innerHTML = this.orders.length ? this.orders.map((o) => `<div class="rp-o"><span class="tag ${o.side}">${o.side}</span> ${o.qty} ${o.type} @ ${o.price.toFixed(2)}${o.bracket ? ' <span class="tag">bracket</span>' : ''}<button class="btn sm ghost" data-x="${o.id}">×</button></div>`).join('') : '<div class="faint" style="font-size:12px">None</div>';
        $('#rpLog', root).innerHTML = this.log.length ? [...this.log].reverse().map((l) => `<div class="rp-o"><span class="tag ${l.side}">${l.side}</span> ${l.qty} @ ${l.price.toFixed(2)} <span class="faint">${esc(l.label)}</span>${l.pnl != null ? ` <b class="${l.pnl >= 0 ? 'up' : 'down'}">${money(l.pnl, true)}</b>` : ''}</div>`).join('') : '<div class="faint" style="font-size:12px">No trades yet</div>';
      }
      async end() {
        this.pause();
        if (this.ended) return;
        this.ended = true;
        const p = this.last().close;
        if (this.pos) this.fill(this.pos > 0 ? 'sell' : 'buy', Math.abs(this.pos), Math.round(p * 100) / 100, 'Session end', this.last().time);
        const eq = this.equity(p);
        const pnl = eq - this.cfg.cash;
        const closes = this.log.filter((l) => l.pnl != null);
        const wins = closes.filter((l) => l.pnl > 0).length;
        const dayMove = ((this.minute[this.minute.length - 1].close / this.minute[0].open) - 1) * 100;
        const r = await window.PD.modal(`<h3>Session complete</h3>
          ${this.cfg.blind ? `<div class="info">It was <b>${esc(this.data.symbol)}</b> on <b>${esc(this.data.date)}</b>.</div>` : ''}
          <div class="stat-grid">
            <div><span class="l">P/L</span><span class="v ${pnl >= 0 ? 'up' : 'down'}">${money(pnl, true)}</span><span class="s">${pct((pnl / this.cfg.cash) * 100)}</span></div>
            <div><span class="l">Round trips</span><span class="v">${closes.length}</span><span class="s">${wins} winners</span></div>
            <div><span class="l">Max drawdown</span><span class="v">${this.maxDD.toFixed(2)}%</span></div>
            <div><span class="l">Stock's move</span><span class="v ${dayMove >= 0 ? 'up' : 'down'}">${pct(dayMove)}</span><span class="s">open → ${this.i >= this.minute.length ? 'close' : 'where you stopped'}</span></div>
          </div>
          <label class="f">What did you learn? (saved with the session)<textarea name="note" placeholder="e.g. Chased the open, should have waited for the first pullback to VWAP."></textarea></label>
          <div class="row" style="justify-content:flex-end"><button class="btn ghost" value="cancel">Discard</button><button class="btn primary" value="ok">Save session</button></div>`,
        async (f) => ({ note: new FormData(f).get('note') }));
        if (r) {
          await api('/replay/sessions', { method: 'POST', body: { symbol: this.data.symbol, date: this.data.date, blind: this.cfg.blind, starting_cash: this.cfg.cash, ending_equity: eq, pnl, trades: closes.length, wins, max_dd: this.maxDD, log: this.log, note: r.note } });
          toast('Replay saved', 'ok');
        }
        this.stop();
        session = null;
        setup();
      }
    }

    setup();
    return { destroy() { if (session) session.stop(); } };
  }

  window.PD.views.replay = viewReplay;
})();
