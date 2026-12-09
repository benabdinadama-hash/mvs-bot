#!/usr/bin/env node
/**
 * combine-backtests.js — v10.46.0 (offline analysis tool, never touches live trading)
 *
 * ANSWERS: "if MVS and the GWP feed run together, how many unique signals a
 * week do I really get, and what are the win rate and R of the combined set?"
 *
 * It replays, offline and in time order, the SAME selection rules the live
 * feed (gwp-feed.js) uses, over two trade lists:
 *   1) MVS trades  — MVS backtest-report.json (node backtest.js 360) OR the
 *                    live signals.log.json (FIRED entries).
 *   2) GWP trades  — GWP crypto backtest-report.json (bots/crypto/ in gwp-bots).
 * A GWP trade is "picked up" only if it would pass the feed's rules:
 *   - pivot passes GWP_FEED_MODE (NON_VWAP default: POC/VAH/VAL only)
 *   - 6-timeframe vote profile (x/6)
 *   - symbol is one MVS tracks (config.SYMBOLS)
 *   - NO position already open on that symbol (MVS or an earlier picked GWP)
 *   - NO same-symbol signal in the last GWP_FEED_DUP_WINDOW_HOURS (default 2)
 * Size: GWP trades are counted at riskMult = GWP_FEED_RISK_MULT_CAP (0.70) so
 * "sized R" shows what the account would actually feel.
 *
 * WHAT IT CANNOT REPLAY (stated plainly): the live price gate (stale price,
 * fee-adjusted R:R at the moment of alert), the 45-min age limit, the
 * minimum order size and MAX_CONCURRENT_TRADES. These only ever REMOVE trades,
 * so the numbers below are an UPPER BOUND on what actually executes.
 *
 * USAGE
 *   node combine-backtests.js <mvs.json> <gwp-crypto-backtest-report.json> [options]
 *   options: --mode NON_VWAP|QUALITY|A_ONLY|ALL   (default: config.js value)
 *            --from YYYY-MM-DD --to YYYY-MM-DD    (restrict the window)
 *            --out combined-report.json
 */
'use strict';
const fs = require('fs');
const path = require('path');

let config = {};
try { config = require('./config'); } catch { /* run outside the repo: no symbol filter */ }

const DAY = 86400, WEEK = 7 * DAY;
const WIN = new Set(['TP1+TP2', 'TP1+BE']);

const normalize = (t, source) => ({
  source,
  symbol: t.symbol,
  direction: t.direction,
  entryTime: Number(t.entryTime),
  exitTime: Number.isFinite(Number(t.exitTime)) && Number(t.exitTime) > 0 ? Number(t.exitTime) : null,
  result: t.result || null,
  rr: typeof t.rr === 'number' ? t.rr : (t.result ? 0 : null),
  pivot: String(t.confluencePivot ?? t.pivot ?? '').toUpperCase(),
  voteTally: t.voteTally || '',
  agreeing: Array.isArray(t.agreeing) ? t.agreeing : [],
  riskMult: Number(t.riskMult),
});

const gradeOf = (t) => {
  const m = /^(\d+)\/(\d+)$/.exec(t.voteTally);
  const h2 = t.agreeing.some((x) => /^(H2|2H)$/i.test(String(x)));
  return (m && Number(m[2]) === 6 && Number(m[1]) >= 5) || h2 ? 'A' : 'B';
};

const passesMode = (t, mode) => {
  const vwap = t.pivot === 'VWAP';
  switch (String(mode || 'NON_VWAP').toUpperCase()) {
    case 'ALL': return true;
    case 'A_ONLY': return gradeOf(t) === 'A';
    case 'QUALITY': return !vwap || gradeOf(t) === 'A';
    default: return !vwap;
  }
};

