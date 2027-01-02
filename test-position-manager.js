// Offline tests for execution/position-manager.js — node test-position-manager.js
const assert = require('assert');
const pm = require('./execution/position-manager');
let n = 0; const t = async (name, fn) => { await fn(); n++; };

(async () => {
  await t('BE long: moves above entry', () => {
    const r = pm.planBreakeven({ side: 'Buy', avgPrice: 59.73, currentSl: '57.98', markPrice: 60.5, tickSize: 0.01 });
    assert.deepStrictEqual(r, { move: true, newSl: 59.79 });
  });
  await t('BE long: price already under BE -> no move', () => assert.strictEqual(pm.planBreakeven({ side: 'Buy', avgPrice: 59.73, currentSl: '57.98', markPrice: 59.5, tickSize: 0.01 }).move, false));
  await t('BE short: moves below entry', () => assert.deepStrictEqual(pm.planBreakeven({ side: 'Sell', avgPrice: 100, currentSl: '102', markPrice: 98, tickSize: 0.1 }), { move: true, newSl: 99.9 }));
  await t('BE never loosens', () => assert.strictEqual(pm.planBreakeven({ side: 'Buy', avgPrice: 59.73, currentSl: '60.2', markPrice: 61, tickSize: 0.01 }).reason, 'already_tighter'));
  await t('runner: PartiallyFilledCanceled closes remainder', () => {
    const r = pm.planRunner({ tp2: { orderStatus: 'PartiallyFilledCanceled', cumExecQty: '0.2' }, qty2: 0.3, posSize: 0.1, nowMs: 0 });
    assert.strictEqual(r.action, 'close'); assert.ok(Math.abs(r.remaining - 0.1) < 1e-9);
  });
  await t('runner: fresh partial fill waits', () => assert.strictEqual(pm.planRunner({ tp2: { orderStatus: 'PartiallyFilled', cumExecQty: '0.2', updatedTime: String(Date.now() - 60000) }, qty2: 0.3, posSize: 0.1, nowMs: Date.now() }).action, 'none'));
  await t('runner: stuck partial closes + cancels', () => {
    const r = pm.planRunner({ tp2: { orderStatus: 'PartiallyFilled', cumExecQty: '0.2', updatedTime: '0' }, qty2: 0.3, posSize: 0.1, nowMs: 400 * 60000 });
    assert.strictEqual(r.action, 'close'); assert.strictEqual(r.cancel, true);
  });
  await t('runner: manual extra size never over-closed', () => assert.ok(Math.abs(pm.planRunner({ tp2: { orderStatus: 'PartiallyFilledCanceled', cumExecQty: '0.2' }, qty2: 0.3, posSize: 5, nowMs: 0 }).remaining - 0.1) < 1e-9));
  await t('runner: resting TP2 / filled with nothing left -> nothing', () => { assert.strictEqual(pm.planRunner({ tp2: { orderStatus: 'New', cumExecQty: '0' }, qty2: 0.3, posSize: 0.3, nowMs: 0 }).action, 'none'); assert.strictEqual(pm.planRunner({ tp2: { orderStatus: 'Filled', cumExecQty: '0.3' }, qty2: 0.3, posSize: 0, nowMs: 0 }).action, 'none'); });
  await t('runner: NEAR case — TP2 Filled, 0.1 sliver left -> close 0.1', () => { const r = pm.planRunner({ tp2: { orderStatus: 'Filled', cumExecQty: '3.1' }, qty2: 3.1, posSize: 0.1, nowMs: 0 }); assert.strictEqual(r.action, 'close'); assert.ok(Math.abs(r.remaining - 0.1) < 1e-9); });
  await t('runner: TP2 Filled but a big position remains (manual) -> untouched', () => assert.strictEqual(pm.planRunner({ tp2: { orderStatus: 'Filled', cumExecQty: '3.1' }, qty2: 3.1, posSize: 5, nowMs: 0 }).action, 'none'));
  await t('roundQtyDown: float-error cases', () => {
    const { roundQtyDown: r } = require('./execution/instrument-info');
    assert.strictEqual(r(0.3, 0.1), 0.3); assert.strictEqual(r(6.3 - 3.1, 0.1), 3.2); assert.strictEqual(r(0.5 - 0.2, 0.1), 0.3);
    assert.strictEqual(r(0.25, 0.1), 0.2); assert.strictEqual(r(6.3 * 0.5, 0.1), 3.1); assert.strictEqual(r(0.0099, 0.01), 0); assert.strictEqual(r(0.019, 0.01), 0.01);
  });
  await t('legs always add up to the entry qty (1000 random sizes)', () => {
    const { roundQtyDown: r } = require('./execution/instrument-info');
    for (let i = 0; i < 1000; i++) { const step = [0.1, 0.01, 0.001, 1][i % 4]; const qty = r(Math.random() * 50 + step * 3, step); const q1 = r(qty * 0.5, step); const q2 = r(qty - q1, step); assert.ok(Math.abs(q1 + q2 - qty) < 1e-9, `${qty} ${q1} ${q2}`); }
  });
  await t('manage(): SOL scenario end-to-end', async () => {
    const calls = []; const upd = []; const alerts = [];
    const api = {
      get: async () => ({ retCode: 0, result: { list: [{ size: '0.3', avgPrice: '59.73', stopLoss: '57.9881', markPrice: '60.5', side: 'Buy' }] } }),
      getOrder: async (sym, id) => ({ retCode: 0, result: { list: [id === 'T1' ? { orderStatus: 'Filled' } : { orderStatus: 'New', cumExecQty: '0' }] } }),
      getOrderHistory: async () => ({ retCode: 0, result: { list: [] } }),
      setTradingStop: async (a) => { calls.push(a); return { retCode: 0 }; },
    };
    const led = { getOpen: () => [{ symbol: 'SOLUSDT', side: 'Buy', orderId: 'E', split: true, qty1: 0.2, qty2: 0.3, tp1OrderId: 'T1', tp2OrderId: 'T2' }], updateEntry: (id, p) => upd.push([id, p]) };
    require.cache[require.resolve('./execution/instrument-info')].exports.getInstrumentInfo = async () => ({ tickSize: 0.01, qtyStep: 0.1, minOrderQty: 0.1 });
    delete require.cache[require.resolve('./execution/position-manager')];
    const pm2 = require('./execution/position-manager');
    const r = await pm2.manage({ api, led, alert: async (m) => alerts.push(m), nowMs: 1 });
    assert.deepStrictEqual(calls, [{ symbol: 'SOLUSDT', stopLoss: 59.79 }]);
    assert.strictEqual(upd[0][1].beMoved, true); assert.strictEqual(r[0].action, 'be_moved'); assert.strictEqual(alerts.length, 1);
    const r2 = await pm2.manage({ api, led: { ...led, getOpen: () => [{ ...led.getOpen()[0], beMoved: true }] }, alert: async () => {}, nowMs: 1 });
    assert.strictEqual(r2.length, 0); assert.strictEqual(calls.length, 1, 'no repeat move');
  });
  await t('clock offset: phone 20.3s behind -> +20.3s correction', () => {
    const { _computeClockOffset: c } = require('./execution/bybit-client');
    assert.strictEqual(c(1798890889507, 1798890869000, 1798890869100), 20457);
    assert.strictEqual(c(1000, 1000, 1000), 0);
  });
  await t('local-env: parses only allowed keys, strips quotes', () => {
    const { parse } = require('./execution/local-env');
    assert.deepStrictEqual(parse('TELEGRAM_BOT_TOKEN="abc:def"\nTELEGRAM_CHAT_ID=123\nBYBIT_API_SECRET=nope\n# c'), { TELEGRAM_BOT_TOKEN: 'abc:def', TELEGRAM_CHAT_ID: '123' });
  });
  console.log(`position-manager: ${n} tests passed`);
})().catch(e => { console.error(e); process.exit(1); });
