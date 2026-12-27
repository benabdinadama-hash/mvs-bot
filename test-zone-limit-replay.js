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

const lrm = require('./live-replay');
t('orders too far from price are skipped when maxDistAtr is set', () => {
  const bars = [bar(0, 110, 110.5, 109.5, 110), bar(1, 110, 110.2, 99.9, 100.2)];
  const c = cand(0, { atr: 1, px: 110 });
  const far = zl.evaluate(zl.buildOrders([c]), [], { 'X-USDT': bars }, deps, { maxBars: 32, maxDistAtr: 2 });
  assert.strictEqual(far.counts.skippedFar, 1); assert.strictEqual(far.counts.orders, 0);
  // same zone, but price comes within 2 ATR later in the episode: the order is placed THEN (not at the far first sighting)
  const bars2 = [bar(0, 110, 110.5, 109.5, 110), bar(1, 110, 110.2, 101.5, 101.8), bar(2, 101.8, 102, 99.9, 100.2), bar(3, 100.2, 105, 100.1, 104.8), bar(4, 104.8, 109, 104, 108.5)];
  const near = zl.evaluate(zl.buildOrders([c, cand(1, { atr: 1, px: 101.8 })]), [], { 'X-USDT': bars2 }, deps, { maxBars: 32, maxDistAtr: 2 });
  assert.strictEqual(near.counts.orders, 1); assert.strictEqual(near.counts.filled, 1); assert.strictEqual(near.slots[0].fireTime, T0 + 1 * 900);
  const any = zl.evaluate(zl.buildOrders([c]), [], { 'X-USDT': bars }, deps, { maxBars: 32 });
  assert.strictEqual(any.counts.orders, 1);
});
t('an unfilled resting order is a noFill slot row and a filled one is a trade row', () => {
  const bars = [bar(0, 102, 102.5, 101.5, 102), bar(1, 102, 104.5, 101.8, 104.2)];
  const r = zl.evaluate(zl.buildOrders([cand(0)]), [], { 'X-USDT': bars }, deps, { maxBars: 32 });
  assert.strictEqual(r.rows.length, 0); assert.strictEqual(r.slots.length, 1); assert.strictEqual(r.slots[0].noFill, true);
});
t('resting orders hold slots: with 3 slots, a 4th symbol is refused until one is released; noFill earns and costs $0', () => {
  const mk = (sym, i, exit, nf) => ({ symbol: sym, direction: 'BUY', entryTime: T0 + i, fireTime: T0 + i, zoneEntry: 100, live: 100, sl: 98, tp1: 104, riskMult: 1,
    pastSl: false, stale: false, netRR: 1, leverage: 20, riskDistPct: 0.02, liveResult: nf ? 'NOFILL' : 'TP1+TP2', liveRR: nf ? 0 : 1.5, liveExitTime: T0 + exit,
    liveTp1Hit: true, liveRr1: 1, noFill: !!nf });
  const rows = [mk('A', 1, 5000, true), mk('B', 2, 5000, true), mk('C', 3, 5000, true), mk('D', 4, 6000, false)];
  const s = lrm.simulate(rows, { mode: 'live', minNetRR: 0, marginUsd: 1.5, capital: 5 });
  assert.strictEqual(s.trades, 0); assert.strictEqual(s.skipped.maxOpen, 1);
  const rows2 = [mk('A', 1, 5000, true), mk('D', 6000, 7000, false)];
  const s2 = lrm.simulate(rows2, { mode: 'live', minNetRR: 0, marginUsd: 1.5, capital: 5 });
  assert.strictEqual(s2.trades, 1); assert.strictEqual(s2.netUsd > 0, true);
});

t('touch audit buckets signals by how long before the trigger the level was available', () => {
  const sg = (x) => ({ symbol: 'X-USDT', direction: 'BUY', entryPrice: 100, origSlPrice: 98, tp1Price: 104, tp2Price: 108, rr: 1.5, result: 'TP1+TP2', ...x });
  const mkBars = (touchAt, n = 60) => { const b = []; for (let i = 0; i < n; i++) b.push(bar(i, 103, 103.4, i === touchAt ? 99.9 : 102.6, 103)); return b; };
  // trigger at bar 20; touch in the trigger bar / 5 bars before / 15 before / never / only after (bar 24)
  const cases = [[20, 'in-trigger'], [15, '1-8'], [5, '9-32'], [-1, 'never'], [24, 'after']];
  const groups = zl.touchAudit(cases.map(([touchAt], i) => sg({ symbol: 'S' + i, entryTime: T0 + 20 * 900 })), Object.fromEntries(cases.map(([touchAt], i) => ['S' + i, mkBars(touchAt)])), deps);
  const sizes = groups.map((g) => g.rows.length);
  assert.deepStrictEqual(sizes, [1, 1, 1, 0, 1, 1]); // [trigger bar, 1-8, 9-32, 33-96, after, never]
  assert.ok(zl.auditReport(groups).join('\n').includes('TOUCH AUDIT'));
});