// Pure: returns { mvs, gwpAll, picked, rejected:{reason:n}, rejectedList }
const combine = (mvsRaw, gwpRaw, opts = {}) => {
  const mode = opts.mode || config.GWP_FEED_MODE || 'NON_VWAP';
  const cap = opts.cap ?? config.GWP_FEED_RISK_MULT_CAP ?? 0.7;
  const dupSec = (opts.dupHours ?? config.GWP_FEED_DUP_WINDOW_HOURS ?? 2) * 3600;
  const symbols = opts.symbols || (Array.isArray(config.SYMBOLS) ? new Set(config.SYMBOLS) : null);
  const from = opts.from ?? 0, to = opts.to ?? Infinity;
  const inWin = (t) => t.entryTime >= from && t.entryTime <= to;

  const mvs = mvsRaw.map((t) => normalize(t, 'MVS')).filter((t) => t.symbol && t.entryTime > 0 && inWin(t));
  const gwpAll = gwpRaw.map((t) => normalize(t, 'GWP')).filter((t) => t.symbol && t.entryTime > 0 && inWin(t));
  const rejected = {}; const rejectedList = [];
  const rej = (t, why) => { rejected[why] = (rejected[why] || 0) + 1; rejectedList.push({ symbol: t.symbol, entryTime: t.entryTime, why }); };

  // everything accepted so far, per symbol: [{entryTime, exitTime}]
  const book = {};
  const add = (t) => { (book[t.symbol] = book[t.symbol] || []).push(t); };
  const OPEN_FALLBACK = DAY; // unresolved trade with no exit: assume it blocks the symbol for 24 h

  const events = [...mvs.map((t) => ({ t, k: 0 })), ...gwpAll.map((t) => ({ t, k: 1 }))]
    .sort((a, b) => a.t.entryTime - b.t.entryTime || a.k - b.k);
  const picked = [];
  for (const { t, k } of events) {
    if (k === 0) { add(t); continue; }
    if (!/^\d+\/6$/.test(t.voteTally)) { rej(t, 'OLD_VOTE_PROFILE'); continue; }
    if (symbols && !symbols.has(t.symbol)) { rej(t, 'SYMBOL_NOT_TRACKED'); continue; }
    if (!passesMode(t, mode)) { rej(t, 'MODE_EXCLUDED'); continue; }
    const prior = book[t.symbol] || [];
    const open = prior.some((p) => p.entryTime <= t.entryTime && t.entryTime < (p.exitTime ?? p.entryTime + OPEN_FALLBACK));
    if (open) { rej(t, 'POSITION_OPEN_ON_SYMBOL'); continue; }
    if (prior.some((p) => t.entryTime - p.entryTime >= 0 && t.entryTime - p.entryTime < dupSec)) { rej(t, 'RECENT_SIGNAL_2H'); continue; }
    const m = Number.isFinite(t.riskMult) && t.riskMult > 0 ? Math.min(t.riskMult, cap) : cap;
    const pt = { ...t, sizeMult: m };
    picked.push(pt); add(pt);
  }
  return { mvs, gwpAll, picked, rejected, rejectedList, mode, cap };
};

const stats = (list, weight = false) => {
  const done = list.filter((t) => t.result && typeof t.rr === 'number' && t.result !== 'OPEN');
  const n = done.length;
  const w = (t) => (weight ? (t.sizeMult ?? 1) : 1);
  const sumR = done.reduce((s, t) => s + t.rr * w(t), 0);
  const wins = done.filter((t) => WIN.has(t.result)).length;
  const sl = done.filter((t) => t.result === 'SL').length;
  const be = done.filter((t) => t.result === 'BE').length;
  const to = done.filter((t) => /TIMEOUT/.test(t.result)).length;
  return { n, unresolved: list.length - n, wins, sl, be, timeouts: to,
    winRate: n ? wins / n : 0, noLossRate: n ? (n - sl) / n : 0, sumR, avgR: n ? sumR / n : 0 };
};

const fmt = (label, s, weeks) =>
  `${label.padEnd(30)} n=${String(s.n).padStart(3)}  /wk=${(s.n / weeks).toFixed(2)}  win=${(100 * s.winRate).toFixed(1).padStart(5)}%  ` +
  `BE=${String(s.be).padStart(2)} SL=${s.sl} timeout=${s.timeouts}  sumR=${s.sumR.toFixed(2).padStart(7)}  avgR=${s.avgR.toFixed(2)}`;

const weeklyDistribution = (list, from, to) => {
  const weeks = Math.max(1, Math.ceil((to - from) / WEEK));
  const counts = new Array(weeks).fill(0);
  for (const t of list) { const i = Math.min(weeks - 1, Math.floor((t.entryTime - from) / WEEK)); if (i >= 0) counts[i]++; }
  const sorted = [...counts].sort((a, b) => a - b);
  return { weeks, zeroWeeks: counts.filter((c) => c === 0).length, median: sorted[Math.floor(sorted.length / 2)], min: sorted[0], max: sorted[sorted.length - 1] };
};

