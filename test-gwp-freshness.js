// Offline tests for execution/check-gwp-freshness.js — node test-gwp-freshness.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const m = require('./execution/check-gwp-freshness');
const NOW = Date.parse('2026-12-17T12:00:00Z');
const ago = (min) => NOW - min * 60000;
let n = 0;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gwpf-'));
  const AF = path.join(tmp, 'state.json');
  const sent = [];
  const send = async (x) => { sent.push(x); return true; };
  const mk = (lastMs, extra = {}) => ({ nowMs: NOW, fetchLast: async () => lastMs, send, alertFile: AF, ...extra });
  const t = async (name, fn) => { await fn(); n++; };

  await t('messages are Markdown-safe and name the fix', () => {
    for (const a of ['alert', 'remind', 'recovered']) {
      const txt = m.message(a, 90);
      assert.ok(!/_/.test(txt.replace(/\*/g, '')), 'no stray underscores');
      assert.ok((txt.match(/\*/g) || []).length % 2 === 0, 'balanced bold markers');
    }
    assert.ok(m.message('alert', 90).includes('GWP Crypto Scan Trigger'));
    assert.ok(m.message('remind', 300).includes('5.0 h'));
    assert.ok(m.message('recovered', 4).includes('back'));
  });

  await t('fresh GWP scan: no alert, state file untouched', async () => {
    const d = await m.run(mk(ago(10)));
    assert.strictEqual(d.action, 'none'); assert.strictEqual(sent.length, 0); assert.ok(!fs.existsSync(AF));
  });
  await t('exactly 35 min: still ok', async () => {
    assert.strictEqual((await m.run(mk(ago(35)))).current, 'ok');
  });
  await t('stale 120 min: one alert, state saved', async () => {
    const d = await m.run(mk(ago(120)));
    assert.strictEqual(d.action, 'alert'); assert.strictEqual(sent.length, 1);
    assert.strictEqual(JSON.parse(fs.readFileSync(AF)).lastState, 'stale');
  });
  await t('still stale next run: no spam', async () => {
    const d = await m.run(mk(ago(125), { nowMs: NOW + 5 * 60000 }));
    assert.strictEqual(d.action, 'none'); assert.strictEqual(sent.length, 1);
  });
  await t('still stale 3h later: one reminder', async () => {
    const d = await m.run(mk(ago(400), { nowMs: NOW + 181 * 60000 }));
    assert.strictEqual(d.action, 'remind'); assert.strictEqual(sent.length, 2);
  });
  await t('network failure (null): no alert, state unchanged', async () => {
    const before = fs.readFileSync(AF, 'utf8');
    const d = await m.run(mk(null));
    assert.strictEqual(d.current, 'unknown'); assert.strictEqual(sent.length, 2);
    assert.strictEqual(fs.readFileSync(AF, 'utf8'), before);
  });
  await t('recovery: one "back" message and state reset', async () => {
    const d = await m.run(mk(ago(3)));
    assert.strictEqual(d.action, 'recovered'); assert.strictEqual(sent.length, 3);
    const s = JSON.parse(fs.readFileSync(AF));
    assert.strictEqual(s.lastState, 'ok'); assert.strictEqual(s.lastAlertAt, null);
  });
  await t('failed Telegram send on first alert: retried next run', async () => {
    try { fs.unlinkSync(AF); } catch {}
    let calls = 0;
    const flaky = async () => { calls++; return calls > 1; };
    const d1 = await m.run(mk(ago(90), { send: flaky }));
    assert.strictEqual(d1.action, 'alert');
    assert.strictEqual(JSON.parse(fs.readFileSync(AF)).lastState, 'ok'); // not recorded as alerted
    const d2 = await m.run(mk(ago(95), { send: flaky, nowMs: NOW + 5 * 60000 }));
    assert.strictEqual(d2.action, 'alert'); assert.strictEqual(calls, 2);
    assert.strictEqual(JSON.parse(fs.readFileSync(AF)).lastState, 'stale');
  });
  await t('write:false leaves no file', async () => {
    try { fs.unlinkSync(AF); } catch {}
    await m.run(mk(ago(200), { write: false }));
    assert.ok(!fs.existsSync(AF));
  });
  await t('fetchGwpLastScanMs: unreachable URL returns null, never throws', async () => {
    assert.strictEqual(await m.fetchGwpLastScanMs('http://127.0.0.1:9/nope.json'), null);
  });

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`✅ ${n} tests passed`);
})().catch((e) => { console.error('❌ FAIL:', e.message); process.exit(1); });
