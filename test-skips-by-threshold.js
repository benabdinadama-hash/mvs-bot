const assert = require('assert');
const { analyse, minQtyBySymbol } = require('./execution/shadow/skips-by-threshold');
const state = { done: {
  a: { reason: 'NET_RR_TOO_LOW_AFTER_FEES', status: 'RESOLVED', symbol: 'X', netR: 0.2, result: 'TP1+BE' },
  b: { reason: 'NET_RR_TOO_LOW_AFTER_FEES', status: 'RESOLVED', symbol: 'X', netR: -1.1, result: 'SL' },
  c: { reason: 'NET_RR_TOO_LOW_AFTER_FEES', status: 'RESOLVED', symbol: 'Y', netR: 0.5, result: 'TP1+TP2' },
  d: { reason: 'NET_RR_TOO_LOW_AFTER_FEES', status: 'PENDING', symbol: 'Y' },
  e: { reason: 'SYMBOL_ALREADY_OPEN', status: 'RESOLVED', symbol: 'Z', netR: 1 },
  f: { reason: 'BELOW_MIN_ORDER_QTY', status: 'RESOLVED', symbol: 'ETH-USDT', netR: 0.3 },
  g: { reason: 'NET_RR_TOO_LOW_AFTER_FEES', status: 'RESOLVED', symbol: 'Q', netR: 0.1, result: 'TP1+BE' }, // no netRR recorded
} };
const ex = { a: { result: { netRR: { netRR: 0.55 } } }, b: { result: { netRR: { netRR: 0.35 } } }, c: { result: { netRR: { netRR: 0.45 } } } };
const r = analyse(state, ex);
assert.strictEqual(r.total, 4); assert.strictEqual(r.withNetRR, 3);
const at = (t) => r.table.find((x) => x.minNetRR === t);
assert.strictEqual(at(0.5).trades, 1); assert.ok(Math.abs(at(0.5).netR - 0.2) < 1e-9);
assert.strictEqual(at(0.4).trades, 2); assert.ok(Math.abs(at(0.4).netR - 0.7) < 1e-9);
assert.strictEqual(at(0.3).trades, 3); assert.strictEqual(at(0.3).stopLosses, 1); assert.ok(Math.abs(at(0.3).netR - (-0.4)) < 1e-9);
assert.deepStrictEqual(minQtyBySymbol(state), { 'ETH-USDT': { n: 1, netR: 0.3 } });
assert.deepStrictEqual(analyse(null, {}).table.map((x) => x.trades), [0, 0, 0, 0, 0, 0, 0]);
console.log('✅ 5 tests passed');
