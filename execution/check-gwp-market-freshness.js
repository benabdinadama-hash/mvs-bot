/**
 * check-gwp-market-freshness.js — v10.50.0 addition.
 *
 * Same job as check-gwp-freshness.js (crypto), for the GWP FOREX and GWP
 * STOCKS bots (repo asterixcomltd/gwp-bots, bots/forex and bots/stocks).
 * Their scans are now triggered by cron-job.org during MARKET HOURS ONLY
 * (every 30 min), to stay inside Twelve Data's free-tier credit budget.
 * So "stale" must only be judged INSIDE the market window:
 *   - outside the window (nights, weekends)      -> no judgement, no change
 *   - inside the window                          -> the clock starts at the
 *     window opening, so Monday-morning gaps never false-alarm
 * Windows (UTC, Mon-Fri):
 *   forex  07:00-17:00
 *   stocks US cash session 09:30-16:00 New York time, converted to UTC with
 *          US daylight-saving rules (14:30-21:00 in winter, 13:30-20:00 in summer)
 * Stale threshold: GWP_MARKET_STALE_MIN (default 75 min = 2 missed 30-min
 * scans + margin). Same no-spam policy as the other checks (one alert,
 * reminder every REMIND_MIN, one "back" message) via the shared decide().
 *
 * SAFE: read-only; unreadable data / network failure => no alert and no
 * state change; exit code always 0.
 */
const fs = require('fs');
const path = require('path');
const { decide, REMIND_MIN } = require('./check-scan-freshness');

const STALE_MIN = Number(process.env.GWP_MARKET_STALE_MIN) || 75;
const RAW = 'https://raw.githubusercontent.com/asterixcomltd/gwp-bots/main/bots';

const toMs = (v) => { const t = new Date(v).getTime(); return Number.isFinite(t) ? t : null; };
const fmtAge = (min) => (min >= 120 ? `${(min / 60).toFixed(1)} h` : `${min} min`);

// US daylight saving: second Sunday of March 07:00 UTC -> first Sunday of November 06:00 UTC.
const nthSunday = (year, month, n) => {
  const first = new Date(Date.UTC(year, month, 1));
  return 1 + ((7 - first.getUTCDay()) % 7) + (n - 1) * 7;
};
const isUsDst = (ms) => {
  const y = new Date(ms).getUTCFullYear();
  const start = Date.UTC(y, 2, nthSunday(y, 2, 2), 7, 0, 0);
  const end = Date.UTC(y, 10, nthSunday(y, 10, 1), 6, 0, 0);
  return ms >= start && ms < end;
};

const BOTS = {
  forex: {
    label: 'GWP forex', job: 'GWP Forex Scan Trigger', workflow: 'GWP Forex — Scan',
    stateFile: path.join(__dirname, 'gwp-forex-freshness-alert-state.json'),
    // [startMin, endMin] minutes after 00:00 UTC
    window: () => [7 * 60, 17 * 60],
  },
  stocks: {
    label: 'GWP stocks', job: 'GWP Stocks Scan Trigger', workflow: 'GWP Stocks — Scan',
    stateFile: path.join(__dirname, 'gwp-stocks-freshness-alert-state.json'),
    window: (nowMs) => (isUsDst(nowMs) ? [13 * 60 + 30, 20 * 60] : [14 * 60 + 30, 21 * 60]),
  },
};

// Pure: today's window start in ms if `nowMs` is inside the window on a weekday, else null.
const windowStartMs = (bot, nowMs) => {
  const d = new Date(nowMs);
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) return null;
  const [s, e] = BOTS[bot].window(nowMs);
  const minOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (minOfDay < s || minOfDay > e) return null;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + s * 60000;
};

const fetchLastScanMs = async (bot) => {
  const url = process.env[`GWP_${bot.toUpperCase()}_STATE_URL`] || `${RAW}/${bot}/state.json`;
  try {
    const axios = require('axios');
    const res = await axios.get(`${url}?nocache=${Date.now()}`, {
      timeout: 10000, transformResponse: [(x) => x], validateStatus: (st) => st === 200,
    });
    const state = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    return state && state._lastRunAt ? toMs(state._lastRunAt) : null;
  } catch (e) {
    console.error(`[check-gwp-market-freshness] could not read ${bot} state (no alert):`, e.message);
    return null;
  }
};

