// Offline tests for live-replay.js — node test-live-replay.js   (no network, no keys)
const assert = require('assert');
const realCore = require('./core');
const { computeSafeLeverage } = require('./execution/leverage');
const { computeNetRR } = require('./execution/fee-estimate');
const lr = require('./live-replay');

const config = { PARTIAL_EXIT_PCT: 0.5, EARLY_TIMEOUT_BARS: 70, STRUCT_BAR_SECONDS: 3600, MAX_HOLD_1H_BARS: 200 };
const core = { evaluateOpenTrade: realCore.evaluateOpenTrade, computeRiskMultiplier: () => 1, computePOCQualityMultiplier: () => 1, computeVoteStrengthMultiplier: () => 1 };
const deps = { config, core, computeSafeLeverage, computeNetRR };
const T0 = 1_800_000_000 - (1_800_000_000 % 900);
const bar = (i, o, h, l, c) => ({ time: T0 + i * 900, open: o, high: h, low: l, close: c });
const sig = (extra) => ({ symbol: 'X-USDT', direction: 'BUY', entryTime: T0, entryPrice: 100, origSlPrice: 98, slPrice: 98, tp1Price: 103, tp2Price: 106,
  rr: 1.5, result: 'TP1+TP2', exitTime: T0 + 8 * 900, agreeing: ['1H', '4H', '15m'], ...extra });
let n = 0; const t = (name, fn) => { fn(); n++; };

t('live price near zone passes; TP1 then breakeven = half of rr1', () => {
  const bars = [bar(0, 100, 100.6, 99.9, 100.5), bar(1, 100.5, 103.5, 100.4, 103.2), bar(2, 103.2, 103.3, 100.4, 100.45)];
  const [r] = lr.buildRows([sig()], { 'X-USDT': bars }, deps);
  assert.strictEqual(r.live, 100.5); assert.ok(!r.stale && !r.pastSl);
  assert.ok(Math.abs(r.pctRemaining - 2.5 / 3) < 1e-9);
  assert.strictEqual(r.liveResult, 'TP1+BE'); assert.strictEqual(r.liveRR, 0.5); assert.strictEqual(r.liveTp1Hit, true);
  assert.ok(r.netRR > 0 && r.netRR < 1.2);
});
t('too little of the move left => stale, no walk', () => {
  const bars = [bar(0, 100, 102.9, 99.9, 102.7), bar(1, 102.7, 104, 102, 103)];
  const [r] = lr.buildRows([sig()], { 'X-USDT': bars }, deps);
  assert.ok(r.stale && r.liveRR === null);
});
t('price already through the stop => pastSl', () => {
  const bars = [bar(0, 100, 100, 96.5, 97), bar(1, 97, 98, 96, 97)];
  const [r] = lr.buildRows([sig()], { 'X-USDT': bars }, deps);
  assert.ok(r.pastSl);
});
t('SELL mirror and stop-loss outcome from the live price', () => {
  const s = sig({ direction: 'SELL', origSlPrice: 102, slPrice: 102, tp1Price: 97, tp2Price: 94 });
  const bars = [bar(0, 100, 100.1, 99.4, 99.5), bar(1, 99.5, 102.5, 99.4, 102.2)];
  const [r] = lr.buildRows([s], { 'X-USDT': bars }, deps);
  assert.ok(!r.stale && !r.pastSl); assert.strictEqual(r.liveResult, 'SL'); assert.strictEqual(r.liveRR, -1);
});
t('unknown trigger bar / missing stop are skipped, never throw', () => {
  assert.deepStrictEqual(lr.buildRows([sig({ entryTime: T0 + 5 })], { 'X-USDT': [bar(0, 1, 1, 1, 1)] }, deps), []);
  assert.deepStrictEqual(lr.buildRows([sig({ origSlPrice: 0 })], { 'X-USDT': [bar(0, 1, 1, 1, 1)] }, deps), []);
});
const row = (sym, i, extra) => ({ symbol: sym, direction: 'BUY', entryTime: T0 + i * 900, fireTime: T0 + i * 900 + 900, zoneEntry: 100, live: 100.5, sl: 98, tp1: 103, riskMult: 1,
  pastSl: false, stale: false, pctRemaining: 0.8, netRR: 0.7, leverage: 20, riskDistPct: 0.02488, zoneRR: 1.5, zoneResult: 'TP1+TP2', zoneExitTime: T0 + 100 * 900,
  zoneLeverage: 20, zoneRiskDistPct: 0.02, liveResult: 'TP1+TP2', liveRR: 1.5, liveExitTime: T0 + 100 * 900, liveTp1Hit: true, liveRr1: 1.0, ...extra });
