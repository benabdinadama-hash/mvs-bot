/**
 * live-replay.js — v10.52.0. READ-ONLY analysis. Places no orders, uses no keys, changes no state.
 *
 * WHY: the normal backtest enters every trade at the ZONE price. The live bot enters at the MARKET price after
 * the trigger candle confirms - usually well above/below the zone - and refuses the trade when too little of
 * the move is left (15% rule) or fees eat the edge (net R:R minimum). So the normal backtest cannot say how the
 * REAL bot would have done, nor test the net R:R minimum. This module replays every backtest signal the way the
 * live bot would have treated it:
 *   1. live price = close of the trigger candle (the scan runs ~1 min after it closes)
 *   2. gates (same as execution/execute-signal.js): price past stop -> refuse; < 15% of the zone->TP1 distance
 *      left -> refuse; net R:R at the live price (fees included, fee-estimate.js) below the minimum -> refuse
 *   3. a passing trade is then simulated FROM THE LIVE PRICE with the real SL/TP1/TP2, 50% off at TP1 + stop to
 *      entry, via the same core.evaluateOpenTrade the backtest/live tracker use
 *   4. a $ simulation on a chosen capital (default $1,000): fixed (non-compounding) margin per trade like live,
 *      max 3 positions open, one per symbol, leverage by execution/leverage.js, taker fees both ways.
 * HONESTY: signals come from the backtest engine; live fills, slippage and the KuCoin->Bybit price basis differ.
 * Treat the output as a comparison between settings, not a promise of results.
 */
'use strict';

const MIN_REMAINING_PCT = 0.15; // v10.63: NOTE live execute-signal.js is now 0.3; this analysis file keeps 0.15 so past reports stay comparable
const FIRE_DELAY_SEC = 900;     // trigger bar is 15m: the live bot sees it right after the bar closes
const MAX_LEVERAGE = 20;

const riskMultFor = (t, config, core) => {
  let m = core.computeRiskMultiplier(t.pivot, t.agreeing, t.patterns, config.RISK_TIER_MATRIX, config.PATTERN_RISK_MATRIX,
    config.RISK_TIER_DEFAULT, t.td9Confirms, config.TD9_BOOST_MULT, t.slAtrMult, config.SL_ATR_MULT);
  m *= core.computePOCQualityMultiplier(t.pivot, t.direction, t.prominence, t.migration, t.nakedPOC, t.multiTFPOC, config);
  m *= core.computeVoteStrengthMultiplier((t.agreeing || []).length, config);
  return Math.max(0.1, Math.min(1.0, m));
};

// Walks bars AFTER index i, starting from `live` entry. Returns outcome or null if the trade never closed in the data.
const walkLive = (t, bars, i, live, config, core) => {
  const risk = Math.abs(live - t.origSlPrice);
  if (!(risk > 0)) return null;
  const dir = t.direction === 'BUY' ? 1 : -1;
  let open = {
    symbol: t.symbol, direction: t.direction, entryTime: bars[i].time,
    entryPrice: live, slPrice: t.origSlPrice, origSlPrice: t.origSlPrice, tp1Price: t.tp1Price, tp2Price: t.tp2Price,
    rr1: parseFloat((((t.tp1Price - live) * dir) / risk).toFixed(2)),
    rr2: parseFloat((((t.tp2Price - live) * dir) / risk).toFixed(2)),
  };
  for (let k = i + 1; k < bars.length; k++) {
    const { closed, trade, outcome } = core.evaluateOpenTrade(open, bars[k], config);
    open = trade;
    if (closed) return { ...outcome, tp1Hit: !!trade.tp1Hit, rr1: open.rr1 };
  }
  return null;
};

