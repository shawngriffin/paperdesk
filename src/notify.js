'use strict';
// Push notifications: ntfy (self-hosted or ntfy.sh) and generic/Discord webhooks.
const db = require('./db');

function config() {
  let c = {};
  try { c = JSON.parse(db.getMeta('notify') || '{}'); } catch { /* ignore */ }
  return { ntfy_url: '', ntfy_token: '', webhook_url: '', fills: true, alerts: true, expiry: true, rejects: true, ...c };
}
function save(c) { db.setMeta('notify', JSON.stringify({ ...config(), ...c })); }

async function send(title, message, { tags = [], priority = 3, kind = 'alerts' } = {}) {
  const c = config();
  if (kind && c[kind] === false) return { skipped: true };
  const results = [];
  if (c.ntfy_url) {
    try {
      const headers = { Title: title.replace(/[^\x20-\x7E]/g, ''), Priority: String(priority), Tags: tags.join(',') };
      if (c.ntfy_token) headers.Authorization = `Bearer ${c.ntfy_token}`;
      const r = await fetch(c.ntfy_url, { method: 'POST', body: message, headers, signal: AbortSignal.timeout(8000) });
      results.push({ ntfy: r.status });
    } catch (e) { results.push({ ntfy: e.message }); }
  }
  if (c.webhook_url) {
    try {
      const r = await fetch(c.webhook_url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ content: `**${title}**\n${message}`, text: `${title}\n${message}`, title, message }),
      });
      results.push({ webhook: r.status });
    } catch (e) { results.push({ webhook: e.message }); }
  }
  return results;
}

module.exports = { config, save, send };