const loadTrades = (file, kind) => {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const arr = Array.isArray(raw) ? raw : raw.trades || [];
  return kind === 'mvs' ? arr.filter((e) => !e.signal || e.signal === 'FIRED') : arr;
};

const parseArgs = (argv) => {
  const a = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mode') a.mode = argv[++i];
    else if (argv[i] === '--from') a.from = Date.parse(argv[++i] + 'T00:00:00Z') / 1000;
    else if (argv[i] === '--to') a.to = Date.parse(argv[++i] + 'T23:59:59Z') / 1000;
    else if (argv[i] === '--out') a.out = argv[++i];
    else a.files.push(argv[i]);
  }
  return a;
};

const main = () => {
  const a = parseArgs(process.argv.slice(2));
  if (a.files.length < 2) { console.error('usage: node combine-backtests.js <mvs.json> <gwp-crypto-backtest-report.json> [--mode M] [--from D] [--to D] [--out f.json]'); process.exit(2); }
  const mvsRaw = loadTrades(a.files[0], 'mvs'), gwpRaw = loadTrades(a.files[1], 'gwp');
  const mvsT = mvsRaw.map((t) => Number(t.entryTime)).filter(Boolean), gwpT = gwpRaw.map((t) => Number(t.entryTime)).filter(Boolean);
  // default window = the overlap of the two lists, so neither side is compared against a period it never covered
  const from = a.from ?? Math.max(Math.min(...mvsT), Math.min(...gwpT));
  const to = a.to ?? Math.min(Math.max(...mvsT), Math.max(...gwpT));
  const r = combine(mvsRaw, gwpRaw, { mode: a.mode, from, to });
  const weeks = Math.max(1, (to - from) / WEEK);
  const iso = (s) => new Date(s * 1000).toISOString().slice(0, 10);
  const combined = [...r.mvs, ...r.picked].sort((x, y) => x.entryTime - y.entryTime);

  const out = [];
  out.push('═'.repeat(100));
  out.push(` MVS + GWP FEED — COMBINED OFFLINE REPLAY   window ${iso(from)} → ${iso(to)}  (${weeks.toFixed(1)} weeks)`);
  out.push(` GWP_FEED_MODE=${r.mode}  size cap=${r.cap}  (price gate / min-qty / concurrency NOT replayed ⇒ upper bound)`);
  out.push('═'.repeat(100));
  out.push(fmt('MVS alone', stats(r.mvs), weeks));
  out.push(fmt(`GWP all (before feed rules)`, stats(r.gwpAll), weeks));
  out.push(fmt('GWP picked by the feed', stats(r.picked), weeks));
  out.push(fmt('COMBINED (MVS + picked GWP)', stats(combined), weeks));
  out.push('');
  const sw = stats(r.picked, true), mw = stats(r.mvs), cw = stats(combined.map((t) => t), true);
  out.push(`Size-weighted R (GWP counted at its capped size): MVS ${mw.sumR.toFixed(2)}R  +  GWP ${sw.sumR.toFixed(2)}R  =  ${(mw.sumR + sw.sumR).toFixed(2)}R`);
  out.push('');
  out.push('Why GWP trades were NOT added: ' + (Object.keys(r.rejected).length ? Object.entries(r.rejected).map(([k, v]) => `${k}=${v}`).join('  ') : 'none'));
  const dm = weeklyDistribution(r.mvs, from, to), dc = weeklyDistribution(combined, from, to);
  out.push('');
  out.push(`Signals per week — MVS alone : median ${dm.median}, min ${dm.min}, max ${dm.max}, empty weeks ${dm.zeroWeeks}/${dm.weeks}`);
  out.push(`Signals per week — COMBINED  : median ${dc.median}, min ${dc.min}, max ${dc.max}, empty weeks ${dc.zeroWeeks}/${dc.weeks}`);
  out.push('');
  out.push('Reading it: "win" = TP1+TP2 or TP1+BE; BE = scratched at breakeven (not a loss, not a win).');
  out.push('Small samples: treat differences of a few trades as noise, not proof.');
  const text = out.join('\n');
  console.log(text);
  if (a.out) fs.writeFileSync(a.out, JSON.stringify({ window: { from, to }, text, picked: r.picked, rejected: r.rejected }, null, 2));
};

if (require.main === module) main();
module.exports = { combine, stats, passesMode, gradeOf, normalize, weeklyDistribution };
