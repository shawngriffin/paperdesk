'use strict';
// US equity market calendar / session logic (America/New_York).

const HOLIDAYS = new Set([
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19',
  '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18',
  '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
  '2028-01-17', '2028-02-21', '2028-04-14', '2028-05-29', '2028-06-19', '2028-07-04',
  '2028-09-04', '2028-11-23', '2028-12-25',
]);
const EARLY_CLOSE = new Set(['2026-11-27', '2026-12-24', '2027-11-26', '2028-07-03', '2028-11-24']);

// 'real' = obey the NYSE calendar; 'always' = market always open (handy for simulated data).
function mode() {
  if (process.env.MARKET_HOURS) return process.env.MARKET_HOURS;
  const live = process.env.FINNHUB_API_KEY && process.env.DATA_MODE !== 'sim';
  return live ? 'real' : 'always';
}

let override = null; // { ts, session } from Finnhub market-status

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
});
function nyParts(d = new Date()) {
  const p = {};
  for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute) };
}
function nyToUtc(dateStr, h, m = 0) {
  const [Y, M, D] = dateStr.split('-').map(Number);
  for (const off of [4, 5]) {
    const t = Date.UTC(Y, M - 1, D, h + off, m);
    const p = nyParts(new Date(t));
    if (p.date === dateStr && p.hour === h && p.minute === m) return t;
  }
  return Date.UTC(Y, M - 1, D, h + 5, m);
}
function addDays(dateStr, n) {
  const [Y, M, D] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(Y, M - 1, D + n)).toISOString().slice(0, 10);
}
function weekday(dateStr) { return new Date(dateStr + 'T12:00:00Z').getUTCDay(); }
function isTradingDay(dateStr) { const w = weekday(dateStr); return w > 0 && w < 6 && !HOLIDAYS.has(dateStr); }
function closeHour(dateStr) { return EARLY_CLOSE.has(dateStr) ? 13 : 16; }

function computedSession(now) {
  const p = nyParts(new Date(now));
  if (!isTradingDay(p.date)) return 'closed';
  const mins = p.hour * 60 + p.minute;
  const close = closeHour(p.date) * 60;
  const postEnd = close === 780 ? 17 * 60 : 20 * 60;
  if (mins >= 240 && mins < 570) return 'pre';
  if (mins >= 570 && mins < close) return 'regular';
  if (mins >= close && mins < postEnd) return 'post';
  return 'closed';
}

function session(now = Date.now()) {
  if (mode() === 'always') return 'regular';
  if (override && now - override.ts < 10 * 60000) return override.session;
  return computedSession(now);
}

function setOverride(fh) {
  if (!fh || typeof fh !== 'object') return;
  const map = { 'pre-market': 'pre', regular: 'regular', 'post-market': 'post' };
  override = { ts: Date.now(), session: fh.isOpen || fh.session ? (map[fh.session] || 'closed') : 'closed' };
}

// Next time a "day" order should expire.
function nextClose(extended = false, now = Date.now()) {
  if (mode() === 'always') return now + 24 * 3600e3;
  const today = nyParts(new Date(now)).date;
  for (let i = 0; i < 14; i++) {
    const d = addDays(today, i);
    if (!isTradingDay(d)) continue;
    const ch = closeHour(d);
    const t = nyToUtc(d, extended ? ch + 4 : ch, 0);
    if (t > now) return t;
  }
  return now + 24 * 3600e3;
}

function nextOpen(now = Date.now()) {
  if (mode() === 'always') return now;
  const today = nyParts(new Date(now)).date;
  for (let i = 0; i < 14; i++) {
    const d = addDays(today, i);
    if (!isTradingDay(d)) continue;
    const t = nyToUtc(d, 9, 30);
    if (t > now) return t;
  }
  return null;
}

function startOfNyDay(now = Date.now()) { return nyToUtc(nyParts(new Date(now)).date, 0, 0); }
function nyDate(ts = Date.now()) { return nyParts(new Date(ts)).date; }
function optionExpiryTs(dateStr) { return nyToUtc(dateStr, 16, 0); }

module.exports = {
  mode, session, setOverride, nextClose, nextOpen, startOfNyDay, nyDate, nyParts,
  nyToUtc, addDays, weekday, isTradingDay, optionExpiryTs,
};
