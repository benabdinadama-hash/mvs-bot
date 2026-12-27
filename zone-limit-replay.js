/**
 * zone-limit-replay.js — v10.54.0. READ-ONLY analysis (no orders, no keys, no state).
 * Question: what if the bot RESTED a limit order at the zone level as soon as the zone qualifies (bias vote, structure,
 * near-zone, confluence, HTF alignment, not invalidated, cooldown ok) — BEFORE the 15m rejection/trigger candle confirms —
 * instead of waiting for the confirmed signal and buying at market?
 * The catch: such an order also fills on touches that never confirm. This replay fills every qualifying zone the same way
 * and reports confirmed fills and unconfirmed fills SEPARATELY, so you can see whether the unconfirmed ones lose more than
 * the confirmed ones win.
 *
 * Candidates are recorded by backtest.js (LIVE_REPLAY=true) on every 15m bar that passes every gate EXCEPT the trigger AND, since
 * v10.55, EXCEPT the near-zone proximity gate (pre=true: price not yet at the zone). The near-zone gate fires when the 1H wick has
 * ALREADY entered the zone, so an order placed only then is placed too late (v10.54 result: 495 of 557 ran away). Pre-zone candidates
 * are the zones the bot already knows about while it shows WAITING_FOR_ZONE.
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
const buildOrders = (cands, tolPct = TOL_PCT, gapBars = CANCEL_GAP_BARS) => {
  const sorted = [...cands].sort((a, b) => a.time - b.time);
  const active = {}; // symbol|direction -> order
  const orders = [];
  for (const c of sorted) {
    const key = c.symbol + '|' + c.direction;
    const a = active[key];
    if (a && Math.abs(c.level - a.level) / a.level <= tolPct && c.time - a.lastSeen <= (gapBars + 4) * BAR) { a.lastSeen = c.time; a.points.push({ time: c.time, px: c.px, atr: c.atr }); continue; }
    const o = { gap: gapBars, symbol: c.symbol, direction: c.direction, placeTime: c.time, lastSeen: c.time, level: c.level, sl: c.sl, tp1: c.tp1, tp2: c.tp2, atr: c.atr, px: c.px, points: [{ time: c.time, px: c.px, atr: c.atr }] };
    active[key] = o; orders.push(o);
  }
  return orders;
};

const evaluate = (orders, signals, bars15BySymbol, deps, variant) => {
  const { config, core, computeSafeLeverage, computeNetRR } = deps;
  const { maxBars, maxDistAtr = Infinity, keepPastTp1 = false } = variant;
  const counts = { orders: 0, filled: 0, ranAway: 0, expired: 0, noData: 0, skippedPastSl: 0, skippedFar: 0, confirmed: 0, unconfirmed: 0 };
  const rows = [];   // FILLED trades only (uncapped statistics)
  const slots = [];  // every placed order, filled or not, for the slot-aware dollar simulation
  for (const o0 of orders) {
    const bars = bars15BySymbol[o0.symbol];
    if (!bars) continue;
    // With a distance limit the order is placed on the FIRST bar of the episode where price is within maxDistAtr ATR of the level
    // (the zone is known earlier, but the bot only rests the order once price is that close).
    let o = o0;
    if (maxDistAtr !== Infinity) {
      const pt = o0.points.find((p) => p.atr > 0 && Math.abs(p.px - o0.level) / p.atr <= maxDistAtr);
      if (!pt) { counts.skippedFar++; continue; }
      o = { ...o0, placeTime: pt.time };
    }
    const idx = findIdx(bars, o.placeTime);
    if (idx < 0) continue;
    const dir = o.direction === 'BUY' ? 1 : -1;
    const close = bars[idx].close;
    counts.orders++;
    const windowBars = Math.max(1, Math.min(maxBars, Math.floor((o.lastSeen + (o.gap || CANCEL_GAP_BARS) * BAR - o.placeTime) / BAR)));
    const t = { symbol: o.symbol, direction: o.direction, origSlPrice: o.sl, tp1Price: o.tp1, tp2Price: o.tp2, entryPrice: o.level };
    if (dir === 1 ? close <= o.sl : close >= o.sl) { counts.skippedPastSl++; counts.orders--; continue; }
    const alreadyThrough = dir === 1 ? close <= o.level : close >= o.level;
    let fill;
    if (alreadyThrough) fill = { status: 'filled', fillIdx: idx, stoppedInFillBar: false };
    else fill = limitMod.tryFill(t, bars, idx, o.level, windowBars, { cancelOnTp1: !keepPastTp1 });
    const L = o.level;
    const lev = computeSafeLeverage(L, o.sl, 20).leverage;
    const n = computeNetRR({ entryPrice: L, slPrice: o.sl, tpPrice: o.tp1, marginUsdt: 1, leverage: lev });
    const base = {
      symbol: o.symbol, direction: o.direction, entryTime: o.placeTime, fireTime: o.placeTime, zoneEntry: L, live: L, sl: o.sl, tp1: o.tp1,
      riskMult: 1, pastSl: false, stale: false, pctRemaining: null, netRR: n ? n.netRR : null, leverage: lev,
      riskDistPct: Math.abs(L - o.sl) / L, zoneRR: null, zoneResult: null, zoneExitTime: null, zoneLeverage: lev, zoneRiskDistPct: Math.abs(L - o.sl) / L,
    };
    if (fill.status === 'ran_away' || fill.status === 'expired' || fill.status === 'no_data') {
      if (fill.status === 'ran_away') counts.ranAway++; else if (fill.status === 'expired') counts.expired++; else counts.noData++;
      const endTime = fill.status === 'ran_away' ? bars[fill.fillIdx].time + BAR : o.placeTime + windowBars * BAR;
      slots.push({ ...base, noFill: true, liveRR: 0, liveExitTime: endTime, liveResult: 'NOFILL', liveTp1Hit: null, liveRr1: null });
      continue;
    }
    const res = fill.stoppedInFillBar
      ? { result: 'SL', rr: -1, exitTime: bars[fill.fillIdx].time + BAR, tp1Hit: false, rr1: 0 }
      : lr.walkLive(t, bars, fill.fillIdx, L, config, core);
    const winEnd = o.placeTime + (windowBars + 16) * BAR;
    const confirmed = signals.some((s) => s.symbol === o.symbol && s.direction === o.direction
      && Math.abs(s.entryPrice - L) / L <= TOL_PCT && s.entryTime >= o.placeTime && s.entryTime <= winEnd);
    counts.filled++;
    if (confirmed) counts.confirmed++; else counts.unconfirmed++;
    const row = { ...base, liveResult: res ? res.result : null, liveRR: res ? res.rr : null, liveExitTime: res ? res.exitTime : null,
      liveTp1Hit: res ? res.tp1Hit : null, liveRr1: res ? res.rr1 : null, confirmed, pre: !!o.pre };
    rows.push(row); slots.push(row);
  }
  rows.sort((a, b) => a.fireTime - b.fireTime); slots.sort((a, b) => a.fireTime - b.fireTime);
  return { rows, slots, counts };
};


// ── v10.56 TOUCH AUDIT ────────────────────────────────────────────────────────────────────────────────────────────────
// The normal backtest "enters" every confirmed signal at the zone level on the trigger bar. Was that price ever actually
// available? For each confirmed signal, find the LATEST 15m bar at or before the trigger bar whose range reached the level
// (BUY: low<=level, SELL: high>=level) and bucket by lag; also check the 32 bars AFTER the trigger (a post-signal limit).
// Outcome of a resting order that filled at that latest touch = walk with the signal's real SL/TP (conservative in the fill bar).
// This is an UPPER BOUND for any resting-order design (it assumes the order was placed in time) — if it is small, the zone-entry
// backtest profit was never reachable by ANY order type.
const BUCKETS = [
  ['touched in the trigger bar', (lag) => lag === 0],
  ['touched 1-8 bars before (<=2h)', (lag) => lag >= 1 && lag <= 8],
  ['touched 9-32 bars before (<=8h)', (lag) => lag >= 9 && lag <= 32],
  ['touched 33-96 bars before (<=24h)', (lag) => lag >= 33 && lag <= 96],
];
const touchAudit = (signals, bars15BySymbol, deps, orders = null) => {
  const { config, core } = deps;
  // v10.58: was an order at that level already RESTING (as the bot would have placed it from its own pre-zone state) when the price touched it?
  // v10.59: why was it NOT covered? 'none' = the bot had no qualifying zone for this symbol/direction at all (pre-zone state did not exist yet);
  // 'near' = a zone existed within 1% of that level (level shifted slightly); 'far' = a zone existed but >1% away; 'late' = a zone at that level
  // appeared only after the touch; 'lapsed' = it existed earlier but had stopped qualifying (gap > cancel gap, <= 24h).
  const whyNot = (t, touchTime) => {
    if (!orders) return null;
    const same = orders.filter((o) => o.symbol === t.symbol && o.direction === t.direction);
    const active = same.filter((o) => o.placeTime <= touchTime && touchTime <= o.lastSeen + (o.gap || CANCEL_GAP_BARS) * BAR);
    if (active.length) {
      const gap = Math.min(...active.map((o) => Math.abs(o.level - t.entryPrice) / t.entryPrice));
      return gap <= 0.01 ? 'near' : 'far';
    }
    const atLevel = same.filter((o) => Math.abs(o.level - t.entryPrice) / t.entryPrice <= TOL_PCT);
    if (atLevel.some((o) => o.lastSeen < touchTime && touchTime - o.lastSeen <= 96 * BAR)) return 'lapsed'; // existed before the touch, then stopped qualifying
    if (atLevel.some((o) => o.placeTime > touchTime)) return 'late';                                      // first qualified only after the touch
    return 'none';
  };
  const covered = (t, touchTime) => !orders ? null : orders.some((o) => o.symbol === t.symbol && o.direction === t.direction
    && Math.abs(o.level - t.entryPrice) / t.entryPrice <= TOL_PCT && o.placeTime <= touchTime && touchTime <= o.lastSeen + (o.gap || CANCEL_GAP_BARS) * BAR);
  const out = BUCKETS.map(([name]) => ({ name, rows: [] }));
  const after = { name: 'first touched only AFTER the trigger (<=8h)', rows: [] };
  const never = { name: 'never touched within 24h before / 8h after', rows: [] };
  for (const t of signals) {
    const bars = bars15BySymbol[t.symbol];
    if (!bars || !t.origSlPrice) continue;
    const idx = findIdx(bars, t.entryTime);
    if (idx < 0) continue;
    const dir = t.direction === 'BUY' ? 1 : -1;
    const L = t.entryPrice;
    const touches = (b) => (dir === 1 ? b.low <= L : b.high >= L);
    let k = -1;
    for (let j = idx; j >= Math.max(0, idx - 96); j--) if (touches(bars[j])) { k = j; break; }
    let walk = null, lag = null;
    if (k >= 0) {
      lag = idx - k;
      const stopped = dir === 1 ? bars[k].low <= t.origSlPrice : bars[k].high >= t.origSlPrice;
      walk = stopped ? { result: 'SL', rr: -1 } : lr.walkLive(t, bars, k, L, config, core);
      const bi = BUCKETS.findIndex(([, f]) => f(lag));
      out[bi].rows.push({ t, walk, covered: covered(t, bars[k].time), why: whyNot(t, bars[k].time) });
      continue;
    }
    let a = -1;
    for (let j = idx + 1; j <= Math.min(bars.length - 1, idx + 32); j++) if (touches(bars[j])) { a = j; break; }
    if (a >= 0) {
      const stopped = dir === 1 ? bars[a].low <= t.origSlPrice : bars[a].high >= t.origSlPrice;
      walk = stopped ? { result: 'SL', rr: -1 } : lr.walkLive(t, bars, a, L, config, core);
      after.rows.push({ t, walk, covered: covered(t, bars[a].time), why: whyNot(t, bars[a].time) });
    } else never.rows.push({ t, walk: null });
  }
  return [...out, after, never];
};

const auditReport = (groups) => {
  const L = [];
  const total = groups.reduce((a, g) => a + g.rows.length, 0);
  L.push('D) TOUCH AUDIT — was the zone price the normal backtest "enters" at ever actually available? (confirmed signals only, R before fees)');
  L.push('   "walk R" = result of a resting order filled at that touch with the real SL/TP; "backtest R" = what the normal backtest credits the same signals.');
  L.push('  bucket                                        |   n |  share | SL | win%  | walk R total | walk R avg | backtest R total');
  let touchedN = 0, touchedWalk = 0, touchedBt = 0, allBt = 0;
  groups.forEach((g, gi) => {
    const done = g.rows.filter((r) => r.walk && r.walk.rr != null);
    const walkR = done.reduce((a, r) => a + r.walk.rr, 0);
    const btR = g.rows.reduce((a, r) => a + (r.t.rr || 0), 0);
    const sl = done.filter((r) => r.walk.result === 'SL').length;
    const win = done.length ? done.filter((r) => r.walk.rr > 0.05).length / done.length * 100 : 0;
    allBt += btR;
    if (gi < BUCKETS.length) { touchedN += g.rows.length; touchedWalk += walkR; touchedBt += btR; }
    L.push(`  ${g.name.padEnd(45)} | ${pad(g.rows.length, 3)} | ${pad(f2(total ? g.rows.length / total * 100 : 0), 5)}% | ${pad(sl, 2)} | ${pad(f2(win), 5)} | ${pad(done.length ? f2(walkR) : '-', 12)} | ${pad(done.length ? f2(walkR / done.length) : '-', 10)} | ${pad(f2(btR), 16)}`);
  });
  const touchedRows = groups.slice(0, BUCKETS.length).flatMap((g) => g.rows);
  if (touchedRows.length && touchedRows[0].covered !== null) {
    const cov = touchedRows.filter((r) => r.covered && r.walk && r.walk.rr != null);
    const unc = touchedRows.filter((r) => !r.covered && r.walk && r.walk.rr != null);
    const sum = (a) => a.reduce((x, r) => x + r.walk.rr, 0);
    L.push('');
    L.push('  COVERAGE CHECK (hindsight vs what the bot could really have done): of the signals above whose zone price was touched,');
    L.push(`    had a resting order AT THAT LEVEL already in place from the bot's own pre-zone state when the touch happened: ${cov.length} of ${touchedRows.length}  (${f2(touchedRows.length ? cov.length / touchedRows.length * 100 : 0)}%) -> ${f2(sum(cov))} R`);
    L.push(`    no such order existed (the level only appeared/shifted later - a hindsight-only fill):                         ${unc.length} of ${touchedRows.length}  -> ${f2(sum(unc))} R`);
    L.push('    ...and for those, what the bot\'s own pre-zone state looked like at the moment of the touch:');
    const names = { none: 'no qualifying zone for that symbol/direction at all', near: 'a zone existed within 1% of that level (level shifted slightly)', far: 'a zone existed but more than 1% away', late: 'a zone at that level only appeared AFTER the touch', lapsed: 'a zone at that level existed earlier but had stopped qualifying' };
    for (const key of ['none', 'late', 'lapsed', 'near', 'far']) {
      const g = unc.filter((r) => r.why === key);
      L.push(`      ${pad(g.length, 3)} signals  ${pad(f2(sum(g)), 7)} R   ${names[key]}`);
    }
  }
  L.push(`  => ${touchedN} of ${total} confirmed signals (${f2(total ? touchedN / total * 100 : 0)}%) had the zone price available at or before the trigger bar;`);
  L.push(`     a perfectly-timed resting order on those would have made ${f2(touchedWalk)} R, against ${f2(touchedBt)} R the normal backtest credits those same signals`);
  L.push(`     (and ${f2(allBt)} R for all signals). The rest of the backtest profit was never reachable by a resting order at that price.`);
  return L;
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
  const variants = o.variants || [
    { maxBars: 96, maxDistAtr: 1, keepPastTp1: true, name: 'keep 24h, <=1 ATR' }, { maxBars: 96, maxDistAtr: 2, keepPastTp1: true, name: 'keep 24h, <=2 ATR' },
    { maxBars: 96, maxDistAtr: 4, keepPastTp1: true, name: 'keep 24h, <=4 ATR' }, { maxBars: 96, keepPastTp1: true, name: 'keep 24h, any distance' },
    { maxBars: 192, keepPastTp1: true, name: 'keep 48h, any distance' }, { maxBars: 96, name: 'cancel@TP1 24h, any dist' },
  ];
  const fee = (makerFeePct + takerFeePct) / 2;
  const simAct = { marginUsd: actualMargin, marginOverrides: { 'BTC-USDT': btcMargin }, btcRules: true, capital: 5, takerFeePct: fee };
  const preN = cands.filter((c) => c.pre).length;
  const weeks = Math.max(1, Number(days) / 7 || 1);
  const L = [];
  L.push('═══════════════════════════════════════════════════════════════════════');
  L.push(` MVS PRE-SIGNAL ZONE LIMIT REPLAY (v10.57) — ${days} days.`);
  L.push(` A limit rests at every zone that passes all gates except the trigger candle AND the near-zone gate (the zones the bot shows as WAITING_FOR_ZONE).`);
  L.push(` Candidate bars: ${cands.length} (${preN} before price reached the zone); distinct zone orders: ${orders.length}. Entry maker ${makerFeePct}%, exit taker ${takerFeePct}%.`);
  L.push(' Fills on zones that later confirm AND on zones that never do are both counted — that is the whole point of this test.');
  L.push('═══════════════════════════════════════════════════════════════════════');
  const results = [];
  for (const v of variants) results.push({ ...v, ...evaluate(orders, signals, bars15BySymbol, deps, v) });
  L.push('');
  L.push('A) WHAT HAPPENS TO THE ORDERS');
  L.push('  variant                   | orders | filled | ran-away | expired | too far | fills confirmed later | fills never confirmed');
  for (const r of results) L.push(`  ${r.name.padEnd(25)} | ${pad(r.counts.orders, 6)} | ${pad(r.counts.filled, 6)} | ${pad(r.counts.ranAway, 8)} | ${pad(r.counts.expired, 7)} | ${pad(r.counts.skippedFar, 7)} | ${pad(r.counts.confirmed, 21)} | ${pad(r.counts.unconfirmed, 21)}`);
  L.push('');
  L.push('B) THE KEY CHECK — confirmed vs never-confirmed fills (R = multiples of planned risk, before fees, every filled order, NO slot cap)');
  L.push('  variant                   | group           |   n | /week | SL | win%  | total R | avg R');
  for (const r of results) {
    for (const [name, rows] of [['confirmed', r.rows.filter((x) => x.confirmed)], ['never confirmed', r.rows.filter((x) => !x.confirmed)], ['ALL fills', r.rows]]) {
      const g = groupStats(rows);
      L.push(`  ${r.name.padEnd(25)} | ${name.padEnd(15)} | ${pad(g.n, 3)} | ${pad(f2(g.n / weeks), 5)} | ${pad(g.sl, 2)} | ${pad(f2(g.winRate), 5)} | ${pad(f2(g.totR), 7)} | ${pad(f2(g.avgR), 5)}`);
    }
  }
  L.push('');
  L.push('C) DOLLARS — max 3 slots shared by resting orders AND open trades (Bybit reserves margin for resting orders), one per symbol,');
  L.push('   fees included; your actual size and $' + capital + ' at ' + marginPct + '%');
  L.push('  variant                   | gate | trades | /week | win%  | SL | net $ (your size) | avg R | $1000 net | return% | maxDD%');
  for (const r of results) {
    for (const g of [0.35, 0]) {
      const a = lr.simulate(r.slots, { ...simAct, mode: 'live', minNetRR: g });
      const b = lr.simulate(r.slots, { mode: 'live', minNetRR: g, capital, marginPct, takerFeePct: fee });
      L.push(`  ${r.name.padEnd(25)} | ${pad(g, 4)} | ${pad(a.trades, 6)} | ${pad(f2(a.perWeek), 5)} | ${pad(f2(a.winRate), 5)} | ${pad(a.stopLosses, 2)} | ${pad(f2(a.netUsd), 17)} | ${pad(a.trades ? f2(a.netR / a.trades) : '0.00', 5)} | ${pad(f2(b.netUsd), 9)} | ${pad(f2(b.returnPct), 7)} | ${pad(f2(b.maxDdPct), 6)}`);
    }
  }
  if (marketRows) {
    L.push('  --- for comparison, today\'s MARKET entry from the signal list:');
    for (const g of [0.35, 0]) {
      const a = lr.simulate(marketRows, { ...simAct, takerFeePct, mode: 'live', minNetRR: g });
      const b = lr.simulate(marketRows, { mode: 'live', minNetRR: g, capital, marginPct, takerFeePct });
      L.push(`  ${'MARKET (today)'.padEnd(25)} | ${pad(g, 4)} | ${pad(a.trades, 6)} | ${pad(f2(a.perWeek), 5)} | ${pad(f2(a.winRate), 5)} | ${pad(a.stopLosses, 2)} | ${pad(f2(a.netUsd), 17)} | ${pad(a.trades ? f2(a.netR / a.trades) : '0.00', 5)} | ${pad(f2(b.netUsd), 9)} | ${pad(f2(b.returnPct), 7)} | ${pad(f2(b.maxDdPct), 6)}`);
    }
  }
  L.push('');
  L.push(...auditReport(touchAudit(signals, bars15BySymbol, deps, orders)));
  L.push('');
  L.push('E) COVERAGE vs PATIENCE — how long the bot keeps a resting order after the zone stops qualifying (hysteresis). Same 131 signals.');
  L.push('   keep-alive gap | touched signals with an order already resting | R of those (walk) | still hindsight-only');
  for (const gap of [4, 12, 24, 48]) {
    const og = buildOrders(cands, TOL_PCT, gap);
    const rows = touchAudit(signals, bars15BySymbol, deps, og).slice(0, BUCKETS.length + 1).flatMap((g) => g.rows).filter((r) => r.walk && r.walk.rr != null);
    const cov = rows.filter((r) => r.covered);
    L.push(`   ${pad(gap, 2)} bars (${pad(gap / 4, 4)}h) | ${pad(cov.length, 3)} of ${pad(rows.length, 3)} (${pad(f2(rows.length ? cov.length / rows.length * 100 : 0), 5)}%)                  | ${pad(f2(cov.reduce((a, r) => a + r.walk.rr, 0)), 17)} | ${pad(rows.length - cov.length, 3)}`);
  }
  L.push('');
  L.push('How to read: B tells you whether resting at a zone is a good trade (never-confirmed fills must not erase the confirmed ones).');
  L.push('C tells you what a 3-slot account could actually do with it (orders compete for slots in time order, which is a simple, not an optimal, choice).');
  L.push('Honest limits: riskMult=1 (pre-trigger patterns unknown) so $ at your size are slightly optimistic; R figures are exact for the rules above;');
  L.push('no queue priority; SL/TP frozen at first sighting; the engine records candidates only while no trade is open on that symbol. Small counts are noise.');
  return { text: L.join('\n'), results, orders };
};

module.exports = { touchAudit, auditReport, buildOrders, evaluate, buildZoneReport, groupStats, CANCEL_GAP_BARS, TOL_PCT };