t('net R:R minimum filters; skip reasons are counted', () => {
  const rows = [row('A', 0, { netRR: 0.7 }), row('B', 1, { netRR: 0.4 }), row('C', 2, { netRR: 0.2 }), row('D', 3, { stale: true }), row('E', 4, { pastSl: true })];
  assert.strictEqual(lr.simulate(rows, { minNetRR: 0.6 }).trades, 1);
  const s35 = lr.simulate(rows, { minNetRR: 0.35 });
  assert.strictEqual(s35.trades, 2); assert.strictEqual(s35.skipped.netRR, 1); assert.strictEqual(s35.skipped.stale, 1); assert.strictEqual(s35.skipped.pastSl, 1);
});
t('max 3 open at once and one per symbol', () => {
  const rows = [row('A', 0), row('B', 1), row('C', 2), row('D', 3), row('A', 4)];
  const s = lr.simulate(rows, { minNetRR: 0.35 });
  assert.strictEqual(s.trades, 3); assert.strictEqual(s.skipped.maxOpen, 1); assert.strictEqual(s.skipped.symbolOpen, 1);
});
t('a closed trade frees its slot', () => {
  const rows = [row('A', 0, { liveExitTime: T0 + 2 * 900 }), row('A', 5)];
  assert.strictEqual(lr.simulate(rows, { minNetRR: 0.35 }).trades, 2);
});
t('dollar math: margin x leverage x risk distance x R, minus round-trip fees', () => {
  const s = lr.simulate([row('A', 0)], { minNetRR: 0.35, marginUsd: 1.5, capital: 5 });
  const notional = 1.5 * 20, oneR = notional * 0.02488, fee = notional * 0.00055 * 2;
  assert.ok(Math.abs(s.netUsd - (1.5 * oneR - fee)) < 1e-9);
  const big = lr.simulate([row('A', 0)], { minNetRR: 0.35, capital: 1000, marginPct: 1 });
  assert.ok(Math.abs(big.netUsd / s.netUsd - (10 / 1.5)) < 1e-6);
});
t('BTC minimum order: $1.5 margin refused, $3.5 trades one 0.001 BTC position with a single exit at TP1', () => {
  const b = row('BTC-USDT', 0, { zoneEntry: 47000, live: 47100, riskDistPct: 0.015, zoneRiskDistPct: 0.015, liveRR: 1.1, liveRr1: 1.2, liveTp1Hit: true });
  const old = lr.simulate([b], { minNetRR: 0.35, marginUsd: 1.5, btcRules: true, capital: 5 });
  assert.strictEqual(old.trades, 0); assert.strictEqual(old.skipped.belowMinQty, 1);
  const nw = lr.simulate([b], { minNetRR: 0.35, marginUsd: 1.5, marginOverrides: { 'BTC-USDT': 3.5 }, btcRules: true, capital: 5 });
  assert.strictEqual(nw.trades, 1);
  assert.strictEqual(nw.done[0].rr, 1.2); // single exit at TP1, not the blended 1.1
  const notional = 0.001 * 47100;
  assert.ok(Math.abs(nw.done[0].pnl - (1.2 * notional * 0.015 - notional * 0.0011)) < 1e-9);
});
t('zone mode reproduces the old assumption and ignores live gates', () => {
  const s = lr.simulate([row('A', 0, { stale: true, netRR: 0.01 })], { mode: 'zone', marginUsd: 1.5, capital: 5 });
  assert.strictEqual(s.trades, 1); assert.strictEqual(s.done[0].rr, 1.5);
});
t('report renders for empty and normal input without throwing', () => {
  assert.ok(lr.buildReport([], {}).text.includes('LIVE-STYLE REPLAY'));
  const rows = [row('A', 0), row('B', 1, { netRR: 0.4 }), row('BTC-USDT', 2, { live: 47100, zoneEntry: 47000 })];
  const rep = lr.buildReport(rows, { days: 360 });
  assert.ok(rep.text.includes('YOUR ACTUAL SIZE') && rep.text.includes('IF CAPITAL WERE $1000') && rep.text.includes('PER SYMBOL'));
});
console.log(`✅ ${n} tests passed`);
