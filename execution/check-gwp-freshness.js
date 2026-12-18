/**
 * check-gwp-freshness.js — v10.49.0 addition.
 *
 * WHY: the GWP crypto scan (repo asterixcomltd/gwp-bots, workflow
 * crypto-scan.yml) is triggered ONLY by GitHub's own `schedule:` cron.
 * GitHub heavily throttles scheduled runs of low-activity repos, so the
 * GWP scan was running only ~1-3 times a DAY instead of every 15 min
 * (evidence: GWP diag.log.json holds 20 entries per scan and only 20-60
 * entries per day since Nov 9). A GWP setup that lives for a few minutes
 * is therefore almost always missed, and the rare one that is caught is
 * caught late — e.g. DOT-USDT on 2026-12-17: candle 07:15, GWP scan
 * 07:40, price already 8.4% above the entry level, so MVS's fee-adjusted
 * R:R gate (correctly) refused it. The MVS scan had the same disease
 * until its cron-job.org trigger was fixed (v10.45.0).
 *
 * WHAT: runs as a step of mvs-commands.yml. Reads when the GWP crypto bot
 * last scanned (public raw bots/crypto/state.json -> _lastRunAt) and sends
 * ONE Telegram alert if that is older than GWP_STALE_MIN (default 35 min),
 * a reminder every REMIND_MIN (default 180) while still stale, and a
 * "back" message when it recovers. Same no-spam policy and the same
 * decision function as check-scan-freshness.js (reused, unit-tested).
 *
 * SAFE: read-only. Never touches signals, positions or Bybit. A network
 * failure or unreadable data => no alert and no state change (never a
 * false alarm). Exit code is always 0 so it can never fail the workflow.
 */
const fs = require('fs');
const path = require('path');
const { decide, REMIND_MIN } = require('./check-scan-freshness');

const GWP_STATE_URL = process.env.GWP_STATE_URL ||
  'https://raw.githubusercontent.com/asterixcomltd/gwp-bots/main/bots/crypto/state.json';
const ALERT_FILE = path.join(__dirname, 'gwp-freshness-alert-state.json');
const GWP_STALE_MIN = Number(process.env.GWP_STALE_MIN) || 35;

const loadJSON = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const toMs = (v) => { const t = new Date(v).getTime(); return Number.isFinite(t) ? t : null; };
const fmtAge = (min) => (min >= 120 ? `${(min / 60).toFixed(1)} h` : `${min} min`);

// Network step: ms of the GWP bot's last scan, or null when unreadable.
const fetchGwpLastScanMs = async (url = GWP_STATE_URL) => {
  try {
    const axios = require('axios');
    const res = await axios.get(`${url}?nocache=${Date.now()}`, {
      timeout: 10000,
      transformResponse: [(d) => d],
      validateStatus: (st) => st === 200,
    });
    const state = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    return state && state._lastRunAt ? toMs(state._lastRunAt) : null;
  } catch (e) {
    console.error('[check-gwp-freshness] could not read GWP state (no alert):', e.message);
    return null;
  }
};

const message = (action, ageMin, staleMin = GWP_STALE_MIN) => {
  if (action === 'recovered') {
    return `✅ *GWP crypto scanning is back* — last scan ${fmtAge(ageMin)} ago.`;
  }
  return (
    `${action === 'remind' ? '⏰ *Reminder: GWP crypto scanning still stalled*' : '⚠️ *GWP crypto scanning has gone quiet*'}\n\n` +
    `The GWP crypto bot last scanned ~${fmtAge(ageMin)} ago (normal is every 15 min, alert after ${staleMin} min).\n\n` +
    `Why it matters: GWP setups only last minutes. When GWP scans rarely, its signals are missed or arrive late, and MVS then (correctly) refuses them. MVS's own scans and your open trades are NOT affected.\n\n` +
    `Fix, in this order:\n` +
    `1) cron-job.org → "GWP Crypto Scan Trigger": enabled? every 15 min? last result 204?\n` +
    `2) GitHub (asterixcomltd/gwp-bots) → Actions → GWP Crypto — Scan: any red runs?\n` +
    `3) The GitHub token used by that cron-job.org job still valid (token expiry)?`
  );
};

const sendTelegram = async (text) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error('[check-gwp-freshness] No Telegram credentials — logging only:', text.replace(/\n/g, ' | '));
    return false;
  }
  try {
    const axios = require('axios');
    await axios.post(`https://api.telegram.org/bot${token}/sendMessage`,
      { chat_id: chatId, text, parse_mode: 'Markdown' }, { timeout: 15000 });
    return true;
  } catch (err) {
    console.error('[check-gwp-freshness] Telegram send failed:', err.message);
    return false;
  }
};

const run = async ({
  nowMs = Date.now(), fetchLast = fetchGwpLastScanMs, send = sendTelegram,
  write = true, alertFile = ALERT_FILE, staleMin = GWP_STALE_MIN,
} = {}) => {
  const lastMs = await fetchLast();
  const prev = loadJSON(alertFile, { lastState: 'ok' });
  const d = decide({ nowMs, lastMs, prev, staleMin, remindMin: REMIND_MIN });
  console.log(`[check-gwp-freshness] state=${d.current}` +
    `${d.ageMin != null ? ` (last GWP scan ~${d.ageMin} min ago)` : ' (no GWP scan time readable)'}` +
    `, previous=${prev.lastState}, action=${d.action}`);

  if (d.action === 'none' && d.current === prev.lastState) return d;
  if (d.current === 'unknown') return d; // never change state on unreadable data

  let sent = true;
  if (d.action !== 'none') sent = await send(message(d.action, d.ageMin, staleMin));

  if (write) {
    const next = { lastState: d.current, updatedAt: new Date(nowMs).toISOString(), lastAlertAt: prev.lastAlertAt || null };
    if (d.action === 'alert' || d.action === 'remind') {
      if (sent) next.lastAlertAt = new Date(nowMs).toISOString();
      // if the send failed, stay in the previous state so the next run retries
      if (!sent && d.action === 'alert') next.lastState = prev.lastState;
    }
    if (d.action === 'recovered' && !sent) next.lastState = 'stale'; // retry the recovery message
    if (d.action === 'recovered' && sent) next.lastAlertAt = null;
    try { fs.writeFileSync(alertFile, JSON.stringify(next, null, 2)); } catch (e) {
      console.error('[check-gwp-freshness] could not write alert state:', e.message);
    }
  }
  return d;
};

if (require.main === module) {
  run().then(() => process.exit(0)).catch((e) => {
    console.error('[check-gwp-freshness] non-fatal error:', e.message);
    process.exit(0);
  });
}

module.exports = { message, run, fetchGwpLastScanMs, GWP_STALE_MIN };