// One row per backtest signal. Pure given its inputs.
const buildRows = (trades, bars15BySymbol, deps) => {
  const { config, core, computeSafeLeverage, computeNetRR } = deps;
  const rows = [];
  for (const t of trades) {
    const bars = bars15BySymbol[t.symbol];
    if (!bars || !t.origSlPrice) continue;
    // find the trigger bar (binary search by time)
    let lo = 0, hi = bars.length - 1, idx = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (bars[mid].time === t.entryTime) { idx = mid; break; } if (bars[mid].time < t.entryTime) lo = mid + 1; else hi = mid - 1; }
    if (idx < 0) continue;
    const live = bars[idx].close;
    const dir = t.direction === 'BUY' ? 1 : -1;
    const riskMult = riskMultFor(t, config, core);
    const pastSl = dir === 1 ? live <= t.origSlPrice : live >= t.origSlPrice;
    const originalToTp1 = (t.tp1Price - t.entryPrice) * dir;
    const remaining = (t.tp1Price - live) * dir;
    const pctRemaining = originalToTp1 > 0 ? remaining / originalToTp1 : -1;
    const stale = !(originalToTp1 > 0) || remaining < originalToTp1 * MIN_REMAINING_PCT;
    let netRR = null, leverage = null, riskDistPct = null;
    if (!pastSl) {
      leverage = computeSafeLeverage(live, t.origSlPrice, MAX_LEVERAGE).leverage;
      const n = computeNetRR({ entryPrice: live, slPrice: t.origSlPrice, tpPrice: t.tp1Price, marginUsdt: 1, leverage });
      netRR = n ? n.netRR : null;
      riskDistPct = Math.abs(live - t.origSlPrice) / live;
    }
    const out = (!pastSl && !stale) ? walkLive(t, bars, idx, live, config, core) : null;
    rows.push({
      symbol: t.symbol, direction: t.direction, entryTime: t.entryTime, fireTime: t.entryTime + FIRE_DELAY_SEC,
      zoneEntry: t.entryPrice, live, sl: t.origSlPrice, tp1: t.tp1Price, riskMult,
      pastSl, stale, pctRemaining, netRR, leverage, riskDistPct,
      zoneRR: t.rr, zoneResult: t.result, zoneExitTime: t.exitTime,
      zoneLeverage: computeSafeLeverage(t.entryPrice, t.origSlPrice, MAX_LEVERAGE).leverage,
      zoneRiskDistPct: Math.abs(t.entryPrice - t.origSlPrice) / t.entryPrice,
      liveResult: out ? out.result : null, liveRR: out ? out.rr : null, liveExitTime: out ? out.exitTime : null,
      liveTp1Hit: out ? out.tp1Hit : null, liveRr1: out ? out.rr1 : null,
    });
  }
  return rows.sort((a, b) => a.entryTime - b.entryTime);
};

