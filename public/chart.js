/* AdvancedChart — candlesticks + volume + indicator overlays/panes + drawings + trade markers + explainers. */
(function () {
  'use strict';
  const REG = () => window.Indicators.REGISTRY;
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
  const QUICK = {
    sma: 'Rising line + price above = uptrend. Pullbacks often bounce off it.',
    ema: 'Faster average. Short-term trend; 9/21 crossovers for swing timing.',
    vwap: 'Intraday fair price. Above = buyers in control today.',
    bb: 'Bands = ±2 std dev. Narrow "squeeze" → big move coming. Touches are not automatic signals in trends.',
    keltner: 'ATR-based channel. Close outside = momentum. BB inside KC = squeeze.',
    donchian: 'N-bar high/low. Close above the top = breakout.',
    psar: 'Dots below price = uptrend, above = downtrend. Use as a trailing stop.',
    ichimoku: 'Price above the cloud (Span A/B) = bullish; inside = no trend.',
    rsi: '>70 stretched up, <30 stretched down. In uptrends RSI holds above ~40.',
    macd: 'MACD above signal = bullish momentum. Histogram shrinking = momentum fading.',
    stoch: '>80 / <20 extremes. %K crossing %D in the zone = timing signal (best in ranges).',
    willr: 'Above −20 overbought, below −80 oversold. Fast pullback timing.',
    cci: 'Beyond ±100 = strong momentum. Trend traders buy breaks above +100.',
    adx: 'ADX < 20 = no trend (use range tools); > 25 = trending. +DI > −DI = bulls lead.',
    atr: 'Average bar size in $. Set stops 1.5–3 ATR away; size positions by it.',
    mfi: 'Volume-weighted RSI. Divergences flag moves without money behind them.',
    obv: 'Watch the slope: rising OBV on flat price = accumulation.',
    chaikin: 'Momentum of money flow (A/D line). Above 0 = buying pressure accelerating.',
    cmf: '>0 net buying, <0 net selling over 20 bars. ±0.1 is meaningful.',
  };
  const GROUPS = [
    ['Trend overlays', ['sma', 'ema', 'vwap', 'psar', 'ichimoku']],
    ['Volatility bands', ['bb', 'keltner', 'donchian']],
    ['Momentum (panes)', ['rsi', 'macd', 'stoch', 'willr', 'cci']],
    ['Trend strength & risk', ['adx', 'atr']],
    ['Volume flow', ['obv', 'chaikin', 'cmf', 'mfi']],
  ];
  let uid = 0;

  class AdvancedChart {
    constructor(el, opts = {}) {
      this.el = el;
      this.opts = { height: 420, storeKey: 'chartInds', persistDrawings: true, explain: true, ...opts };
      this.symbol = opts.symbol || null;
      this.inds = lsGet(this.opts.storeKey, [{ id: 'sma', params: { n: 50 } }, { id: 'ema', params: { n: 20 } }]);
      this.bars = [];
      this.overlaySeries = [];
      this.panes = [];
      this.drawings = [];
      this.drawObjs = [];
      this.tool = null;
      this.pending = null;
      this.markers = [];
      this.showVolume = lsGet(this.opts.storeKey + ':vol', true);
      this.id = ++uid;
      this.build();
    }

    build() {
      this.el.innerHTML = `
        <div class="ac-toolbar">
          <div class="ac-menu-wrap"><button class="btn sm" data-ac="menu">ƒx Indicators</button><div class="ac-menu" hidden></div></div>
          <div class="ac-chips"></div>
          <div class="row" style="margin-left:auto;gap:6px">
            <button class="btn sm ghost" data-ac="vol" title="Toggle volume">Vol</button>
            ${this.opts.persistDrawings ? `<button class="btn sm ghost" data-ac="hline" title="Click the chart to place a horizontal line (support/resistance)">― Level</button>
            <button class="btn sm ghost" data-ac="trend" title="Click two points to draw a trend line">╱ Trend</button>
            <button class="btn sm ghost" data-ac="clear" title="Delete all drawings for this symbol">Clear</button>` : ''}
          </div>
        </div>
        <div class="ac-main" style="height:${this.opts.height}px"></div>
        <div class="ac-panes"></div>
        <div class="ac-hint faint"></div>
        ${this.opts.explain ? '<div class="ac-explain"></div>' : ''}`;
      this.mainEl = this.el.querySelector('.ac-main');
      this.chart = this.makeChart(this.mainEl, true);
      this.candles = this.chart.addCandlestickSeries({ upColor: css('--up'), downColor: css('--down'), wickUpColor: css('--up'), wickDownColor: css('--down'), borderVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 } });
      this.volume = this.chart.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
      this.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      this.chart.timeScale().subscribeVisibleLogicalRangeChange((r) => { if (r) for (const p of this.panes) p.chart.timeScale().setVisibleLogicalRange(r); });
      this.chart.subscribeClick((p) => this.onClick(p));
      this.el.addEventListener('click', (e) => this.onUi(e));
      this.renderMenu();
      this.renderChips();
    }

    makeChart(el, main) {
      return window.LightweightCharts.createChart(el, {
        autoSize: true,
        layout: { background: { type: 'solid', color: 'transparent' }, textColor: css('--muted'), fontFamily: 'IBM Plex Mono, ui-monospace, monospace', fontSize: 11 },
        grid: { vertLines: { color: css('--line') }, horzLines: { color: css('--line') } },
        rightPriceScale: { borderColor: css('--line'), minimumWidth: 78 },
        timeScale: {
          borderColor: css('--line'), timeVisible: true, secondsVisible: false, visible: main,
          tickMarkFormatter: (t, type) => {
            const d = new Date(t * 1000);
            if (type <= 1) return d.toLocaleDateString([], { year: 'numeric', month: 'short' });
            if (type === 2) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
            return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          },
        },
        localization: { timeFormatter: (t) => new Date(t * 1000).toLocaleString([], { month: 'short', day: 'numeric', year: '2-digit', hour: '2-digit', minute: '2-digit' }) },
        crosshair: { mode: 0 },
        handleScroll: main, handleScale: main,
      });
    }

    // ---------- data ----------
    setData(bars, { fit = true } = {}) {
      this.bars = bars.slice();
      this.candles.setData(this.bars);
      this.paintVolume();
      this.renderIndicators();
      this.applyMarkers();
      if (fit) this.chart.timeScale().fitContent();
      this.renderExplain();
    }
    paintVolume() {
      const up = 'rgba(38,194,129,.35)', dn = 'rgba(242,84,107,.35)';
      this.volume.setData(this.showVolume ? this.bars.map((b) => ({ time: b.time, value: b.volume || 0, color: b.close >= b.open ? up : dn })) : []);
    }
    // Live update of the last (or a new) bar.
    update(bar) {
      const last = this.bars[this.bars.length - 1];
      if (last && bar.time < last.time) return;
      if (last && bar.time === last.time) this.bars[this.bars.length - 1] = bar; else this.bars.push(bar);
      try { this.candles.update(bar); } catch { return; }
      if (this.showVolume) this.volume.update({ time: bar.time, value: bar.volume || 0, color: bar.close >= bar.open ? 'rgba(38,194,129,.35)' : 'rgba(242,84,107,.35)' });
      const now = Date.now();
      if (!this.lastIndUpdate || now - this.lastIndUpdate > 900) { this.lastIndUpdate = now; this.updateIndicatorsTail(); }
    }
    lastBar() { return this.bars[this.bars.length - 1] || null; }

    // ---------- indicators ----------
    save() { lsSet(this.opts.storeKey, this.inds); }
    computeInd(ind) {
      const def = REG()[ind.id];
      const params = { ...def.params, ...(ind.params || {}) };
      return { def, params, out: def.calc(this.bars, params) };
    }
    toSeriesData(arr, color) {
      return this.bars.map((b, i) => (arr[i] == null || Number.isNaN(arr[i]) ? { time: b.time } : color ? { time: b.time, value: arr[i], color: color(arr[i], i) } : { time: b.time, value: arr[i] }));
    }
    renderIndicators() {
      for (const s of this.overlaySeries) this.chart.removeSeries(s.series);
      this.overlaySeries = [];
      for (const p of this.panes) p.chart.remove();
      this.panes = [];
      this.el.querySelector('.ac-panes').innerHTML = '';
      if (!this.bars.length) return;
      for (const ind of this.inds) {
        const def = REG()[ind.id];
        if (!def) continue;
        const { params, out } = this.computeInd(ind);
        const lines = def.lines(params);
        if (!def.pane) {
          for (const l of lines) {
            const series = this.chart.addLineSeries({
              color: l.color, lineWidth: l.dots ? 1 : 1.5, lineStyle: l.dashed ? 2 : 0, priceLineVisible: false, lastValueVisible: false,
              crosshairMarkerVisible: false, title: '', lineVisible: !l.dots, pointMarkersVisible: !!l.dots, pointMarkersRadius: 1.6,
            });
            series.setData(this.toSeriesData(out[l.key]));
            this.overlaySeries.push({ ind, key: l.key, series });
          }
        } else {
          const wrap = document.createElement('div');
          wrap.className = 'ac-pane';
          wrap.innerHTML = `<div class="ac-pane-label">${escH(lines.map((l) => l.title).filter(Boolean).join(' · '))}</div><div class="ac-pane-chart"></div>`;
          this.el.querySelector('.ac-panes').append(wrap);
          const chart = this.makeChart(wrap.querySelector('.ac-pane-chart'), false);
          const series = [];
          for (const l of lines) {
            let s;
            if (l.hist) {
              s = chart.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false });
              s.setData(this.toSeriesData(out[l.key], (v) => (v >= 0 ? 'rgba(38,194,129,.55)' : 'rgba(242,84,107,.55)')));
            } else {
              s = chart.addLineSeries({ color: l.color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false });
              s.setData(this.toSeriesData(out[l.key]));
            }
            series.push({ key: l.key, series: s, hist: l.hist });
          }
          const host = series.find((x) => !x.hist) || series[0];
          for (const lv of def.levels || []) host.series.createPriceLine({ price: lv, color: css('--faint'), lineStyle: 2, lineWidth: 1, axisLabelVisible: false });
          if (def.range) host.series.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: def.range[0], maxValue: def.range[1] } }) });
          const r = this.chart.timeScale().getVisibleLogicalRange();
          if (r) chart.timeScale().setVisibleLogicalRange(r);
          this.panes.push({ ind, chart, series });
        }
      }
    }
    updateIndicatorsTail() {
      // Recompute and push only the last few points (cheap enough at 1 Hz for thousands of bars).
      const n = this.bars.length;
      for (const ind of this.inds) {
        const def = REG()[ind.id];
        if (!def) continue;
        const { out } = this.computeInd(ind);
        const targets = def.pane ? (this.panes.find((p) => p.ind === ind) || { series: [] }).series : this.overlaySeries.filter((s) => s.ind === ind);
        for (const t of targets) {
          const arr = out[t.key];
          for (let i = Math.max(0, n - 2); i < n; i++) {
            const v = arr[i];
            const b = this.bars[i];
            try {
              if (v == null) t.series.update({ time: b.time });
              else if (t.hist) t.series.update({ time: b.time, value: v, color: v >= 0 ? 'rgba(38,194,129,.55)' : 'rgba(242,84,107,.55)' });
              else t.series.update({ time: b.time, value: v });
            } catch { /* ignore */ }
          }
        }
      }
    }
    addIndicator(id, params) {
      const def = REG()[id];
      if (!def) return;
      this.inds.push({ id, params: { ...def.params, ...(params || {}) } });
      this.save(); this.renderIndicators(); this.renderChips(); this.renderMenu(); this.renderExplain();
    }
    removeIndicator(i) { this.inds.splice(i, 1); this.save(); this.renderIndicators(); this.renderChips(); this.renderMenu(); this.renderExplain(); }

    renderMenu() {
      const menu = this.el.querySelector('.ac-menu');
      const active = new Set(this.inds.map((x) => x.id));
      menu.innerHTML = GROUPS.map(([g, ids]) => `<div class="ac-group"><div class="ac-gt">${g}</div>${ids.map((id) => {
        const d = REG()[id];
        return `<button class="ac-item ${active.has(id) ? 'on' : ''}" data-add="${id}"><b>${d.short}</b><span>${escH(d.name)}</span>${d.volume ? '<i title="Uses volume">vol</i>' : ''}</button>`;
      }).join('')}</div>`).join('') + '<div class="faint" style="font-size:11px;padding:6px 8px">Click again to add another copy with different settings (e.g. SMA 50 and SMA 200).</div>';
    }
    renderChips() {
      this.el.querySelector('.ac-chips').innerHTML = this.inds.map((ind, i) => {
        const d = REG()[ind.id];
        if (!d) return '';
        const p = Object.values(ind.params || {}).join(',');
        const color = (d.lines(ind.params)[0] || {}).color || css('--muted');
        return `<span class="ac-chip"><i style="background:${color}"></i>${d.short}${p ? ` ${escH(p)}` : ''}
          <button data-edit-ind="${i}" title="Settings">⚙</button><button data-help-ind="${ind.id}" title="What is this?">?</button><button data-rm-ind="${i}" title="Remove">×</button></span>`;
      }).join('');
      const vb = this.el.querySelector('[data-ac=vol]');
      if (vb) vb.classList.toggle('on', this.showVolume);
    }
    renderExplain() {
      const box = this.el.querySelector('.ac-explain');
      if (!box) return;
      const seen = new Set();
      const ids = this.inds.map((x) => x.id).filter((id) => (seen.has(id) ? false : seen.add(id)));
      if (!ids.length) { box.innerHTML = '<div class="faint" style="font-size:12px">Add an indicator from <b>ƒx Indicators</b>. Each one gets a plain-English explanation here.</div>'; return; }
      const lessons = (window.LEARN && window.LEARN.lessons) || [];
      box.innerHTML = ids.map((id) => {
        const d = REG()[id];
        const lesson = lessons.find((l) => l.indicator === id);
        const last = this.readout(id);
        return `<div class="ac-ex"><div class="ac-ex-h"><b>${escH(d.name)}</b>${last ? `<span class="mono ac-ex-v">${last}</span>` : ''}</div>
          <div class="ac-ex-b">${escH(QUICK[id] || '')}${lesson ? ` <a href="#/learn/${lesson.id}">Full lesson →</a>` : ''}</div></div>`;
      }).join('');
    }
    // Live interpretation of the latest value.
    readout(id) {
      const ind = this.inds.find((x) => x.id === id);
      if (!ind || !this.bars.length) return '';
      const { out } = this.computeInd(ind);
      const i = this.bars.length - 1;
      const c = this.bars[i].close;
      const f = (x, d = 2) => (x == null ? '—' : Number(x).toFixed(d));
      switch (id) {
        case 'rsi': { const v = out.value[i]; return v == null ? '' : `${f(v, 1)} · ${v > 70 ? 'overbought' : v < 30 ? 'oversold' : v > 50 ? 'bullish side' : 'bearish side'}`; }
        case 'macd': { const m = out.macd[i], s = out.signal[i]; return m == null || s == null ? '' : `${m > s ? 'above' : 'below'} signal · ${m > 0 ? 'above' : 'below'} zero`; }
        case 'stoch': { const k = out.k[i]; return k == null ? '' : `%K ${f(k, 0)} · ${k > 80 ? 'overbought' : k < 20 ? 'oversold' : 'neutral'}`; }
        case 'adx': { const a = out.adx[i]; return a == null ? '' : `ADX ${f(a, 0)} · ${a < 20 ? 'no trend' : a < 25 ? 'weak trend' : a < 40 ? 'trending' : 'strong trend'} · ${out.pdi[i] > out.mdi[i] ? 'bulls lead' : 'bears lead'}`; }
        case 'bb': { const p = out.pctB[i], bw = out.bandwidth[i]; return p == null ? '' : `%B ${f(p, 2)} · width ${f(bw, 1)}%`; }
        case 'psar': { const t = out.trend[i]; return t == null ? '' : t > 0 ? 'dots below → uptrend' : 'dots above → downtrend'; }
        case 'atr': { const v = out.value[i]; return v == null ? '' : `$${f(v)} (${f((v / c) * 100, 1)}% of price)`; }
        case 'sma': case 'ema': case 'vwap': { const v = out.value[i]; return v == null ? '' : `${f(v)} · price ${c >= v ? 'above' : 'below'}`; }
        case 'cci': case 'willr': case 'mfi': { const v = out.value[i]; return v == null ? '' : f(v, 1); }
        case 'chaikin': case 'obv': { const v = out.value[i], p = out.value[i - 5]; return v == null || p == null ? '' : `${v > p ? 'rising' : 'falling'} over 5 bars${id === 'chaikin' ? ` · ${v > 0 ? 'above' : 'below'} 0` : ''}`; }
        case 'cmf': { const v = out.value[i]; return v == null ? '' : `${f(v, 3)} · ${v > 0.1 ? 'strong buying' : v < -0.1 ? 'strong selling' : v > 0 ? 'mild buying' : 'mild selling'}`; }
        case 'donchian': case 'keltner': { const u = out.upper[i], l = out.lower[i]; return u == null ? '' : c > u ? 'above upper → breakout' : c < l ? 'below lower → breakdown' : 'inside channel'; }
        case 'ichimoku': { const a = out.spanA[i], b = out.spanB[i]; if (a == null || b == null) return ''; return c > Math.max(a, b) ? 'above cloud → bullish' : c < Math.min(a, b) ? 'below cloud → bearish' : 'inside cloud'; }
        default: return '';
      }
    }

    async editIndicator(i) {
      const ind = this.inds[i];
      const def = REG()[ind.id];
      const keys = Object.keys(def.params);
      if (!keys.length) return;
      const labels = { n: 'Period', k: 'Std devs / %K smoothing', d: '%D smoothing', fast: 'Fast', slow: 'Slow', signal: 'Signal', step: 'Acceleration step', max: 'Max acceleration', mult: 'ATR multiple' };
      const html = `<h3>${escH(def.name)} settings</h3>${keys.map((k) => `<label class="f">${labels[k] || k}<input name="${k}" type="number" step="any" value="${ind.params[k] ?? def.params[k]}"></label>`).join('')}
        <div class="err"></div><div class="row" style="justify-content:flex-end"><button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="ok">Apply</button></div>`;
      const r = await window.PD.modal(html, async (f) => Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, Number(v)])));
      if (r && typeof r === 'object') { ind.params = r; this.save(); this.renderIndicators(); this.renderChips(); this.renderExplain(); }
    }

    // ---------- UI ----------
    onUi(e) {
      const t = e.target.closest('button');
      if (!t || !this.el.contains(t)) {
        if (!e.target.closest('.ac-menu-wrap')) this.el.querySelector('.ac-menu').hidden = true;
        return;
      }
      if (t.dataset.ac === 'menu') { const m = this.el.querySelector('.ac-menu'); m.hidden = !m.hidden; return; }
      if (t.dataset.add) { this.addIndicator(t.dataset.add); this.el.querySelector('.ac-menu').hidden = true; return; }
      if (t.dataset.rmInd) { this.removeIndicator(Number(t.dataset.rmInd)); return; }
      if (t.dataset.editInd) { this.editIndicator(Number(t.dataset.editInd)); return; }
      if (t.dataset.helpInd) { const l = (window.LEARN.lessons || []).find((x) => x.indicator === t.dataset.helpInd); if (l) location.hash = `#/learn/${l.id}`; return; }
      if (t.dataset.ac === 'vol') { this.showVolume = !this.showVolume; lsSet(this.opts.storeKey + ':vol', this.showVolume); this.paintVolume(); this.renderChips(); return; }
      if (t.dataset.ac === 'hline' || t.dataset.ac === 'trend') { this.setTool(this.tool === t.dataset.ac ? null : t.dataset.ac); return; }
      if (t.dataset.ac === 'clear') { this.clearDrawings(); }
    }
    setTool(tool) {
      this.tool = tool; this.pending = null;
      this.el.querySelectorAll('[data-ac=hline],[data-ac=trend]').forEach((b) => b.classList.toggle('on', b.dataset.ac === tool));
      this.el.querySelector('.ac-hint').textContent = tool === 'hline' ? 'Click the chart at the price level to mark.' : tool === 'trend' ? 'Click the first point of the trend line…' : '';
      this.mainEl.style.cursor = tool ? 'crosshair' : '';
    }
    async onClick(p) {
      if (!this.tool || !p.point) return;
      const price = this.candles.coordinateToPrice(p.point.y);
      if (price == null) return;
      if (this.tool === 'hline') {
        await this.saveDrawing({ kind: 'hline', data: { price: Math.round(price * 100) / 100 } });
        this.setTool(null);
      } else if (this.tool === 'trend') {
        const time = p.time || (this.bars.length ? this.bars[this.bars.length - 1].time : null);
        if (!time) return;
        if (!this.pending) { this.pending = { time, price }; this.el.querySelector('.ac-hint').textContent = 'Now click the second point…'; return; }
        const a = this.pending, b = { time, price };
        if (a.time === b.time) return;
        await this.saveDrawing({ kind: 'trend', data: a.time < b.time ? { a, b } : { a: b, b: a } });
        this.setTool(null);
      }
    }
    async saveDrawing(d) {
      if (this.opts.persistDrawings && this.symbol) {
        const r = await window.PD.api('/drawings', { method: 'POST', body: { symbol: this.symbol, ...d } });
        d.id = r.id;
      }
      this.drawings.push(d);
      this.paintDrawings();
    }
    async loadDrawings() {
      if (!this.opts.persistDrawings || !this.symbol) return;
      try { this.drawings = await window.PD.api('/drawings/' + encodeURIComponent(this.symbol)); } catch { this.drawings = []; }
      this.paintDrawings();
    }
    async clearDrawings() {
      if (this.symbol && this.opts.persistDrawings) await window.PD.api('/drawings/symbol/' + encodeURIComponent(this.symbol), { method: 'DELETE' });
      this.drawings = [];
      this.paintDrawings();
    }
    paintDrawings() {
      for (const o of this.drawObjs) { if (o.line) this.candles.removePriceLine(o.line); if (o.series) this.chart.removeSeries(o.series); }
      this.drawObjs = [];
      for (const d of this.drawings) {
        if (d.kind === 'hline') this.drawObjs.push({ line: this.candles.createPriceLine({ price: d.data.price, color: css('--accent'), lineWidth: 1, lineStyle: 0, axisLabelVisible: true, title: '' }) });
        else if (d.kind === 'trend') {
          const s = this.chart.addLineSeries({ color: css('--link'), lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
          s.setData([{ time: d.data.a.time, value: d.data.a.price }, { time: d.data.b.time, value: d.data.b.price }]);
          this.drawObjs.push({ series: s });
        }
      }
    }

    // ---------- markers ----------
    setMarkers(list) { this.markers = list || []; this.applyMarkers(); }
    applyMarkers() {
      if (!this.bars.length) { this.candles.setMarkers([]); return; }
      const times = this.bars.map((b) => b.time);
      const snap = (t) => { let lo = 0, hi = times.length - 1; if (t < times[0]) return null; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (times[m] <= t) lo = m; else hi = m - 1; } return times[lo]; };
      const ms = this.markers.map((m) => ({ ...m, time: snap(m.time) })).filter((m) => m.time != null).sort((a, b) => a.time - b.time);
      this.candles.setMarkers(ms);
    }

    destroy() { for (const p of this.panes) p.chart.remove(); this.chart.remove(); }
  }

  AdvancedChart.GROUPS = GROUPS;
  AdvancedChart.QUICK = QUICK;
  window.AdvancedChart = AdvancedChart;
})();
