/**
 * limit-replay.js — v10.53.0. READ-ONLY analysis (no orders, no keys, no state).
 * Question: what if, when a signal fires, the bot rested a LIMIT order (pullback toward the zone) instead of buying at market?
 * For each backtest signal and each variant (fraction f of the way from the live price back to the zone, expiry N bars of 15m):
 *   - limit price L = live - dir*f*pullback, pullback = (live-zone)*dir. If price is already at/through the zone side
 *     (pullback <= 0) the order is marketable -> fills at live (same as today).
 *   - order is placed right after the trigger bar closes; watched bar by bar for N bars:
 *       fills when the bar trades through L (low<=L for BUY, high>=L for SELL). Conservative inside the fill bar:
 *       if that same bar also reaches the stop, it is a stop-loss; TP1 in the fill bar is ignored; walking starts NEXT bar.
 *       if a bar reaches TP1 before the order filled -> order cancelled ("ran away": move left without us)
 *       if N bars pass without a fill -> cancelled ("expired")
 *   - filled trades walk forward from L with core.evaluateOpenTrade (same exits as live), risk/leverage/net R:R recomputed at L.
 *   - fees: maker on entry (makerFeePct, default 0.02%), taker on exit (0.055%) -> pass takerFeePct/makerFeePct.
 * HYBRID = keep today's market entry when it passes the live gates, otherwise rest a limit at the zone for signals the gates refuse.
 * Pure given inputs; honest limits: fills assume no queue priority (price must trade THROUGH L by touching it).
 */
'use strict';
const lr = require('./live-replay');

const MAX_LEVERAGE = 20;
const findIdx = (bars, time) => { let lo = 0, hi = bars.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].time === time) return m; if (bars[m].time < time) lo = m + 1; else hi = m - 1; } return -1; };

// Returns { status: 'filled'|'ran_away'|'expired'|'no_data', fillIdx, L, ... }
const tryFill = (t, bars, idx, L, maxBars, opts = {}) => {
  const cancelOnTp1 = opts.cancelOnTp1 !== false; // v10.57: false = keep resting after price passed TP1 (the zone setup is still valid)
  const dir = t.direction === 'BUY' ? 1 : -1;
  for (let k = idx + 1; k <= Math.min(idx + maxBars, bars.length - 1); k++) {
    const b = bars[k];
    const touched = dir === 1 ? b.low <= L : b.high >= L;
    if (touched) {
      const stopped = dir === 1 ? b.low <= t.origSlPrice : b.high >= t.origSlPrice;
      return { status: 'filled', fillIdx: k, stoppedInFillBar: stopped };
    }
    const ran = dir === 1 ? b.high >= t.tp1Price : b.low <= t.tp1Price;
    if (ran && cancelOnTp1) return { status: 'ran_away', fillIdx: k };
  }
  return { status: idx + maxBars >= bars.length ? 'no_data' : 'expired' };
};

