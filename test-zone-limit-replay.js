// Offline tests for zone-limit-replay.js — node test-zone-limit-replay.js
const assert = require('assert');
const realCore = require('./core');
const { computeSafeLeverage } = require('./execution/leverage');
const { computeNetRR } = require('./execution/fee-estimate');
const zl = require('./zone-limit-replay');
const config = { PARTIAL_EXIT_PCT: 0.5, EARLY_TIMEOUT_BARS: 70, STRUCT_BAR_SECONDS: 3600, MAX_HOLD_1H_BARS: 200 };
const core = { evaluateOpenTrade: realCore.evaluateOpenTrade, computeRiskMultiplier: () => 1, computePOCQualityMultiplier: () => 1, computeVoteStrengthMultiplier: () => 1 };
const deps = { config, core, computeSafeLeverage, computeNetRR };
const T0 = 1_800_000_000 - (1_800_000_000 % 900);
const bar = (i, o, h, l, c) => ({ time: T0 + i * 900, open: o, high: h, low: l, close: c });
const cand = (i, x) => ({ symbol: 'X-USDT', direction: 'BUY', time: T0 + i * 900, level: 100, sl: 98, tp1: 104, tp2: 108, ...x });
let n = 0; const t = (name, fn) => { fn(); n++; };

t('consecutive candidates at the same level are ONE order; a different level or a long gap is a new order', () => {
  const o = zl.buildOrders([cand(0), cand(1), cand(2), cand(3, { level: 100.1 }), cand(40), cand(41, { level: 90 })]);
  assert.strictEqual(o.length, 3);
  assert.strictEqual(o[0].lastSeen, T0 + 3 * 900);
});
t('different direction or symbol never merge', () => {
  assert.strictEqual(zl.buildOrders([cand(0), cand(0, { direction: 'SELL' }), cand(0, { symbol: 'Y-USDT' })]).length, 3);
});
t('order fills on touch, wins, and is marked confirmed when a signal at that zone follows', () => {
  const bars = [bar(0, 101, 101.5, 100.5, 101), bar(1, 101, 101.2, 99.9, 100.5), bar(2, 100.5, 104.5, 100.4, 104.2), bar(3, 104.2, 108.5, 104, 108.3)];
  const orders = zl.buildOrders([cand(0), cand(1)]);
  const sig = { symbol: 'X-USDT', direction: 'BUY', entryTime: T0 + 2 * 900, entryPrice: 100 };
  const { rows, counts } = zl.evaluate(orders, [sig], { 'X-USDT': bars }, deps, { maxBars: 32 });
  assert.strictEqual(counts.filled, 1); assert.strictEqual(counts.confirmed, 1); assert.ok(rows[0].liveRR > 1);
});
t('same fill but NO signal afterwards => never confirmed', () => {
  const bars = [bar(0, 101, 101.5, 100.5, 101), bar(1, 101, 101.2, 99.9, 100.5), bar(2, 100.5, 100.6, 97.5, 98), bar(3, 98, 98.5, 97, 97.5)];
  const { rows, counts } = zl.evaluate(zl.buildOrders([cand(0), cand(1)]), [], { 'X-USDT': bars }, deps, { maxBars: 32 });
  assert.strictEqual(counts.unconfirmed, 1); assert.strictEqual(rows[0].liveResult, 'SL');
});
t('price runs to TP1 without touching the zone => ran away, no trade', () => {
  const bars = [bar(0, 102, 102.5, 101.5, 102), bar(1, 102, 104.5, 101.8, 104.2)];
  const { counts, rows } = zl.evaluate(zl.buildOrders([cand(0)]), [], { 'X-USDT': bars }, deps, { maxBars: 32 });
  assert.strictEqual(counts.ranAway, 1); assert.strictEqual(rows.length, 0);
});
t('price already through the level when the zone qualifies => fills at the level', () => {
  const bars = [bar(0, 100.5, 100.6, 99.4, 99.6), bar(1, 99.6, 104.6, 99.5, 104.3), bar(2, 104.3, 108.5, 104, 108.2)];
  const { rows } = zl.evaluate(zl.buildOrders([cand(0)]), [], { 'X-USDT': bars }, deps, { maxBars: 32 });
  assert.strictEqual(rows[0].live, 100);
});
t('already beyond the stop at placement => no order', () => {
  const bars = [bar(0, 99, 99, 96.5, 97), bar(1, 97, 98, 96, 97)];
  const { counts } = zl.evaluate(zl.buildOrders([cand(0)]), [], { 'X-USDT': bars }, deps, { maxBars: 32 });
  assert.strictEqual(counts.skippedPastSl, 1); assert.strictEqual(counts.filled, 0);
});
t('window is cut when the zone stops qualifying (cancel gap) => expired', () => {
  const bars = [bar(0, 102, 102.4, 101.6, 102)]; for (let i = 1; i < 12; i++) bars.push(bar(i, 102, 102.4, 101.6, 102));
  bars.push(bar(12, 102, 102.2, 99.9, 100.2));
  const { counts } = zl.evaluate(zl.buildOrders([cand(0)]), [], { 'X-USDT': bars }, deps, { maxBars: 96 });
  assert.strictEqual(counts.expired, 1);
});
t('SELL mirror', () => {
  const c = cand(0, { direction: 'SELL', sl: 102, tp1: 96, tp2: 92 });
  const bars = [bar(0, 99, 99.5, 98.5, 99), bar(1, 99, 100.1, 98.8, 99.5), bar(2, 99.5, 99.6, 96.2, 96.4), bar(3, 96.4, 96.5, 95.5, 95.8), bar(4, 95.8, 100.2, 95.7, 100.1)];
  const { rows } = zl.evaluate(zl.buildOrders([c]), [], { 'X-USDT': bars }, deps, { maxBars: 32 });
  assert.strictEqual(rows[0].live, 100); assert.ok(rows[0].liveRR > 0);
});
t('report builds on synthetic data and contains the key sections', () => {
  const bars = []; for (let i = 0; i < 60; i++) bars.push(bar(i, 101, 101.5, i === 3 ? 99.8 : 100.6, 101));
  const rep = zl.buildZoneReport([cand(0), cand(1)], [], { 'X-USDT': bars }, deps, { days: 3 });
  assert.ok(rep.text.includes('THE KEY CHECK') && rep.text.includes('never confirmed') && rep.text.includes('DOLLARS'));
});
console.log(`✅ ${n} tests passed`);
