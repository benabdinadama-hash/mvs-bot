/**
 * zone-limit-replay.js — v10.54.0. READ-ONLY analysis (no orders, no keys, no state).
 * Question: what if the bot RESTED a limit order at the zone level as soon as the zone qualifies (bias vote, structure,
 * near-zone, confluence, HTF alignment, not invalidated, cooldown ok) — BEFORE the 15m rejection/trigger candle confirms —
 * instead of waiting for the confirmed signal and buying at market?
 * The catch: such an order also fills on touches that never confirm. This replay fills every qualifying zone the same way
 * and reports confirmed fills and unconfirmed fills SEPARATELY, so you can see whether the unconfirmed ones lose more than
 * the confirmed ones win.
 *
 * Candidates are recorded by backtest.js (LIVE_REPLAY=true) on every 15m bar that passes every gate EXCEPT the trigger.
 *   order  = first sighting of (symbol, direction, zone level within tolPct); levels (SL/TP1/TP2) frozen at first sighting
 *   active = until placeTime+maxBars, or lastSeen+CANCEL_GAP_BARS (the bot stops seeing the zone -> cancel)
 *   fill   = a bar trades through the level (conservative: if that bar also reaches the stop => stop-loss; TP1 in the fill bar ignored)
 *            or price already through the level when the zone first qualifies (fills at the level, conservative for the buyer)
 *   cancel = price reaches TP1 before the fill ("ran away"), or the window ends ("expired")
 *   exits  = core.evaluateOpenTrade from the fill (same rules as live)
 *   confirmed = a backtest signal exists for the same symbol+direction with entryPrice within tolPct of the level, between
 *               placement and window end + 16 bars (that zone later produced a trigger).
 * Honest limits: riskMult is taken as 1 (pre-trigger patterns unknown) so $ at "your size" are slightly optimistic, R figures are
 * unaffected; no queue priority; maker/taker fee approximation; the engine only records candidates while no trade is open for that symbol.
 */
'use strict';
const lr = require('./live-replay');
const limitMod = require('./limit-replay');

const BAR = 900;
const CANCEL_GAP_BARS = 4;
const TOL_PCT = 0.003;
const findIdx = (bars, time) => { let lo = 0, hi = bars.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].time === time) return m; if (bars[m].time < time) lo = m + 1; else hi = m - 1; } return -1; };

// cands: [{symbol, direction, time, level, sl, tp1, tp2}] sorted or not. Returns orders.
const buildOrders = (cands, tolPct = TOL_PCT) => {
  const sorted = [...cands].sort((a, b) => a.time - b.time);
  const active = {}; // symbol|direction -> order
  const orders = [];
  for (const c of sorted) {
    const key = c.symbol + '|' + c.direction;
    const a = active[key];
    if (a && Math.abs(c.level - a.level) / a.level <= tolPct && c.time - a.lastSeen <= (CANCEL_GAP_BARS + 4) * BAR) { a.lastSeen = c.time; continue; }
    const o = { symbol: c.symbol, direction: c.direction, placeTime: c.time, lastSeen: c.time, level: c.level, sl: c.sl, tp1: c.tp1, tp2: c.tp2 };
    active[key] = o; orders.push(o);
  }
  return orders;
};

