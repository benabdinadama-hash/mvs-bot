/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MVS — GWP CRYPTO SIGNAL FEED (gwp-feed.js)  NEW in v10.44.0
 *
 *  WHAT THIS IS
 *  GWP (Ghost Wick Protocol, repo asterixcomltd/gwp-bots) runs the same
 *  Fib-78.6% × POC/VAH/VAL family of setups as MVS, but on a different
 *  timeframe profile (H2 structure, M30 trigger, H3+H4 gate, 4-of-6 vote).
 *  Its crypto bot therefore fires some setups MVS never sees. Until now
 *  those only reached Telegram (and AxTrader), never Bybit.
 *
 *  This module lets MVS pick up the GWP crypto signals worth trading and
 *  hand them to the EXACT SAME pipeline an MVS signal goes through:
 *    GWP signals.log.json (public raw GitHub)
 *      → selectCandidates()  (structure / age / symbol / duplicate / open checks)
 *      → priceGate()         (live-price staleness + fee-adjusted R:R)
 *      → Telegram alert + signals.log.json + open-positions.json (strategy.js)
 *      → watcher.js on Termux → executeSignal() → Bybit
 *  Nothing in watcher.js or execute-signal.js changes: every kill switch,
 *  stale-price check, net-R:R gate, min-qty check, concurrent-trade cap and
 *  per-symbol guard still applies to a GWP-sourced trade exactly as it does
 *  to an MVS one.
 *
 *  WHICH GWP SIGNALS (config.GWP_FEED_MODE, default 'NON_VWAP')
 *  Evidence: GWP crypto backtest, 360 days, 106 trades (+72.9R, 1 SL).
 *    NON_VWAP (POC/VAH/VAL pivots) : 37 trades, 84% wins, 0 SL, avg +0.81R
 *    VWAP pivot                    : 69 trades, 57% wins (25+ break-evens),
 *                                    avg +0.62R
 *  MVS already tested the VWAP pivot in its own engine and turned it OFF
 *  (config.js MVS_VWAP_CONFLUENCE_ENABLED, v10.21: net negative), so the
 *  default excludes GWP's VWAP-pivot signals for the same reason.
 *  Other modes: 'QUALITY' (non-VWAP OR grade A), 'A_ONLY', 'ALL'.
 *  Caveat: ~37 trades, 0 SL — small sample; the "0 SL" is not a promise.
 *
 *  SAFETY DESIGN
 *   - Never throws into the scan: strategy.js wraps the whole feed in
 *     try/catch, and every network call here has a timeout.
 *   - Only GWP signals from the CURRENT 6-timeframe profile are accepted
 *     (voteTally x/6); older 3/4-vote signals are ignored.
 *   - Per-trade risk multiplier is CAPPED (config.GWP_FEED_RISK_MULT_CAP,
 *     default 0.70 = MVS's weakest vote tier) — a GWP signal can never
 *     size larger than that. Margin per trade, leverage rules and
 *     MAX_CONCURRENT_TRADES are untouched.
 *   - One open position per symbol (same rule MVS already follows).
 *   - Off switch: config.GWP_FEED_ENABLED = false (or env
 *     GWP_FEED_ENABLED=false).
 * ═══════════════════════════════════════════════════════════════════════
 */
'use strict';

const axios = require('axios');
const config = require('./config');

const REASON = {
  NOT_FIRED: 'NOT_FIRED',
  BAD_STRUCTURE: 'BAD_STRUCTURE',
  OLD_PROFILE: 'OLD_VOTE_PROFILE',
  SYMBOL_NOT_TRACKED: 'SYMBOL_NOT_TRACKED',
  MODE_EXCLUDED: 'MODE_EXCLUDED',
  TOO_OLD: 'TOO_OLD',
  FROM_FUTURE: 'FROM_FUTURE',
  ALREADY_INGESTED: 'ALREADY_INGESTED',
  POSITION_OPEN: 'POSITION_ALREADY_OPEN',
  RECENT_SIGNAL: 'RECENT_SIGNAL_SAME_SYMBOL',
  SUPERSEDED: 'SUPERSEDED_BY_NEWER_GWP_SIGNAL',
};

const mdSafe = (s) => String(s ?? '').replace(/_/g, ' ');
const isNum = (x) => typeof x === 'number' && Number.isFinite(x) && x > 0;

// "5/6" → {agree:5,total:6}; anything else → null
const parseTally = (t) => {
  const m = /^(\d+)\/(\d+)$/.exec(String(t ?? ''));
  return m ? { agree: Number(m[1]), total: Number(m[2]) } : null;
};

// Grade A = at least 5 of 6 timeframes agree, OR the H2 structure timeframe
// itself agrees (the same definition the shadow journal has used all along).
const gradeOf = (sig) => {
  const t = parseTally(sig.voteTally);
  const agreeing = Array.isArray(sig.agreeing) ? sig.agreeing : [];
  const h2 = agreeing.some((x) => /^(H2|2H)$/i.test(String(x)));
  return (t && t.total === 6 && t.agree >= 5) || h2 ? 'A' : 'B';
};

const passesMode = (sig, mode) => {
  const vwap = String(sig.confluencePivot ?? sig.pivot ?? '').toUpperCase() === 'VWAP';
  switch (String(mode || 'NON_VWAP').toUpperCase()) {
    case 'ALL': return true;
    case 'A_ONLY': return gradeOf(sig) === 'A';
    case 'QUALITY': return !vwap || gradeOf(sig) === 'A';
    case 'NON_VWAP':
    default: return !vwap;
  }
};

// Price ladder must be coherent for the direction, or the signal is unusable.
const structureOk = (s) => {
  if (!s || typeof s.symbol !== 'string') return false;
  if (s.direction !== 'BUY' && s.direction !== 'SELL') return false;
  if (!Number.isInteger(s.entryTime) || s.entryTime <= 0) return false;
  if (![s.entryPrice, s.slPrice, s.tp1Price, s.tp2Price].every(isNum)) return false;
  return s.direction === 'BUY'
    ? s.slPrice < s.entryPrice && s.entryPrice < s.tp1Price && s.tp1Price < s.tp2Price
    : s.tp2Price < s.tp1Price && s.tp1Price < s.entryPrice && s.entryPrice < s.slPrice;
};

const keyOf = (s) => `GWP_${s.symbol}_${s.entryTime}`;

/**
 * Pure selection step — no network, no files.
 * @param gwpSignals  array from GWP bots/crypto/signals.log.json (newest first)
 * @param ctx { nowMs, symbols:Set<string>, openPositions:object, mvsLog:array,
 *              mode, maxAgeMin, dupWindowHours }
 * @returns { candidates: [normalized signal], rejected: [{key,symbol,reason}] }
 */
const selectCandidates = (gwpSignals, ctx) => {
  const candidates = [];
  const rejected = [];
  const log = Array.isArray(ctx.mvsLog) ? ctx.mvsLog : [];
  const open = ctx.openPositions || {};
  const maxAgeMs = (ctx.maxAgeMin ?? 45) * 60 * 1000;
  const dupMs = (ctx.dupWindowHours ?? 2) * 3600 * 1000;
  const seenSymbols = new Set();

  for (const s of Array.isArray(gwpSignals) ? gwpSignals : []) {
    const reject = (reason) => rejected.push({ key: s && s.symbol ? keyOf(s) : '?', symbol: s?.symbol, reason });
    if (!s || s.signal !== 'FIRED') { reject(REASON.NOT_FIRED); continue; }
    if (!structureOk(s)) { reject(REASON.BAD_STRUCTURE); continue; }
    const t = parseTally(s.voteTally);
    if (!t || t.total !== 6) { reject(REASON.OLD_PROFILE); continue; }
    if (!ctx.symbols.has(s.symbol)) { reject(REASON.SYMBOL_NOT_TRACKED); continue; }
    if (!passesMode(s, ctx.mode)) { reject(REASON.MODE_EXCLUDED); continue; }

    const firedMs = Date.parse(s.time);
    if (!Number.isFinite(firedMs)) { reject(REASON.BAD_STRUCTURE); continue; }
    const ageMs = ctx.nowMs - firedMs;
    if (ageMs < -5 * 60 * 1000) { reject(REASON.FROM_FUTURE); continue; }
    if (ageMs > maxAgeMs) { reject(REASON.TOO_OLD); continue; }

    const key = keyOf(s);
    if (log.some((e) => e && e.gwpKey === key)) { reject(REASON.ALREADY_INGESTED); continue; }
    if (open[s.symbol]) { reject(REASON.POSITION_OPEN); continue; }
    const recent = log.some((e) =>
      e && e.symbol === s.symbol && e.signal === 'FIRED' &&
      Number.isFinite(Date.parse(e.time)) && ctx.nowMs - Date.parse(e.time) < dupMs);
    if (recent) { reject(REASON.RECENT_SIGNAL); continue; }
    // newest-first input: the first one per symbol wins, older ones are superseded
    if (seenSymbols.has(s.symbol)) { reject(REASON.SUPERSEDED); continue; }
    seenSymbols.add(s.symbol);

    const gwpMult = Number(s.riskMult);
    const cap = Number(ctx.riskMultCap ?? 0.7);
    const riskMult = Number.isFinite(gwpMult) && gwpMult > 0 ? Math.min(gwpMult, cap) : cap;

    candidates.push({
      symbol: s.symbol,
      direction: s.direction,
      entryTime: s.entryTime,
      entryPrice: s.entryPrice,
      slPrice: s.slPrice,
      tp1Price: s.tp1Price,
      tp2Price: s.tp2Price,
      risk: Math.abs(s.entryPrice - s.slPrice),
      rr1: Math.abs(s.tp1Price - s.entryPrice) / Math.abs(s.entryPrice - s.slPrice),
      rr2: Math.abs(s.tp2Price - s.entryPrice) / Math.abs(s.entryPrice - s.slPrice),
      confluencePivot: s.confluencePivot ?? s.pivot ?? null,
      fibPct: s.fibPct ?? null,
      patterns: Array.isArray(s.patterns) ? s.patterns : [],
      voteTally: s.voteTally,
      agreeing: Array.isArray(s.agreeing) ? s.agreeing : [],
      grade: gradeOf(s),
      riskMult,
      gwpRiskMult: Number.isFinite(gwpMult) ? gwpMult : null,
      gwpKey: key,
      gwpFiredAt: s.time,
    });
  }
  return { candidates, rejected };
};

/**
 * Live-price gate. Same two tests execute-signal.js applies later, run now so
 * a hopeless setup is not announced as a trade: (1) enough of the move to TP1
 * still ahead (stricter than the executor's 15% to leave room for latency),
 * (2) fee-adjusted TP1 R:R at the CURRENT price, plus price not past the SL.
 * Dependencies injected so this stays pure and testable.
 */
const priceGate = (sig, livePrice, deps) => {
  const { computeNetRR, computeSafeLeverage, marginUsdt, maxLeverage, minNetRR, minRemainingPct } = deps;
  if (!isNum(livePrice)) return { ok: false, reason: 'NO_LIVE_PRICE' };
  const buy = sig.direction === 'BUY';
  if (buy ? livePrice <= sig.slPrice : livePrice >= sig.slPrice) return { ok: false, reason: 'PAST_SL', livePrice };
  const original = buy ? sig.tp1Price - sig.entryPrice : sig.entryPrice - sig.tp1Price;
  const remaining = buy ? sig.tp1Price - livePrice : livePrice - sig.tp1Price;
  const pctRemaining = Math.round((remaining / original) * 100);
  if (!(remaining > 0) || pctRemaining < minRemainingPct) {
    return { ok: false, reason: 'STALE_PRICE_MOVED', livePrice, pctRemaining };
  }
  const lev = computeSafeLeverage(livePrice, sig.slPrice, maxLeverage).leverage;
  const net = computeNetRR({ entryPrice: livePrice, slPrice: sig.slPrice, tpPrice: sig.tp1Price, marginUsdt, leverage: lev });
  if (!net) return { ok: false, reason: 'NET_RR_UNAVAILABLE', livePrice, pctRemaining };
  if (net.netRR < minNetRR) return { ok: false, reason: 'NET_RR_TOO_LOW', livePrice, pctRemaining, netRR: net.netRR };
  return { ok: true, livePrice, pctRemaining, netRR: net.netRR, leverage: lev };
};

const formatAlert = (sig, gate, version, nowDate = new Date()) => {
  const emoji = sig.direction === 'BUY' ? '🟢' : '🔴';
  const patterns = sig.patterns.length ? sig.patterns.map(mdSafe).join(' + ') : 'n/a';
  const lag = Math.max(0, Math.round(nowDate.getTime() / 1000 - sig.entryTime));
  const lagLabel = lag >= 60 ? `${Math.floor(lag / 60)}m ${lag % 60}s` : `${lag}s`;
  return `
${emoji} *${sig.symbol} — MVS Signal (GWP feed)*

📊 *Direction:* ${sig.direction}
🗳 *GWP vote:* ${sig.voteTally} (${sig.agreeing.map(mdSafe).join(', ') || 'n/a'}) — grade ${sig.grade}
🔗 *Pivot:* ${mdSafe(sig.confluencePivot)} × Fib ${sig.fibPct ?? 'n/a'}

━━━━━━━━━━━━━━━━━━━━
💵 *Entry (zone):* \`$${sig.entryPrice.toFixed(4)}\`
🛑 *SL:* \`$${sig.slPrice.toFixed(4)}\`
━━━━━━━━━━━━━━━━━━━━
🎯 *TP1 (exit ${Math.round(config.PARTIAL_EXIT_PCT * 100)}%, move SL to entry):* \`$${sig.tp1Price.toFixed(4)}\`  R:R ${sig.rr1.toFixed(2)}:1
🏁 *TP2 (runner):* \`$${sig.tp2Price.toFixed(4)}\`  R:R ${sig.rr2.toFixed(2)}:1
💸 *Net R:R after fees (TP1, live price):* ${gate.netRR.toFixed(2)}:1
📍 *Live price:* \`$${gate.livePrice.toFixed(4)}\` — ~${gate.pctRemaining}% of the move to TP1 remains
━━━━━━━━━━━━━━━━━━━━
⚖️ *Size multiplier:* ${sig.riskMult.toFixed(2)}x (capped; GWP asked for ${sig.gwpRiskMult ?? 'n/a'})
🕯 *Trigger:* ${patterns}

⚠️ Probability-favored setup, not a guarantee. Size so 3-4 consecutive
losses (normal variance) don't meaningfully hurt your account.

🕐 *Candle→alert lag:* ${lagLabel}
⚡ *MVS v${version}* · source: GWP crypto engine
  `.trim();
};

/** Network step. Returns an array, or null when the feed is unreachable. */
const fetchGwpSignals = async (url, timeoutMs = 10000) => {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await axios.get(`${url}?nocache=${Date.now()}`, {
        timeout: timeoutMs,
        // raw.githubusercontent.com serves .json as text/plain; parse ourselves
        transformResponse: [(d) => d],
        validateStatus: (st) => st === 200,
      });
      const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      if (Array.isArray(data)) return data;
      console.error('  ⚠️ GWP feed: unexpected payload shape (not an array).');
      return null;
    } catch (e) {
      if (attempt === 2) {
        console.error(`  ⚠️ GWP feed fetch failed (non-fatal, retried next scan): ${e.message}`);
        return null;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return null;
};

module.exports = { selectCandidates, priceGate, formatAlert, fetchGwpSignals, gradeOf, passesMode, structureOk, parseTally, keyOf, REASON };