t('keepPastTp1: price passes TP1 first, comes back to the zone later => still fills (cancel@TP1 would have dropped it)', () => {
  const bars = [bar(0, 102, 102.5, 101.5, 102), bar(1, 102, 104.5, 101.8, 104.2), bar(2, 104.2, 104.4, 99.9, 100.4), bar(3, 100.4, 104.5, 100.3, 104.2), bar(4, 104.2, 108.5, 104, 108.3)];
  const o = zl.buildOrders([cand(0), cand(1), cand(2)]);
  const cancel = zl.evaluate(o, [], { 'X-USDT': bars }, deps, { maxBars: 32 });
  const keep = zl.evaluate(o, [], { 'X-USDT': bars }, deps, { maxBars: 32, keepPastTp1: true });
  assert.strictEqual(cancel.counts.ranAway, 1); assert.strictEqual(cancel.counts.filled, 0);
  assert.strictEqual(keep.counts.ranAway, 0); assert.strictEqual(keep.counts.filled, 1);
});

t('coverage check separates touches that had a resting order from hindsight-only touches', () => {
  const sg = (sym) => ({ symbol: sym, direction: 'BUY', entryTime: T0 + 20 * 900, entryPrice: 100, origSlPrice: 98, tp1Price: 104, tp2Price: 108, rr: 1.5, result: 'TP1+TP2' });
  const mk = () => { const b = []; for (let i = 0; i < 60; i++) b.push(bar(i, 103, 103.4, i === 15 ? 99.9 : 102.6, 103)); return b; };
  const bars = { A: mk(), B: mk() };
  const orders = zl.buildOrders([cand(10, { symbol: 'A' }), cand(14, { symbol: 'A' })]); // order for A exists before the touch at bar 15; none for B
  const groups = zl.touchAudit([sg('A'), sg('B')], bars, deps, orders);
  const rows = groups.slice(0, 4).flatMap((g) => g.rows);
  assert.strictEqual(rows.find((r) => r.t.symbol === 'A').covered, true);
  assert.strictEqual(rows.find((r) => r.t.symbol === 'B').covered, false);
  assert.strictEqual(rows.find((r) => r.t.symbol === 'B').why, 'none');
  // flicker: zone seen bars 10-12, gone, seen again from bar 18; touch at bar 20 -> 'lapsed' with the default gap, covered with a 12-bar keep-alive
  const fl = [cand(10, { symbol: 'A' }), cand(11, { symbol: 'A' }), cand(12, { symbol: 'A' }), cand(24, { symbol: 'A' }), cand(25, { symbol: 'A' })];
  const o4 = zl.buildOrders(fl); const o12 = zl.buildOrders(fl, 0.003, 12);
  assert.strictEqual(o4.length, 2); assert.strictEqual(o12.length, 1);
  const b20 = { A: (() => { const b = []; for (let i = 0; i < 60; i++) b.push(bar(i, 103, 103.4, i === 20 ? 99.9 : 102.6, 103)); return b; })() };
  const sa = zl.touchAudit([sg('A')], b20, deps, o4).slice(0, 4).flatMap((g) => g.rows)[0];
  assert.strictEqual(sa.covered, false); assert.strictEqual(sa.why, 'lapsed');
  assert.strictEqual(zl.touchAudit([sg('A')], b20, deps, o12).slice(0, 4).flatMap((g) => g.rows)[0].covered, true);
  assert.ok(zl.auditReport(groups).join('\n').includes('COVERAGE CHECK'));
});
t('report builds on synthetic data and contains the key sections', () => {
  const bars = []; for (let i = 0; i < 60; i++) bars.push(bar(i, 101, 101.5, i === 3 ? 99.8 : 100.6, 101));
  const rep = zl.buildZoneReport([cand(0), cand(1)], [], { 'X-USDT': bars }, deps, { days: 3 });
  assert.ok(rep.text.includes('KEY CHECK') && rep.text.includes('TOUCH AUDIT') && rep.text.includes('COVERAGE vs PATIENCE') && rep.text.includes('never confirmed') && rep.text.includes('DOLLARS'));
});
console.log(`✅ ${n} tests passed`);