// $ simulation. mode 'live' = gated, entry at live price. mode 'zone' = the old backtest assumption (no gates).
// Sizing: either marginUsd (fixed dollars per full-size trade, like the real bot; marginOverrides per symbol) or,
// if marginUsd is not given, capital*marginPct/100. btcRules=true applies Bybit's BTCUSDT minimum (0.001 BTC):
// below it the trade is skipped; below 0.002 BTC the position cannot be split, so it exits fully at TP1.
const simulate = (rows, opts) => {
  const { mode = 'live', minNetRR = 0.35, capital = 1000, marginPct = 1, marginUsd = null, marginOverrides = {},
    maxConcurrent = 3, takerFeePct = 0.055, symbol = null, btcRules = false } = opts;
  const open = []; // {symbol, exit}
  const done = [];
  const skipped = { pastSl: 0, stale: 0, netRR: 0, noData: 0, symbolOpen: 0, maxOpen: 0, belowMinQty: 0 };
  for (const r of rows) {
    if (symbol && r.symbol !== symbol) continue;
    const fire = r.fireTime;
    for (let j = open.length - 1; j >= 0; j--) if (open[j].exit <= fire) open.splice(j, 1);
    let rr, exit, riskDist, lev, px;
    if (mode === 'live') {
      if (r.pastSl) { skipped.pastSl++; continue; }
      if (r.stale) { skipped.stale++; continue; }
      if (r.netRR == null || r.netRR < minNetRR) { skipped.netRR++; continue; }
      if (r.liveRR == null) { skipped.noData++; continue; }
      rr = r.liveRR; exit = r.liveExitTime; riskDist = r.riskDistPct; lev = r.leverage; px = r.live;
    } else {
      if (r.zoneRR == null || r.zoneExitTime == null) { skipped.noData++; continue; }
      rr = r.zoneRR; exit = r.zoneExitTime; riskDist = r.zoneRiskDistPct; lev = r.zoneLeverage; px = r.zoneEntry;
    }
    if (open.some((o) => o.symbol === r.symbol)) { skipped.symbolOpen++; continue; }
    if (open.length >= maxConcurrent) { skipped.maxOpen++; continue; }
    const base = marginUsd != null ? (marginOverrides[r.symbol] > 0 ? marginOverrides[r.symbol] : marginUsd) : capital * (marginPct / 100);
    const margin = base * r.riskMult;
    let notional = margin * lev;
    if (btcRules && r.symbol === 'BTC-USDT') {
      const qty = Math.floor((notional / px) / 0.001 + 1e-9) * 0.001;
      if (qty < 0.001 - 1e-12) { skipped.belowMinQty++; continue; }
      notional = qty * px; // the real, rounded-down position
      if (mode === 'live' && qty < 0.002 - 1e-12 && r.liveTp1Hit != null) rr = r.liveTp1Hit ? r.liveRr1 : rr; // single exit at TP1
    }
    open.push({ symbol: r.symbol, exit });
    if (r.noFill) continue; // v10.55: a resting limit that never fills holds a slot (Bybit reserves its margin) but earns/costs nothing
    const oneR = notional * riskDist;
    const fee = notional * (takerFeePct / 100) * 2;
    const pnl = rr * oneR - fee;
    done.push({ symbol: r.symbol, direction: r.direction, entryTime: r.fireTime, exitTime: exit, rr, pnl, fee, margin,
      result: mode === 'live' ? r.liveResult : r.zoneResult, netR: oneR > 0 ? pnl / oneR : 0 });
  }
  const byExit = [...done].sort((a, b) => a.exitTime - b.exitTime);
  let cum = 0, peakCum = 0, maxDdUsd = 0;
  for (const d of byExit) { cum += d.pnl; if (cum > peakCum) peakCum = cum; if (peakCum - cum > maxDdUsd) maxDdUsd = peakCum - cum; }
  let eq = capital, peak = capital, maxDD = 0;
  for (const d of byExit) { eq += d.pnl; if (eq > peak) peak = eq; const dd = (peak - eq) / peak * 100; if (dd > maxDD) maxDD = dd; }
  const wins = done.filter((d) => d.pnl > 0).length;
  const sl = done.filter((d) => d.result === 'SL').length;
  const net = done.reduce((a, d) => a + d.pnl, 0);
  const fees = done.reduce((a, d) => a + d.fee, 0);
  const netR = done.reduce((a, d) => a + d.netR, 0);
  const span = rows.length ? (rows[rows.length - 1].entryTime - rows[0].entryTime) / (7 * 86400) : 0;
  return {
    trades: done.length, wins, winRate: done.length ? wins / done.length * 100 : 0, stopLosses: sl,
    netUsd: net, feesUsd: fees, netR, returnPct: net / capital * 100, maxDdPct: maxDD, maxDdUsd,
    perWeek: span > 0 ? done.length / span : 0, worstLossUsd: done.length ? Math.min(...done.map((d) => d.pnl)) : 0,
    skipped, done,
  };
};

const f2 = (x) => (Math.round(x * 100) / 100).toFixed(2);
const pad = (s, n) => String(s).padStart(n);