const evaluate = (orders, signals, bars15BySymbol, deps, variant) => {
  const { config, core, computeSafeLeverage, computeNetRR } = deps;
  const { maxBars } = variant;
  const counts = { orders: 0, filled: 0, ranAway: 0, expired: 0, noData: 0, skippedPastSl: 0, confirmed: 0, unconfirmed: 0 };
  const rows = [];
  for (const o of orders) {
    const bars = bars15BySymbol[o.symbol];
    if (!bars) continue;
    const idx = findIdx(bars, o.placeTime);
    if (idx < 0) continue;
    counts.orders++;
    const dir = o.direction === 'BUY' ? 1 : -1;
    const windowBars = Math.max(1, Math.min(maxBars, Math.floor((o.lastSeen + CANCEL_GAP_BARS * BAR - o.placeTime) / BAR)));
    const t = { symbol: o.symbol, direction: o.direction, origSlPrice: o.sl, tp1Price: o.tp1, tp2Price: o.tp2, entryPrice: o.level };
    const close = bars[idx].close;
    if (dir === 1 ? close <= o.sl : close >= o.sl) { counts.skippedPastSl++; continue; }
    const alreadyThrough = dir === 1 ? close <= o.level : close >= o.level;
    let fill;
    if (alreadyThrough) fill = { status: 'filled', fillIdx: idx, stoppedInFillBar: false };
    else fill = limitMod.tryFill(t, bars, idx, o.level, windowBars);
    if (fill.status === 'ran_away') { counts.ranAway++; continue; }
    if (fill.status === 'expired') { counts.expired++; continue; }
    if (fill.status === 'no_data') { counts.noData++; continue; }
    const L = o.level;
    const lev = computeSafeLeverage(L, o.sl, 20).leverage;
    const n = computeNetRR({ entryPrice: L, slPrice: o.sl, tpPrice: o.tp1, marginUsdt: 1, leverage: lev });
    const res = fill.stoppedInFillBar
      ? { result: 'SL', rr: -1, exitTime: bars[fill.fillIdx].time + BAR, tp1Hit: false, rr1: 0 }
      : lr.walkLive(t, bars, fill.fillIdx, L, config, core);
    const fillTime = bars[fill.fillIdx].time + (alreadyThrough ? BAR : 0);
    const winEnd = o.placeTime + (windowBars + 16) * BAR;
    const confirmed = signals.some((s) => s.symbol === o.symbol && s.direction === o.direction
      && Math.abs(s.entryPrice - L) / L <= TOL_PCT && s.entryTime >= o.placeTime && s.entryTime <= winEnd);
    counts.filled++;
    if (confirmed) counts.confirmed++; else counts.unconfirmed++;
    rows.push({
      symbol: o.symbol, direction: o.direction, entryTime: fillTime, fireTime: fillTime, zoneEntry: L, live: L, sl: o.sl, tp1: o.tp1,
      riskMult: 1, pastSl: false, stale: false, pctRemaining: null, netRR: n ? n.netRR : null, leverage: lev,
      riskDistPct: Math.abs(L - o.sl) / L, zoneRR: null, zoneResult: null, zoneExitTime: null, zoneLeverage: lev, zoneRiskDistPct: Math.abs(L - o.sl) / L,
      liveResult: res ? res.result : null, liveRR: res ? res.rr : null, liveExitTime: res ? res.exitTime : null,
      liveTp1Hit: res ? res.tp1Hit : null, liveRr1: res ? res.rr1 : null, confirmed,
    });
  }
  rows.sort((a, b) => a.fireTime - b.fireTime);
  return { rows, counts };
};

const groupStats = (rows) => {
  const done = rows.filter((r) => r.liveRR != null);
  const sl = done.filter((r) => r.liveResult === 'SL').length;
  const totR = done.reduce((a, r) => a + r.liveRR, 0);
  return { n: done.length, sl, winRate: done.length ? done.filter((r) => r.liveRR > 0.05).length / done.length * 100 : 0, totR, avgR: done.length ? totR / done.length : 0 };
};

const f2 = (x) => (Math.round(x * 100) / 100).toFixed(2);
const pad = (s, n) => String(s).padStart(n);