const message = (bot, action, ageMin, staleMin = STALE_MIN) => {
  const b = BOTS[bot];
  if (action === 'recovered') return `✅ *${b.label} scanning is back* — last scan ${fmtAge(ageMin)} ago.`;
  return (
    `${action === 'remind' ? `⏰ *Reminder: ${b.label} scanning still stalled*` : `⚠️ *${b.label} scanning has gone quiet*`}\n\n` +
    `During market hours the ${b.label} bot has not scanned for ~${fmtAge(ageMin)} (normal is every 30 min, alert after ${staleMin} min).\n\n` +
    `Why it matters: GWP setups only last minutes; without scans they are missed. MVS scans and your open trades are NOT affected.\n\n` +
    `Fix, in this order:\n` +
    `1) cron-job.org → "${b.job}": enabled? last result 204?\n` +
    `2) GitHub (asterixcomltd/gwp-bots) → Actions → ${b.workflow}: any red runs? (Twelve Data daily credits used up?)\n` +
    `3) The GitHub token used by that cron-job.org job still valid (token expiry)?`
  );
};

const sendTelegram = async (text) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error('[check-gwp-market-freshness] No Telegram credentials — logging only:', text.replace(/\n/g, ' | '));
    return false;
  }
  try {
    const axios = require('axios');
    await axios.post(`https://api.telegram.org/bot${token}/sendMessage`,
      { chat_id: chatId, text, parse_mode: 'Markdown' }, { timeout: 15000 });
    return true;
  } catch (err) {
    console.error('[check-gwp-market-freshness] Telegram send failed:', err.message);
    return false;
  }
};

const loadJSON = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

const runOne = async (bot, {
  nowMs = Date.now(), fetchLast = fetchLastScanMs, send = sendTelegram,
  write = true, alertFile = BOTS[bot].stateFile, staleMin = STALE_MIN,
} = {}) => {
  const ws = windowStartMs(bot, nowMs);
  if (ws == null) {
    console.log(`[check-gwp-market-freshness] ${bot}: outside market window — no judgement`);
    return { current: 'closed', action: 'none', ageMin: null };
  }
  const realLast = await fetchLast(bot);
  // clock starts at the window opening (never alarm for the overnight/weekend gap)
  const lastMs = realLast == null ? null : Math.max(realLast, ws);
  const prev = loadJSON(alertFile, { lastState: 'ok' });
  const d = decide({ nowMs, lastMs, prev, staleMin, remindMin: REMIND_MIN });
  console.log(`[check-gwp-market-freshness] ${bot}: state=${d.current}` +
    `${d.ageMin != null ? ` (age ~${d.ageMin} min)` : ' (no scan time readable)'}, previous=${prev.lastState}, action=${d.action}`);
  if (d.action === 'none' && d.current === prev.lastState) return d;
  if (d.current === 'unknown') return d;

  let sent = true;
  if (d.action !== 'none') sent = await send(message(bot, d.action, d.ageMin, staleMin));
  if (write) {
    const next = { lastState: d.current, updatedAt: new Date(nowMs).toISOString(), lastAlertAt: prev.lastAlertAt || null };
    if (d.action === 'alert' || d.action === 'remind') {
      if (sent) next.lastAlertAt = new Date(nowMs).toISOString();
      if (!sent && d.action === 'alert') next.lastState = prev.lastState;
    }
    if (d.action === 'recovered' && !sent) next.lastState = 'stale';
    if (d.action === 'recovered' && sent) next.lastAlertAt = null;
    try { fs.writeFileSync(alertFile, JSON.stringify(next, null, 2)); } catch (e) {
      console.error('[check-gwp-market-freshness] could not write alert state:', e.message);
    }
  }
  return d;
};

const runAll = async () => {
  for (const bot of Object.keys(BOTS)) {
    try { await runOne(bot); } catch (e) { console.error(`[check-gwp-market-freshness] ${bot} non-fatal error:`, e.message); }
  }
};

if (require.main === module) runAll().then(() => process.exit(0)).catch(() => process.exit(0));

module.exports = { runOne, runAll, message, windowStartMs, isUsDst, BOTS, STALE_MIN };