// One derived row per signal per variant, shaped like live-replay rows so simulate(...,{mode:'live'}) can be reused.
const limitRows = (trades, bars15BySymbol, deps, variant) => {
  const { config, core, computeSafeLeverage, computeNetRR } = deps;
  const { f, maxBars } = variant;
  const out = [];
  const counts = { signals: 0, filled: 0, ranAway: 0, expired: 0, noData: 0, marketable: 0 };
  const lost = { ranAwayR: 0, expiredR: 0 }; // what the unfilled signals WOULD have made as zone entries (their zoneRR)
  for (const t of trades) {
    const bars = bars15BySymbol[t.symbol];
    if (!bars || !t.origSlPrice) continue;
    const idx = findIdx(bars, t.entryTime);
    if (idx < 0) continue;
    counts.signals++;
    const dir = t.direction === 'BUY' ? 1 : -1;
    const live = bars[idx].close;
    const pastSl = dir === 1 ? live <= t.origSlPrice : live >= t.origSlPrice;
    if (pastSl) continue;
    const pullback = (live - t.entryPrice) * dir;
    const L = pullback > 0 ? live - dir * f * pullback : live;
    const marketable = !(pullback > 0) || f === 0;
    let fill = { status: 'filled', fillIdx: idx, stoppedInFillBar: false };
    if (!marketable) {
      fill = tryFill(t, bars, idx, L, maxBars);
      if (fill.status === 'ran_away') { counts.ranAway++; lost.ranAwayR += t.rr || 0; continue; }
      if (fill.status === 'expired') { counts.expired++; lost.expiredR += t.rr || 0; continue; }
      if (fill.status === 'no_data') { counts.noData++; continue; }
    } else counts.marketable++;
    counts.filled++;
    const lev = computeSafeLeverage(L, t.origSlPrice, MAX_LEVERAGE).leverage;
    const n = computeNetRR({ entryPrice: L, slPrice: t.origSlPrice, tpPrice: t.tp1Price, marginUsdt: 1, leverage: lev });
    let res;
    if (fill.stoppedInFillBar) res = { result: 'SL', rr: -1, exitTime: bars[fill.fillIdx].time + 900, tp1Hit: false, rr1: 0 };
    else res = lr.walkLive(t, bars, fill.fillIdx, L, config, core);
    const fillTime = bars[fill.fillIdx].time + (marketable ? 900 : 0);
    out.push({
      symbol: t.symbol, direction: t.direction, entryTime: fillTime, fireTime: fillTime, zoneEntry: t.entryPrice, live: L, sl: t.origSlPrice, tp1: t.tp1Price,
      riskMult: lr.riskMultFor(t, config, core), pastSl: false, stale: false, pctRemaining: null,
      netRR: n ? n.netRR : null, leverage: lev, riskDistPct: Math.abs(L - t.origSlPrice) / L,
      zoneRR: t.rr, zoneResult: t.result, zoneExitTime: t.exitTime, zoneLeverage: lev, zoneRiskDistPct: Math.abs(t.entryPrice - t.origSlPrice) / t.entryPrice,
      liveResult: res ? res.result : null, liveRR: res ? res.rr : null, liveExitTime: res ? res.exitTime : null,
      liveTp1Hit: res ? res.tp1Hit : null, liveRr1: res ? res.rr1 : null, limitFilledAfterBars: marketable ? 0 : fill.fillIdx - idx,
    });
  }
  out.sort((a, b) => a.fireTime - b.fireTime);
  return { rows: out, counts, lost };
};

// Hybrid: market entry (live-replay row) when it passes gates; otherwise a limit at the zone (f=1) for the refused signal.
const hybridRows = (marketRows, limitRowsF1, minNetRR) => {
  const key = (r) => r.symbol + '|' + (r.zoneEntry) + '|' + r.direction;
  const marketPass = new Set(marketRows.filter((r) => !r.pastSl && !r.stale && r.netRR != null && r.netRR >= minNetRR && r.liveRR != null)
    .map((r) => r.symbol + '|' + r.entryTime));
  const out = marketRows.filter((r) => marketPass.has(r.symbol + '|' + r.entryTime));
  const usedSignal = new Set(marketRows.filter((r) => marketPass.has(r.symbol + '|' + r.entryTime)).map(key));
  for (const r of limitRowsF1) if (!usedSignal.has(key(r)) && r.limitFilledAfterBars !== 0 && r.netRR != null && r.netRR >= minNetRR && r.liveRR != null) out.push(r);
  return out.sort((a, b) => a.fireTime - b.fireTime);
};

const f2 = (x) => (Math.round(x * 100) / 100).toFixed(2);
const pad = (s, n) => String(s).padStart(n);

