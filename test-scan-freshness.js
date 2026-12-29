// Offline tests for execution/check-scan-freshness.js — node test-scan-freshness.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const m = require('./execution/check-scan-freshness');
let n = 0; const t = (name, fn) => { fn(); n++; };
const NOW = Date.parse('2026-12-04T12:00:00Z');
const ago = (min) => NOW - min * 60000;
const D = (o) => m.decide({ nowMs: NOW, ...o });

t('fresh -> none', () => assert.deepStrictEqual(D({ lastMs: ago(10), prev: { lastState: 'ok' } }), { current: 'ok', action: 'none', ageMin: 10 }));
t('exactly 35 -> still ok', () => assert.strictEqual(D({ lastMs: ago(35), prev: { lastState: 'ok' } }).current, 'ok'));
t('36 min -> alert', () => assert.strictEqual(D({ lastMs: ago(36), prev: { lastState: 'ok' } }).action, 'alert'));
t('stale again soon -> none', () => assert.strictEqual(D({ lastMs: ago(90), prev: { lastState: 'stale', lastAlertAt: new Date(ago(30)).toISOString() } }).action, 'none'));
t('stale 3h after alert -> remind', () => assert.strictEqual(D({ lastMs: ago(300), prev: { lastState: 'stale', lastAlertAt: new Date(ago(181)).toISOString() } }).action, 'remind'));
t('stale, no lastAlertAt -> remind', () => assert.strictEqual(D({ lastMs: ago(300), prev: { lastState: 'stale' } }).action, 'remind'));
t('recovery', () => assert.strictEqual(D({ lastMs: ago(5), prev: { lastState: 'stale' } }).action, 'recovered'));
t('unknown time -> no action', () => assert.deepStrictEqual(D({ lastMs: null, prev: { lastState: 'ok' } }), { current: 'unknown', action: 'none', ageMin: null }));
t('no prev -> treated as ok', () => assert.strictEqual(D({ lastMs: ago(60), prev: undefined }).action, 'alert'));
t('future timestamp -> age 0, ok', () => assert.strictEqual(D({ lastMs: NOW + 600000, prev: { lastState: 'ok' } }).ageMin, 0));
t('lastScanMs newest wins', () => assert.strictEqual(m.lastScanMs({ _lastRunAt: '2026-12-04T10:00:00Z' }, { lastPing: '2026-12-04T11:00:00Z' }), Date.parse('2026-12-04T11:00:00Z')));
t('lastScanMs bad values', () => { assert.strictEqual(m.lastScanMs({ _lastRunAt: 'junk' }, null), null); assert.strictEqual(m.lastScanMs(null, null), null); });
t('messages', () => {
  assert.ok(m.message('alert', 50).includes('gone quiet'));
  assert.ok(m.message('remind', 300).includes('300') === false && m.message('remind', 300).includes('5.0 h'));
  assert.ok(m.message('recovered', 4).includes('back'));
  assert.ok(!/_/.test(m.message('alert', 50).replace(/\*/g, '')), 'no stray underscores (Markdown-safe)');
});

// end-to-end run() with a temp alert file + fake send
(async () => {
  const AF = path.join(__dirname, 'execution', 'scan-freshness-alert-state.json');
  const SF = path.join(__dirname, 'state.json'), PF = path.join(__dirname, '.ping.json');
  const bk = [AF, SF, PF].map((f) => [f, fs.existsSync(f) ? fs.readFileSync(f) : null]);
  const sent = [];
  const send = async (x) => { sent.push(x); return true; };
  try {
    try { fs.unlinkSync(AF); } catch {}
    fs.writeFileSync(SF, JSON.stringify({ _lastRunAt: new Date(ago(120)).toISOString() }));
    fs.writeFileSync(PF, JSON.stringify({ lastPing: new Date(ago(120)).toISOString() }));
    await m.run({ nowMs: NOW, send }); assert.strictEqual(sent.length, 1); n++;                 // alert
    await m.run({ nowMs: NOW + 5 * 60000, send }); assert.strictEqual(sent.length, 1); n++;      // no spam
    await m.run({ nowMs: NOW + 181 * 60000, send }); assert.strictEqual(sent.length, 2); n++;    // reminder
    fs.writeFileSync(PF, JSON.stringify({ lastPing: new Date(NOW + 190 * 60000).toISOString() }));
    await m.run({ nowMs: NOW + 191 * 60000, send }); assert.strictEqual(sent.length, 3); n++;    // recovered
    assert.ok(sent[2].includes('back'));
    await m.run({ nowMs: NOW + 196 * 60000, send }); assert.strictEqual(sent.length, 3); n++;    // quiet again
    assert.strictEqual(JSON.parse(fs.readFileSync(AF)).lastState, 'ok'); n++;
    // v10.64.1: a run that waited long for a runner must not alert (stale view)
    try { fs.unlinkSync(AF); } catch {}
    fs.writeFileSync(PF, JSON.stringify({ lastPing: new Date(ago(120)).toISOString() }));
    fs.writeFileSync(SF, JSON.stringify({ _lastRunAt: new Date(ago(120)).toISOString() }));
    const bw = sent.length;
    const dw = await m.run({ nowMs: NOW, send, runStartedAt: new Date(ago(45)).toISOString() });
    assert.strictEqual(sent.length, bw); assert.strictEqual(dw.deferred, true); assert.ok(!fs.existsSync(AF)); n++;
    await m.run({ nowMs: NOW, send, runStartedAt: new Date(ago(3)).toISOString() });   // prompt run still alerts
    assert.strictEqual(sent.length, bw + 1); n++;
    try { fs.unlinkSync(AF); } catch {}
    await m.run({ nowMs: NOW, send, runStartedAt: 'garbage' });                           // unknown wait -> unchanged
    assert.strictEqual(sent.length, bw + 2); n++;
    assert.strictEqual(m.waitedMinutes(NOW, undefined), null); n++;
    // failed send must retry next run (state not advanced)
    try { fs.unlinkSync(AF); } catch {}
    fs.writeFileSync(PF, JSON.stringify({ lastPing: new Date(ago(120)).toISOString() }));
    fs.writeFileSync(SF, JSON.stringify({ _lastRunAt: new Date(ago(120)).toISOString() }));
    const bad = async () => false;
    await m.run({ nowMs: NOW, send: bad });
    assert.notStrictEqual(JSON.parse(fs.readFileSync(AF)).lastState, 'stale'); n++;
    const before = sent.length; await m.run({ nowMs: NOW + 60000, send }); assert.strictEqual(sent.length, before + 1); n++;
    // unreadable files: never alert, never write
    try { fs.unlinkSync(AF); } catch {}
    fs.writeFileSync(SF, 'not json'); try { fs.unlinkSync(PF); } catch {}
    const b2 = sent.length; await m.run({ nowMs: NOW, send }); assert.strictEqual(sent.length, b2); assert.ok(!fs.existsSync(AF)); n++;
  } finally {
    for (const [f, b] of bk) { if (b) fs.writeFileSync(f, b); else { try { fs.unlinkSync(f); } catch {} } }
  }
  console.log(`✅ ${n} tests passed`);
})().catch((e) => { console.error('❌ FAIL', e); process.exit(1); });