const section = (rows, title, sim, fmt) => {
  const { thresholds = [0.6, 0.5, 0.45, 0.4, 0.35, 0.3, 0.2, 0], maxConcurrent = 3 } = fmt;
  const L = [];
  L.push(title);
  const zone = simulate(rows, { ...sim, mode: 'zone', maxConcurrent });
  L.push(`  A) Old backtest assumption (zone-price entry, no live gates; NOT tradable): trades ${zone.trades}, win ${f2(zone.winRate)}%, SL ${zone.stopLosses}, net $${f2(zone.netUsd)}, ${f2(zone.perWeek)}/week`);
  L.push('');
  L.push('  B) Live-style, by minimum net R:R after fees:');
  L.push('     minNetRR | trades | /week | win%  | SL | net $       | maxDD $    | worst trade $ | avg R net | refused: price/R:R/minQty');
  const tbl = {};
  for (const T of thresholds) {
    const s = simulate(rows, { ...sim, mode: 'live', minNetRR: T, maxConcurrent });
    tbl[T] = s;
    L.push(`     ${pad(T, 8)} | ${pad(s.trades, 6)} | ${pad(f2(s.perWeek), 5)} | ${pad(f2(s.winRate), 5)} | ${pad(s.stopLosses, 2)} | ${pad(f2(s.netUsd), 11)} | ${pad(f2(s.maxDdUsd), 10)} | ${pad(f2(s.worstLossUsd), 13)} | ${pad(s.trades ? f2(s.netR / s.trades) : '0.00', 9)} | ${s.skipped.pastSl + s.skipped.stale}/${s.skipped.netRR}/${s.skipped.belowMinQty}`);
  }
  return { L, tbl, zone };
};

