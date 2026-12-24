// Offline tests for execution/check-gwp-market-freshness.js — node test-gwp-market-freshness.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const m = require('./execution/check-gwp-market-freshness');
const U = (s) => Date.parse(s);
let n = 0;
const t = async (name, fn) => { await fn(); n++; };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gwpm-'));
  const AF = path.join(tmp, 's.json');
  const sent = [];
  const send = async (x) => { sent.push(x); return true; };
  const mk = (nowIso, lastIso, extra = {}) => ({ nowMs: U(nowIso), fetchLast: async () => (lastIso ? U(lastIso) : null), send, alertFile: AF, ...extra });
  const reset = () => { try { fs.unlinkSync(AF); } catch {} sent.length = 0; };

  await t('US DST boundaries 2026/2027', () => {
    assert.ok(!m.isUsDst(U('2026-03-08T06:59:00Z')));
    assert.ok(m.isUsDst(U('2026-03-08T07:00:00Z')));
    assert.ok(m.isUsDst(U('2026-10-31T12:00:00Z')));
    assert.ok(m.isUsDst(U('2026-11-01T05:59:00Z')));
    assert.ok(!m.isUsDst(U('2026-11-01T06:00:00Z')));
    assert.ok(!m.isUsDst(U('2026-12-18T12:00:00Z')));
    assert.ok(m.isUsDst(U('2027-03-14T07:00:00Z'))); // 2nd Sunday of March 2027 = 14th
    assert.ok(!m.isUsDst(U('2027-03-13T12:00:00Z')));
  });
  await t('forex window: weekday 07:00-17:00 UTC only', () => {
    assert.strictEqual(m.windowStartMs('forex', U('2026-12-18T06:59:00Z')), null);   // Fri 06:59
    assert.strictEqual(m.windowStartMs('forex', U('2026-12-18T07:00:00Z')), U('2026-12-18T07:00:00Z'));
    assert.strictEqual(m.windowStartMs('forex', U('2026-12-18T17:00:00Z')), U('2026-12-18T07:00:00Z'));
    assert.strictEqual(m.windowStartMs('forex', U('2026-12-18T17:01:00Z')), null);
    assert.strictEqual(m.windowStartMs('forex', U('2026-12-19T10:00:00Z')), null);   // Sat
    assert.strictEqual(m.windowStartMs('forex', U('2026-12-20T10:00:00Z')), null);   // Sun
  });
  await t('stocks window follows US daylight saving', () => {
    assert.strictEqual(m.windowStartMs('stocks', U('2026-12-18T14:29:00Z')), null);
    assert.strictEqual(m.windowStartMs('stocks', U('2026-12-18T14:30:00Z')), U('2026-12-18T14:30:00Z'));
    assert.strictEqual(m.windowStartMs('stocks', U('2026-12-18T21:00:00Z')), U('2026-12-18T14:30:00Z'));
    assert.strictEqual(m.windowStartMs('stocks', U('2026-12-18T21:01:00Z')), null);
    assert.strictEqual(m.windowStartMs('stocks', U('2026-07-15T13:30:00Z')), U('2026-07-15T13:30:00Z'));
    assert.strictEqual(m.windowStartMs('stocks', U('2026-07-15T13:29:00Z')), null);
    assert.strictEqual(m.windowStartMs('stocks', U('2026-07-15T20:01:00Z')), null);
  });
  await t('outside window: no alert, no state file, no fetch needed', async () => {
    reset();
    const d = await m.runOne('forex', mk('2026-12-19T10:00:00Z', '2026-12-18T10:00:00Z'));
    assert.strictEqual(d.current, 'closed'); assert.strictEqual(sent.length, 0); assert.ok(!fs.existsSync(AF));
  });
  await t('Monday morning: Friday-evening last scan does NOT false-alarm at open', async () => {
    reset();
    const d = await m.runOne('forex', mk('2026-12-21T07:10:00Z', '2026-12-18T16:32:00Z'));
    assert.strictEqual(d.action, 'none'); assert.strictEqual(sent.length, 0);
  });
  await t('Monday: still nothing 76 min after open => one alert', async () => {
    reset();
    const d = await m.runOne('forex', mk('2026-12-21T08:16:00Z', '2026-12-18T16:32:00Z'));
    assert.strictEqual(d.action, 'alert'); assert.strictEqual(sent.length, 1);
    assert.ok(sent[0].includes('GWP Forex Scan Trigger'));
  });
  await t('exactly 75 min: still ok', async () => {
    reset();
    assert.strictEqual((await m.runOne('forex', mk('2026-12-21T08:15:00Z', '2026-12-18T16:32:00Z'))).current, 'ok');
  });
  await t('healthy 30-min cadence in-window: nothing sent', async () => {
    reset();
    const d = await m.runOne('stocks', mk('2026-12-18T16:40:00Z', '2026-12-18T16:17:00Z'));
    assert.strictEqual(d.action, 'none'); assert.strictEqual(sent.length, 0);
  });
  await t('stale in window: alert once, no spam, recovery once', async () => {
    reset();
    let d = await m.runOne('stocks', mk('2026-12-18T18:00:00Z', '2026-12-18T16:17:00Z'));
    assert.strictEqual(d.action, 'alert'); assert.ok(sent[0].includes('GWP stocks'));
    d = await m.runOne('stocks', mk('2026-12-18T18:05:00Z', '2026-12-18T16:17:00Z'));
    assert.strictEqual(d.action, 'none'); assert.strictEqual(sent.length, 1);
    d = await m.runOne('stocks', mk('2026-12-18T18:10:00Z', '2026-12-18T18:07:00Z'));
    assert.strictEqual(d.action, 'recovered'); assert.strictEqual(sent.length, 2);
    assert.strictEqual(JSON.parse(fs.readFileSync(AF)).lastState, 'ok');
  });
  await t('stale state is kept when market closes (no false "back")', async () => {
    reset();
    await m.runOne('forex', mk('2026-12-18T12:00:00Z', '2026-12-18T09:00:00Z'));
    const before = fs.readFileSync(AF, 'utf8');
    await m.runOne('forex', mk('2026-12-18T20:00:00Z', '2026-12-18T09:00:00Z'));
    assert.strictEqual(fs.readFileSync(AF, 'utf8'), before); assert.strictEqual(sent.length, 1);
  });
  await t('unreadable state (null): no alert, state unchanged', async () => {
    reset();
    const d = await m.runOne('forex', mk('2026-12-18T12:00:00Z', null));
    assert.strictEqual(d.current, 'unknown'); assert.strictEqual(sent.length, 0); assert.ok(!fs.existsSync(AF));
  });
  await t('failed Telegram send: retried next run', async () => {
    reset();
    let calls = 0;
    const flaky = async () => { calls++; return calls > 1; };
    await m.runOne('forex', mk('2026-12-18T12:00:00Z', '2026-12-18T09:00:00Z', { send: flaky }));
    assert.strictEqual(JSON.parse(fs.readFileSync(AF)).lastState, 'ok');
    const d = await m.runOne('forex', mk('2026-12-18T12:05:00Z', '2026-12-18T09:00:00Z', { send: flaky }));
    assert.strictEqual(d.action, 'alert'); assert.strictEqual(JSON.parse(fs.readFileSync(AF)).lastState, 'stale');
  });
  await t('messages are Markdown-safe', () => {
    for (const bot of ['forex', 'stocks']) for (const a of ['alert', 'remind', 'recovered']) {
      const x = m.message(bot, a, 90);
      assert.ok(!/_/.test(x.replace(/\*/g, '')), 'no stray underscore');
      assert.ok((x.match(/\*/g) || []).length % 2 === 0, 'balanced bold');
    }
  });
  await t('real fetch of unreachable URL returns null, never throws', async () => {
    process.env.GWP_FOREX_STATE_URL = 'http://127.0.0.1:9/x.json';
    const d = await m.runOne('forex', { nowMs: U('2026-12-18T12:00:00Z'), send, alertFile: AF, write: false });
    assert.strictEqual(d.current, 'unknown');
  });
  console.log(`${n} tests passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
