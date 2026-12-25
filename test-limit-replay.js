// Offline tests for limit-replay.js — node test-limit-replay.js
const assert = require('assert');
const realCore = require('./core');
const { computeSafeLeverage } = require('./execution/leverage');
const { computeNetRR } = require('./execution/fee-estimate');
const lim = require('./limit-replay');
const config = { PARTIAL_EXIT_PCT: 0.5, EARLY_TIMEOUT_BARS: 70, STRUCT_BAR_SECONDS: 3600, MAX_HOLD_1H_BARS: 200 };
const core = { evaluateOpenTrade: realCore.evaluateOpenTrade, computeRiskMultiplier: () => 1, computePOCQualityMultiplier: () => 1, computeVoteStrengthMultiplier: () => 1 };
const deps = { config, core, computeSafeLeverage, computeNetRR };
const T0 = 1_800_000_000 - (1_800_000_000 % 900);
const bar = (i, o, h, l, c) => ({ time: T0 + i * 900, open: o, high: h, low: l, close: c });
const sig = (x) => ({ symbol: 'X-USDT', direction: 'BUY', entryTime: T0, entryPrice: 100, origSlPrice: 98, slPrice: 98, tp1Price: 104, tp2Price: 108, rr: 2, result: 'TP1+TP2', ...x });
const V = (f, maxBars) => ({ f, maxBars });
let n = 0; const t = (name, fn) => { fn(); n++; };

t('pullback to the zone fills; walk starts from the limit price and can win', () => {
  const bars = [bar(0, 100, 101.9, 100, 101.8), bar(1, 101.8, 101.9, 99.9, 100.2), bar(2, 100.2, 104.5, 100.1, 104.2), bar(3, 104.2, 108.5, 104, 108.3)];
  const { rows, counts } = lim.limitRows([sig()], { 'X-USDT': bars }, deps, V(1, 8));
  assert.strictEqual(counts.filled, 1); assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].live, 100); assert.strictEqual(rows[0].limitFilledAfterBars, 1);
  assert.ok(rows[0].liveRR > 1.5); assert.ok(rows[0].fireTime === bars[1].time);
});
t('half-way limit fills at the midpoint price', () => {
  const bars = [bar(0, 100, 101.9, 100, 102), bar(1, 102, 102, 100.9, 101.5), bar(2, 101.5, 105, 101.4, 104.5)];
  const { rows } = lim.limitRows([sig()], { 'X-USDT': bars }, deps, V(0.5, 8));
  assert.strictEqual(rows[0].live, 101);
});
t('price runs to TP1 without pulling back => ran away, no trade, missed R is counted', () => {
  const bars = [bar(0, 100, 101.9, 100, 102), bar(1, 102, 104.5, 101.5, 104.2)];
  const { rows, counts, lost } = lim.limitRows([sig()], { 'X-USDT': bars }, deps, V(1, 8));
  assert.strictEqual(rows.length, 0); assert.strictEqual(counts.ranAway, 1); assert.strictEqual(lost.ranAwayR, 2);
});
t('no fill within the expiry => expired', () => {
  const bars = [bar(0, 100, 102, 100, 102), bar(1, 102, 103, 101.5, 102.5), bar(2, 102.5, 103, 101.5, 102.5), bar(3, 102.5, 103, 101.5, 102.5)];
  const { counts } = lim.limitRows([sig()], { 'X-USDT': bars }, deps, V(1, 2));
  assert.strictEqual(counts.expired, 1);
});
t('same bar fills AND hits the stop => counted as a stop-loss (conservative)', () => {
  const bars = [bar(0, 100, 102, 100, 102), bar(1, 102, 102.1, 97.5, 98)];
  const { rows } = lim.limitRows([sig()], { 'X-USDT': bars }, deps, V(1, 8));
  assert.strictEqual(rows[0].liveResult, 'SL'); assert.strictEqual(rows[0].liveRR, -1);
});
t('live price already at/under the zone => marketable, fills at live like today', () => {
  const bars = [bar(0, 100, 100.2, 99.4, 99.6), bar(1, 99.6, 105, 99.5, 104.5)];
  const { rows, counts } = lim.limitRows([sig()], { 'X-USDT': bars }, deps, V(1, 8));
  assert.strictEqual(counts.marketable, 1); assert.strictEqual(rows[0].live, 99.6); assert.strictEqual(rows[0].limitFilledAfterBars, 0);
});
t('SELL mirror', () => {
  const s = sig({ direction: 'SELL', origSlPrice: 102, slPrice: 102, tp1Price: 96, tp2Price: 92 });
  const bars = [bar(0, 100, 100, 98.1, 98.2), bar(1, 98.2, 100.1, 98, 99.8), bar(2, 99.8, 99.9, 96.2, 96.4), bar(3, 96.4, 96.5, 95.5, 95.8), bar(4, 95.8, 100.2, 95.7, 100.1)];
  const { rows } = lim.limitRows([s], { 'X-USDT': bars }, deps, V(1, 8));
  assert.strictEqual(rows[0].live, 100); assert.ok(rows[0].liveRR > 0);
});
t('f=0 reproduces market entry at the live (close) price', () => {
  const bars = [bar(0, 100, 101.9, 100, 101.8), bar(1, 101.8, 105, 101.7, 104.8)];
  const { rows } = lim.limitRows([sig()], { 'X-USDT': bars }, deps, V(0, 0));
  assert.strictEqual(rows[0].live, 101.8);
});
t('past-the-stop signals produce no order', () => {
  const bars = [bar(0, 100, 100, 96.5, 97), bar(1, 97, 98, 96, 97)];
  assert.strictEqual(lim.limitRows([sig()], { 'X-USDT': bars }, deps, V(1, 8)).rows.length, 0);
});
t('report builds end to end on synthetic data without throwing', () => {
  const bars = [bar(0, 100, 101.9, 100, 101.8), bar(1, 101.8, 101.9, 99.9, 100.2), bar(2, 100.2, 104.5, 100.1, 104.2), bar(3, 104.2, 108.5, 104, 108.3)];
  const rep = lim.buildLimitReport([sig()], { 'X-USDT': bars }, deps, { days: 5 });
  assert.ok(rep.text.includes('MARKET (today)') && rep.text.includes('HYBRID') && rep.text.includes('missed winners'));
});
console.log(`✅ ${n} tests passed`);