const buildReport = (rows, o = {}) => {
  const { capital = 1000, marginPct = 1, days = '?', maxConcurrent = 3, actualMargin = 1.5, btcMargin = 3.5 } = o;
  const L = [];
  L.push('═══════════════════════════════════════════════════════════════════════');
  L.push(` MVS LIVE-STYLE REPLAY — ${days} days of signals, max ${maxConcurrent} open, one per symbol, fixed (non-compounding) margin,`);
  L.push(' 20x ceiling, taker fees both ways. R = multiples of the planned risk; $ scale linearly with trade size.');
  L.push('═══════════════════════════════════════════════════════════════════════');
  const staleN = rows.filter((r) => r.stale && !r.pastSl).length, pastN = rows.filter((r) => r.pastSl).length;
  L.push(`Signals from the backtest engine: ${rows.length}`);
  L.push(`  refused by the live price check: past stop ${pastN}, less than 15% of the move left ${staleN}  (${f2((pastN + staleN) / Math.max(1, rows.length) * 100)}%)`);
  L.push(`  reach the net R:R check: ${rows.length - pastN - staleN}`);
  L.push('');
  const actual = section(rows, `1) YOUR ACTUAL SIZE — $${actualMargin} margin per full-size trade, BTC $${btcMargin}, with Bybit's BTC minimum (0.001 BTC) and single exit at TP1 when BTC is under 0.002`,
    { marginUsd: actualMargin, marginOverrides: { 'BTC-USDT': btcMargin }, btcRules: true, capital: 5 }, { maxConcurrent });
  L.push(...actual.L);
  L.push('');
  const big = section(rows, `2) IF CAPITAL WERE $${capital} — margin ${marginPct}% = $${f2(capital * marginPct / 100)} per full-size trade (same signals, bigger dollars)`,
    { capital, marginPct }, { maxConcurrent });
  L.push(...big.L.slice(0, 1));
  L.push('  B) Live-style, by minimum net R:R after fees:');
  L.push('     minNetRR | trades | /week | win%  | SL | net $       | return% | maxDD% | worst trade $');
  for (const T of [0.6, 0.5, 0.45, 0.4, 0.35, 0.3, 0.2, 0]) {
    const s = simulate(rows, { mode: 'live', minNetRR: T, capital, marginPct, maxConcurrent });
    L.push(`     ${pad(T, 8)} | ${pad(s.trades, 6)} | ${pad(f2(s.perWeek), 5)} | ${pad(f2(s.winRate), 5)} | ${pad(s.stopLosses, 2)} | ${pad(f2(s.netUsd), 11)} | ${pad(f2(s.returnPct), 7)} | ${pad(f2(s.maxDdPct), 6)} | ${pad(f2(s.worstLossUsd), 13)}`);
  }
  L.push('');
  L.push(`  C) Trade size at minNetRR 0.35 (margin as % of $${capital}):`);
  L.push('     margin% | margin $ | trades | net $       | return% | maxDD% | worst trade $');
  for (const m of [0.25, 0.5, 1, 2, 3]) {
    const s = simulate(rows, { mode: 'live', minNetRR: 0.35, capital, marginPct: m, maxConcurrent });
    L.push(`     ${pad(m, 7)} | ${pad(f2(capital * m / 100), 8)} | ${pad(s.trades, 6)} | ${pad(f2(s.netUsd), 11)} | ${pad(f2(s.returnPct), 7)} | ${pad(f2(s.maxDdPct), 6)} | ${pad(f2(s.worstLossUsd), 13)}`);
  }
  L.push('');
  L.push('3) EXTRA TRADES BY NET R:R BAND (signals that pass the 15% check; each simulated alone, ignoring the 3-position cap):');
  const bands = [[0.6, 99], [0.5, 0.6], [0.4, 0.5], [0.35, 0.4], [0.3, 0.35], [0.2, 0.3], [0, 0.2]];
  L.push('   band        | n   | SL | net R (before fees) | avg R');
  for (const [lo, hi] of bands) {
    const s = rows.filter((r) => !r.pastSl && !r.stale && r.netRR != null && r.netRR >= lo && r.netRR < hi && r.liveRR != null);
    const tot = s.reduce((a, r) => a + r.liveRR, 0);
    L.push(`   ${pad(`${lo}..${hi === 99 ? '+' : hi}`, 11)} | ${pad(s.length, 3)} | ${pad(s.filter((r) => r.liveResult === 'SL').length, 2)} | ${pad(f2(tot), 19)} | ${s.length ? f2(tot / s.length) : '0.00'}`);
  }
  L.push('');
  L.push(`4) PER SYMBOL at minNetRR 0.35, your actual size:`);
  L.push('   symbol     | trades | win%  | SL | net $   | refused below BTC minimum');
  const syms = [...new Set(rows.map((r) => r.symbol))].sort();
  for (const sym of syms) {
    const s = simulate(rows, { mode: 'live', minNetRR: 0.35, marginUsd: actualMargin, marginOverrides: { 'BTC-USDT': btcMargin }, btcRules: true, capital: 5, maxConcurrent, symbol: sym });
    L.push(`   ${sym.padEnd(10)} | ${pad(s.trades, 6)} | ${pad(f2(s.winRate), 5)} | ${pad(s.stopLosses, 2)} | ${pad(f2(s.netUsd), 7)} | ${s.skipped.belowMinQty}`);
  }
  const btcOld = simulate(rows, { mode: 'live', minNetRR: 0.35, marginUsd: 1.5, btcRules: true, capital: 5, maxConcurrent, symbol: 'BTC-USDT' });
  L.push(`   (BTC at the old $1.5 margin would have taken ${btcOld.trades} trades, refused ${btcOld.skipped.belowMinQty} for the minimum order size)`);
  L.push('');
  L.push('Read it as a comparison between settings, not a promise: signals come from the backtest engine, live prices are');
  L.push('approximated by the trigger candle close, and real fills / the KuCoin→Bybit basis / outages differ. Small counts are noise.');
  return { text: L.join('\n'), table: actual.tbl, zone: actual.zone };
};

module.exports = { riskMultFor, walkLive, buildRows, simulate, buildReport, MIN_REMAINING_PCT, FIRE_DELAY_SEC };