const buildZoneReport = (cands, signals, bars15BySymbol, deps, o = {}) => {
  const { capital = 1000, marginPct = 1, days = '?', actualMargin = 1.5, btcMargin = 3.5, makerFeePct = 0.02, takerFeePct = 0.055, marketRows = null } = o;
  const orders = buildOrders(cands);
  const variants = o.variants || [{ maxBars: 32, name: 'zone limit, 8h' }, { maxBars: 96, name: 'zone limit, 24h' }, { maxBars: 192, name: 'zone limit, 48h' }];
  const fee = (makerFeePct + takerFeePct) / 2;
  const simAct = { marginUsd: actualMargin, marginOverrides: { 'BTC-USDT': btcMargin }, btcRules: true, capital: 5, takerFeePct: fee };
  const L = [];
  L.push('═══════════════════════════════════════════════════════════════════════');
  L.push(` MVS PRE-SIGNAL ZONE LIMIT REPLAY — ${days} days. A limit rests at every qualifying zone BEFORE the trigger candle.`);
  L.push(` Candidate bars recorded: ${cands.length}; distinct zone orders: ${orders.length}. Entry maker ${makerFeePct}%, exit taker ${takerFeePct}%.`);
  L.push(' Fills on zones that later confirm AND on zones that never do are both counted — that is the whole point of this test.');
  L.push('═══════════════════════════════════════════════════════════════════════');
  const results = [];
  for (const v of variants) {
    const { rows, counts } = evaluate(orders, signals, bars15BySymbol, deps, v);
    results.push({ ...v, rows, counts });
  }
  L.push('');
  L.push('A) WHAT HAPPENS TO THE ORDERS');
  L.push('  variant           | orders | filled | ran-away | expired | fills confirmed later | fills never confirmed');
  for (const r of results) L.push(`  ${r.name.padEnd(17)} | ${pad(r.counts.orders, 6)} | ${pad(r.counts.filled, 6)} | ${pad(r.counts.ranAway, 8)} | ${pad(r.counts.expired, 7)} | ${pad(r.counts.confirmed, 21)} | ${pad(r.counts.unconfirmed, 21)}`);
  L.push('');
  L.push('B) THE KEY CHECK — confirmed fills vs never-confirmed fills (R = multiples of planned risk, before fees, every filled order, no concurrency cap)');
  L.push('  variant           | group           |   n | SL | win%  | total R | avg R');
  for (const r of results) {
    for (const [name, rows] of [['confirmed', r.rows.filter((x) => x.confirmed)], ['never confirmed', r.rows.filter((x) => !x.confirmed)], ['ALL fills', r.rows]]) {
      const g = groupStats(rows);
      L.push(`  ${r.name.padEnd(17)} | ${name.padEnd(15)} | ${pad(g.n, 3)} | ${pad(g.sl, 2)} | ${pad(f2(g.winRate), 5)} | ${pad(f2(g.totR), 7)} | ${pad(f2(g.avgR), 5)}`);
    }
  }
  L.push('');
  L.push('C) DOLLARS (max 3 open, one per symbol, fees included), your actual size and $' + capital + ' at ' + marginPct + '%');
  L.push('  variant           | gate | trades | /week | win%  | SL | net $ (your size) | avg R | $1000 net | return% | maxDD%');
  for (const r of results) {
    for (const g of [0.35, 0]) {
      const a = lr.simulate(r.rows, { ...simAct, mode: 'live', minNetRR: g });
      const b = lr.simulate(r.rows, { mode: 'live', minNetRR: g, capital, marginPct, takerFeePct: fee });
      L.push(`  ${r.name.padEnd(17)} | ${pad(g, 4)} | ${pad(a.trades, 6)} | ${pad(f2(a.perWeek), 5)} | ${pad(f2(a.winRate), 5)} | ${pad(a.stopLosses, 2)} | ${pad(f2(a.netUsd), 17)} | ${pad(a.trades ? f2(a.netR / a.trades) : '0.00', 5)} | ${pad(f2(b.netUsd), 9)} | ${pad(f2(b.returnPct), 7)} | ${pad(f2(b.maxDdPct), 6)}`);
    }
  }
  if (marketRows) {
    L.push('  --- for comparison, today\'s MARKET entry from the signal list (same fee model as live):');
    for (const g of [0.35, 0]) {
      const a = lr.simulate(marketRows, { ...simAct, takerFeePct, mode: 'live', minNetRR: g });
      const b = lr.simulate(marketRows, { mode: 'live', minNetRR: g, capital, marginPct, takerFeePct });
      L.push(`  ${'MARKET (today)'.padEnd(17)} | ${pad(g, 4)} | ${pad(a.trades, 6)} | ${pad(f2(a.perWeek), 5)} | ${pad(f2(a.winRate), 5)} | ${pad(a.stopLosses, 2)} | ${pad(f2(a.netUsd), 17)} | ${pad(a.trades ? f2(a.netR / a.trades) : '0.00', 5)} | ${pad(f2(b.netUsd), 9)} | ${pad(f2(b.returnPct), 7)} | ${pad(f2(b.maxDdPct), 6)}`);
    }
  }
  L.push('');
  L.push('How to read: if "never confirmed" fills have clearly negative avg R and cancel out the confirmed ones, resting orders at zones do NOT work.');
  L.push('If ALL fills stay positive after fees with sane drawdown, a pre-signal zone limit is worth designing. Small counts are noise.');
  L.push('Honest limits: riskMult=1 here (pre-trigger patterns unknown) so $ at your size are slightly optimistic; R figures are exact for the rules above.');
  return { text: L.join('\n'), results, orders };
};

module.exports = { buildOrders, evaluate, buildZoneReport, groupStats, CANCEL_GAP_BARS, TOL_PCT };
