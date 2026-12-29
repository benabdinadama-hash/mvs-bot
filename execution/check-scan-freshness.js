/**
 * check-scan-freshness.js — v10.45.0 addition.
 *
 * WHY: on 2026-12-03 the cron-job.org "MVS Scan Trigger" was found
 * scheduled for 1 January only (a settings slip), so the scan ran ~2-4
 * times a day instead of every 15 min for roughly two weeks — and nothing
 * told anyone. Telegram /status showed "Stale" but only when asked.
 *
 * WHAT: runs as a step of mvs-commands.yml (its own cron-job.org trigger,
 * every 5 min, plus a native schedule backup). Reads when the last scan
 * was committed (state.json._lastRunAt and .ping.json.lastPing, newest
 * wins) and sends a Telegram alert if it is older than
 * SCAN_STALE_MIN (default 35 min = 2 missed 15-min scans + margin).
 *
 * Alert policy (no spam): one alert when it goes stale, one reminder every
 * REMIND_MIN (default 180) while still stale, one "recovered" message.
 * State lives in execution/scan-freshness-alert-state.json.
 *
 * SAFE: read-only on trading data. Never touches signals, positions or
 * Bybit. Missing/unreadable files => no alert (never a false alarm).
 * Exit code is always 0 so it can never fail the commands workflow.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const STATE_FILE = path.join(ROOT, 'state.json');
const PING_FILE = path.join(ROOT, '.ping.json');
const ALERT_FILE = path.join(__dirname, 'scan-freshness-alert-state.json');

const SCAN_STALE_MIN = Number(process.env.SCAN_STALE_MIN) || 35;
const REMIND_MIN = Number(process.env.SCAN_STALE_REMIND_MIN) || 180;

const loadJSON = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

const toMs = (v) => { const t = new Date(v).getTime(); return Number.isFinite(t) ? t : null; };

// Newest known scan time in ms, or null if nothing readable.
const lastScanMs = (state, ping) => {
  const c = [state && toMs(state._lastRunAt), ping && toMs(ping.lastPing)].filter((x) => x != null);
  return c.length ? Math.max(...c) : null;
};

const fmtAge = (min) => (min >= 120 ? `${(min / 60).toFixed(1)} h` : `${min} min`);

// Pure decision function (unit-tested): returns { current, action, ageMin }.
const decide = ({ nowMs, lastMs, prev, staleMin = SCAN_STALE_MIN, remindMin = REMIND_MIN }) => {
  if (lastMs == null) return { current: 'unknown', action: 'none', ageMin: null };
  const ageMin = Math.max(0, Math.round((nowMs - lastMs) / 60000));
  const stale = ageMin > staleMin;
  const p = prev || { lastState: 'ok' };
  if (stale && p.lastState !== 'stale') return { current: 'stale', action: 'alert', ageMin };
  if (stale) {
    const sinceAlert = p.lastAlertAt ? (nowMs - toMs(p.lastAlertAt)) / 60000 : Infinity;
    return { current: 'stale', action: sinceAlert >= remindMin ? 'remind' : 'none', ageMin };
  }
  if (p.lastState === 'stale') return { current: 'ok', action: 'recovered', ageMin };
  return { current: 'ok', action: 'none', ageMin };
};

const message = (action, ageMin, staleMin = SCAN_STALE_MIN) => {
  if (action === 'recovered') {
    return `✅ *MVS scanning is back* — last scan ${fmtAge(ageMin)} ago.`;
  }
  return (
    `${action === 'remind' ? '⏰ *Reminder: MVS scanning still stalled*' : '⚠️ *MVS scanning has gone quiet*'}\n\n` +
    `Last scan was ~${fmtAge(ageMin)} ago (normal is every 15 min, alert after ${staleMin} min).\n\n` +
    `While this lasts, no NEW signals can be found. Trades already open on Bybit keep their stop-loss and take-profit.\n\n` +
    `Check in this order:\n` +
    `1) cron-job.org → MVS Scan Trigger: enabled? every 15 min? last result 204?\n` +
    `2) GitHub → Actions → MVS Scan: any red runs?\n` +
    `3) cron-job.org token still valid (GitHub token expiry)?`
  );
};

const sendTelegram = async (text) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error('[check-scan-freshness] No Telegram credentials — logging only:', text.replace(/\n/g, ' | '));
    return false;
  }
  try {
    const axios = require('axios');
    await axios.post(`https://api.telegram.org/bot${token}/sendMessage`,
      { chat_id: chatId, text, parse_mode: 'Markdown' }, { timeout: 15000 });
    return true;
  } catch (err) {
    console.error('[check-scan-freshness] Telegram send failed:', err.message);
    return false;
  }
};

// v10.64.1 — minutes this run waited between being dispatched and starting
// (GitHub sometimes leaves a run waiting ~40-50 min for a runner; seen
// 2026-12-29). Such a run holds an OLD view of the repo, so it must never
// raise or repeat a "gone quiet" alert; the next fresh run (every 5 min)
// judges instead. null when unknown (then behaviour is unchanged).
const MAX_RUN_WAIT_MIN = 10;
const waitedMinutes = (nowMs, startedAt) => {
  const t = startedAt ? new Date(startedAt).getTime() : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.round((nowMs - t) / 60000)) : null;
};

const run = async ({ nowMs = Date.now(), send = sendTelegram, write = true, runStartedAt = process.env.RUN_STARTED_AT } = {}) => {
  const lastMs = lastScanMs(loadJSON(STATE_FILE, null), loadJSON(PING_FILE, null));
  const prev = loadJSON(ALERT_FILE, { lastState: 'ok' });
  const d = decide({ nowMs, lastMs, prev });
  console.log(`[check-scan-freshness] state=${d.current}` +
    `${d.ageMin != null ? ` (last scan ~${d.ageMin} min ago)` : ' (no scan time readable)'}` +
    `, previous=${prev.lastState}, action=${d.action}`);

  if (d.action === 'none' && d.current === prev.lastState) return d;
  if (d.current === 'unknown') return d; // never change state on unreadable data
  const waited = waitedMinutes(nowMs, runStartedAt);
  if (waited != null && waited > MAX_RUN_WAIT_MIN && d.current === 'stale') {
    console.log(`[check-scan-freshness] this run waited ~${waited} min for a runner, so its view may be old — no alert from it; a fresh run will judge.`);
    return { ...d, action: 'none', deferred: true };
  }

  let sent = true;
  if (d.action !== 'none') sent = await send(message(d.action, d.ageMin));

  if (write) {
    const next = { lastState: d.current, updatedAt: new Date(nowMs).toISOString(), lastAlertAt: prev.lastAlertAt || null };
    if (d.action === 'alert' || d.action === 'remind') {
      if (sent) next.lastAlertAt = new Date(nowMs).toISOString();
      // if the send failed, stay in the previous state so the next run retries
      if (!sent && d.action === 'alert') next.lastState = prev.lastState;
    }
    if (d.action === 'recovered' && !sent) next.lastState = 'stale'; // retry the recovery message
    if (d.action === 'recovered' && sent) next.lastAlertAt = null;
    try { fs.writeFileSync(ALERT_FILE, JSON.stringify(next, null, 2)); } catch (e) {
      console.error('[check-scan-freshness] could not write alert state:', e.message);
    }
  }
  return d;
};

if (require.main === module) {
  run().then(() => process.exit(0)).catch((e) => {
    console.error('[check-scan-freshness] non-fatal error:', e.message);
    process.exit(0);
  });
}

module.exports = { decide, lastScanMs, message, run, waitedMinutes, SCAN_STALE_MIN, REMIND_MIN, MAX_RUN_WAIT_MIN };