const buildLimitReport = (trades, bars15BySymbol, deps, o = {}) => {
  const { capital = 1000, marginPct = 1, days = '?', actualMargin = 1.5, btcMargin = 3.5, makerFeePct = 0.02, takerFeePct = 0.055 } = o;
  const variants = o.variants || [
    { f: 0, maxBars: 0, name: 'MARKET (today)' },
    { f: 0.5, maxBars: 8, name: 'limit half-way, 2h' }, { f: 0.5, maxBars: 32, name: 'limit half-way, 8h' },
    { f: 1, maxBars: 8, name: 'limit at ZONE, 2h' }, { f: 1, maxBars: 16, name: 'limit at ZONE, 4h' },
    { f: 1, maxBars: 32, name: 'limit at ZONE, 8h' }, { f: 1, maxBars: 96, name: 'limit at ZONE, 24h' },
  ];
  const gates = [0.35, 0];
  const simAct = { marginUsd: actualMargin, marginOverrides: { 'BTC-USDT': btcMargin }, btcRules: true, capital: 5, takerFeePct };
  const L = [];
  L.push('═══════════════════════════════════════════════════════════════════════');
  L.push(` MVS LIMIT-ORDER REPLAY — ${days} days of signals. Market entry (today) vs a limit order resting after the signal.`);
  L.push(` Entry fee: market = taker ${takerFeePct}%, limit = maker ${makerFeePct}% (approximated by lowering the round-trip fee). Exit fee taker ${takerFeePct}%.`);
  L.push(' Max 3 open, one per symbol, 20x ceiling. A limit that never fills costs nothing and takes no slot.');
  L.push('═══════════════════════════════════════════════════════════════════════');
  const results = [];
  const run = (name, rows, entryFee) => {
    const fee = (entryFee + takerFeePct) / 2; // simulate() charges fee*2 round trip
    const r = {};
    for (const g of gates) {
      const a = lr.simulate(rows, { ...simAct, mode: 'live', minNetRR: g, takerFeePct: fee });
      const b = lr.simulate(rows, { mode: 'live', minNetRR: g, capital, marginPct, takerFeePct: fee });
      r[g] = { a, b };
    }
    return r;
  };
  const table = (gate) => {
    L.push(`  net R:R gate = ${gate}${gate === 0 ? ' (NO gate)' : ' (current)'}`);
    L.push('  variant                  | signals | filled | ran-away | expired | trades | win%  | SL | net $ (your size) | avg R | $1000@1% net | return% | maxDD%');
    for (const v of results) {
      const x = v.res[gate];
      L.push(`  ${v.name.padEnd(24)} | ${pad(v.counts.signals, 7)} | ${pad(v.counts.filled, 6)} | ${pad(v.counts.ranAway, 8)} | ${pad(v.counts.expired, 7)} | ${pad(x.a.trades, 6)} | ${pad(f2(x.a.winRate), 5)} | ${pad(x.a.stopLosses, 2)} | ${pad(f2(x.a.netUsd), 17)} | ${pad(x.a.trades ? f2(x.a.netR / x.a.trades) : '0.00', 5)} | ${pad(f2(x.b.netUsd), 12)} | ${pad(f2(x.b.returnPct), 7)} | ${pad(f2(x.b.maxDdPct), 6)}`);
    }
  };
  for (const v of variants) {
    const { rows, counts, lost } = limitRows(trades, bars15BySymbol, deps, v);
    results.push({ ...v, rows, counts, lost, res: run(v.name, rows, v.f === 0 ? takerFeePct : makerFeePct) });
  }
  // HYBRIDS (market when it passes the gate; for signals the gate refuses, rest a limit instead): at the zone, and (v10.61) half-way back, 8h
  const market = results[0];
  const addHybrid = (limVariant, name) => {
    const hybridRes = {};
    for (const g of gates) {
      const rows = hybridRows(market.rows, limVariant.rows, g);
      const fee = (0.5 * takerFeePct + 0.5 * makerFeePct + takerFeePct) / 2;
      hybridRes[g] = {
        a: lr.simulate(rows, { ...simAct, mode: 'live', minNetRR: 0, takerFeePct: fee }),
        b: lr.simulate(rows, { mode: 'live', minNetRR: 0, capital, marginPct, takerFeePct: fee }),
      };
    }
    results.push({ name, counts: { signals: market.counts.signals, filled: '-', ranAway: '-', expired: '-' }, res: hybridRes, lost: {} });
  };
  addHybrid(results.find((v) => v.f === 1 && v.maxBars === 32), 'HYBRID: mkt ok, else lim@zone 8h');
  addHybrid(results.find((v) => v.f === 0.5 && v.maxBars === 32), 'HYBRID: mkt ok, else lim half 8h');
  L.push('RESULTS'); L.push('');
  for (const g of gates) { table(g); L.push(''); }
  L.push('WHAT THE UNFILLED LIMIT ORDERS WOULD HAVE MADE (their zone-entry R, summed) — the "missed winners" check:');
  L.push('  variant                  | ran away: n / R missed | expired: n / R missed');
  for (const v of results) if (v.lost && v.lost.ranAwayR !== undefined) L.push(`  ${v.name.padEnd(24)} | ${pad(v.counts.ranAway, 9)} / ${pad(f2(v.lost.ranAwayR), 9)} | ${pad(v.counts.expired, 8)} / ${pad(f2(v.lost.expiredR), 9)}`);
  L.push('');
  L.push('How to read: compare "net $" and "avg R" across rows. If the limit rows beat MARKET even after counting the trades that never fill, limit orders');
  L.push('are better. If "R missed" is large and the filled trades lose more often, the pullback only fills the weaker setups.');
  L.push('Honest limits: signals come from the backtest engine; fills need price to TRADE THROUGH the limit (no queue priority);');
  L.push('a limit resting at the zone BEFORE the signal exists is NOT tested (it would also fill on zones that never confirm). Small counts are noise.');
  return { text: L.join('\n'), results };
};

module.exports = { tryFill, limitRows, hybridRows, buildLimitReport };
