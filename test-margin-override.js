// Offline test for the per-symbol margin override (v10.51.0) — node test-margin-override.js
const assert = require('assert');
const m = require('./execution/execute-signal');
assert.strictEqual(m.MARGIN_PER_TRADE_USDT, 1.5);
assert.strictEqual(m.marginFor('BTCUSDT'), 3.5);
for (const s of ['ETHUSDT', 'SOLUSDT', 'LTCUSDT', 'AVAXUSDT', 'DOTUSDT', 'ARBUSDT', 'SUIUSDT']) assert.strictEqual(m.marginFor(s), 1.5, s);
assert.strictEqual(m.marginFor(undefined), 1.5);
assert.deepStrictEqual(Object.keys(m.MARGIN_OVERRIDE_USDT), ['BTCUSDT']);
// BTC clears Bybit's 0.001 BTC minimum at 20x for BTC prices up to ~70k at full confidence, ~49k at 0.7 confidence
const minQtyOk = (margin, price) => Math.floor((margin * 20 / price) * 1000) / 1000 >= 0.001;
assert.ok(minQtyOk(m.marginFor('BTCUSDT'), 47074));
assert.ok(minQtyOk(m.marginFor('BTCUSDT') * 0.7, 47074));
assert.ok(minQtyOk(m.marginFor('BTCUSDT'), 65000));
assert.ok(!minQtyOk(1.5, 47074)); // the old behaviour: skipped
console.log('✅ 6 tests passed');
