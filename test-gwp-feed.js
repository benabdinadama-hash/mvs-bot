/**
 * Offline tests for gwp-feed.js (v10.44). No exchange, Telegram or GitHub
 * access needed except a throw-away local HTTP server.
 * Run:  node test-gwp-feed.js      (exit code 0 = all passed)
 */
'use strict';
const assert = require('assert');
const http = require('http');
const gf = require('./gwp-feed');
const { computeNetRR } = require('./execution/fee-estimate');
const { computeSafeLeverage } = require('./execution/leverage');

let passed = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r && typeof r.then === 'function') throw new Error('use ta() for async'); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
};
const ta = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1; }
};

const NOW = Date.parse('2026-12-02T12:00:00Z');
const minsAgo = (m) => new Date(NOW - m * 60000).toISOString();
const sig = (o = {}) => ({
  symbol: 'AVAX-USDT', signal: 'FIRED', direction: 'BUY', entryTime: 1796200000,
  entryPrice: 100, slPrice: 97, tp1Price: 103.7, tp2Price: 108,
  confluencePivot: 'VAL', fibPct: '78.6%', patterns: ['CLOSE_REJECTION', 'POC_RECLAIM'],
  voteTally: '4/6', agreeing: ['M15', 'M30', 'H1', 'H4'], riskMult: 1,
  time: minsAgo(10), ...o,
});
const ctx = (o = {}) => ({
  nowMs: NOW, symbols: new Set(['AVAX-USDT', 'ETH-USDT', 'DOT-USDT']),
  openPositions: {}, mvsLog: [], mode: 'NON_VWAP', maxAgeMin: 45, dupWindowHours: 2, riskMultCap: 0.7, ...o,
});
const sel = (signals, c) => gf.selectCandidates(signals, c || ctx());
const reasons = (r) => r.rejected.map((x) => x.reason);

console.log('structure / grade / mode');
t('valid BUY structure', () => assert.ok(gf.structureOk(sig())));
t('valid SELL structure', () => assert.ok(gf.structureOk(sig({ direction: 'SELL', entryPrice: 100, slPrice: 103, tp1Price: 96.3, tp2Price: 92 }))));
t('BUY with SL above entry rejected', () => assert.ok(!gf.structureOk(sig({ slPrice: 101 }))));
t('BUY with TP2 below TP1 rejected', () => assert.ok(!gf.structureOk(sig({ tp2Price: 102 }))));
t('NaN / string / zero prices rejected', () => {
  assert.ok(!gf.structureOk(sig({ entryPrice: NaN })));
  assert.ok(!gf.structureOk(sig({ tp1Price: '103.7' })));
  assert.ok(!gf.structureOk(sig({ slPrice: 0 })));
});
t('non-integer / missing entryTime rejected', () => {
  assert.ok(!gf.structureOk(sig({ entryTime: 1.5 })));
  assert.ok(!gf.structureOk(sig({ entryTime: undefined })));
});
t('bad direction / null input rejected', () => {
  assert.ok(!gf.structureOk(sig({ direction: 'LONG' })));
  assert.ok(!gf.structureOk(null));
});
t('grade A: 5/6 votes', () => assert.strictEqual(gf.gradeOf(sig({ voteTally: '5/6' })), 'A'));
t('grade A: H2 agrees (new and old label)', () => {
  assert.strictEqual(gf.gradeOf(sig({ agreeing: ['M30', 'H2', 'H3', 'H4'] })), 'A');
  assert.strictEqual(gf.gradeOf(sig({ agreeing: ['M30', '2H', 'H3', 'H4'] })), 'A');
});
t('grade B: 4/6 without H2', () => assert.strictEqual(gf.gradeOf(sig()), 'B'));
t('tally parsing', () => {
  assert.deepStrictEqual(gf.parseTally('4/6'), { agree: 4, total: 6 });
  assert.strictEqual(gf.parseTally('garbage'), null);
  assert.strictEqual(gf.parseTally(undefined), null);
});
t('mode NON_VWAP: VAL in, VWAP out', () => {
  assert.ok(gf.passesMode(sig({ confluencePivot: 'VAL' }), 'NON_VWAP'));
  assert.ok(!gf.passesMode(sig({ confluencePivot: 'VWAP' }), 'NON_VWAP'));
});
t('mode default (undefined) behaves as NON_VWAP', () => assert.ok(!gf.passesMode(sig({ confluencePivot: 'VWAP' }), undefined)));
t('mode QUALITY: VWAP only when grade A', () => {
  assert.ok(!gf.passesMode(sig({ confluencePivot: 'VWAP' }), 'QUALITY'));
  assert.ok(gf.passesMode(sig({ confluencePivot: 'VWAP', voteTally: '5/6' }), 'QUALITY'));
});
t('mode A_ONLY / ALL', () => {
  assert.ok(!gf.passesMode(sig(), 'A_ONLY'));
  assert.ok(gf.passesMode(sig({ voteTally: '5/6' }), 'A_ONLY'));
  assert.ok(gf.passesMode(sig({ confluencePivot: 'VWAP' }), 'ALL'));
});

console.log('selectCandidates');
t('happy path: one candidate, normalised fields', () => {
  const r = sel([sig()]);
  assert.strictEqual(r.candidates.length, 1);
  const c = r.candidates[0];
  assert.strictEqual(c.gwpKey, 'GWP_AVAX-USDT_1796200000');
  assert.strictEqual(c.grade, 'B');
  assert.ok(Math.abs(c.rr1 - 1.2333) < 0.01 && Math.abs(c.risk - 3) < 1e-9);
  assert.strictEqual(c.confluencePivot, 'VAL');
});
t('VWAP excluded in default mode', () => assert.deepStrictEqual(reasons(sel([sig({ confluencePivot: 'VWAP' })])), ['MODE_EXCLUDED']));
t('too old (46 min) rejected, 44 min accepted', () => {
  assert.deepStrictEqual(reasons(sel([sig({ time: minsAgo(46) })])), ['TOO_OLD']);
  assert.strictEqual(sel([sig({ time: minsAgo(44) })]).candidates.length, 1);
});
t('timestamp from the future (>5 min) rejected, 2 min tolerated', () => {
  assert.deepStrictEqual(reasons(sel([sig({ time: minsAgo(-10) })])), ['FROM_FUTURE']);
  assert.strictEqual(sel([sig({ time: minsAgo(-2) })]).candidates.length, 1);
});
t('unparseable time rejected without throwing', () => assert.strictEqual(sel([sig({ time: 'nope' })]).candidates.length, 0));
t('old 3/4-vote profile ignored', () => assert.deepStrictEqual(reasons(sel([sig({ voteTally: '3/4' })])), ['OLD_VOTE_PROFILE']));
t('untracked symbol ignored', () => assert.deepStrictEqual(reasons(sel([sig({ symbol: 'PEPE-USDT' })])), ['SYMBOL_NOT_TRACKED']));
t('non-FIRED entries ignored', () => assert.deepStrictEqual(reasons(sel([sig({ signal: 'REMAP' })])), ['NOT_FIRED']));
t('open position blocks', () => assert.deepStrictEqual(reasons(sel([sig()], ctx({ openPositions: { 'AVAX-USDT': {} } }))), ['POSITION_ALREADY_OPEN']));
t('already ingested (same gwpKey) blocks', () => {
  const log = [{ symbol: 'AVAX-USDT', signal: 'FIRED', gwpKey: 'GWP_AVAX-USDT_1796200000', time: minsAgo(20) }];
  assert.deepStrictEqual(reasons(sel([sig()], ctx({ mvsLog: log }))), ['ALREADY_INGESTED']);
});
t('recent MVS fire on same symbol (<2h) blocks, 3h old does not', () => {
  const recent = [{ symbol: 'AVAX-USDT', signal: 'FIRED', time: minsAgo(60) }];
  const old = [{ symbol: 'AVAX-USDT', signal: 'FIRED', time: minsAgo(180) }];
  assert.deepStrictEqual(reasons(sel([sig()], ctx({ mvsLog: recent }))), ['RECENT_SIGNAL_SAME_SYMBOL']);
  assert.strictEqual(sel([sig()], ctx({ mvsLog: old })).candidates.length, 1);
});
t('other symbol in the log does not block', () => {
  const log = [{ symbol: 'ETH-USDT', signal: 'FIRED', time: minsAgo(5) }];
  assert.strictEqual(sel([sig()], ctx({ mvsLog: log })).candidates.length, 1);
});
t('two signals same symbol: newest (first) wins, older superseded', () => {
  const r = sel([sig({ entryTime: 1796200900, time: minsAgo(5) }), sig({ entryTime: 1796200000, time: minsAgo(20) })]);
  assert.strictEqual(r.candidates.length, 1);
  assert.strictEqual(r.candidates[0].entryTime, 1796200900);
  assert.deepStrictEqual(reasons(r), ['SUPERSEDED_BY_NEWER_GWP_SIGNAL']);
});
t('risk multiplier is capped, never raised', () => {
  assert.strictEqual(sel([sig({ riskMult: 1 })]).candidates[0].riskMult, 0.7);
  assert.strictEqual(sel([sig({ riskMult: 0.65 })]).candidates[0].riskMult, 0.65);
  assert.strictEqual(sel([sig({ riskMult: 0.5 })]).candidates[0].riskMult, 0.5);
  assert.strictEqual(sel([sig({ riskMult: undefined })]).candidates[0].riskMult, 0.7);
  assert.strictEqual(sel([sig({ riskMult: 'x' })]).candidates[0].riskMult, 0.7);
  assert.strictEqual(sel([sig({ riskMult: -1 })]).candidates[0].riskMult, 0.7);
  assert.strictEqual(sel([sig({ riskMult: 5 })]).candidates[0].riskMult, 0.7);
});
t('garbage input arrays do not throw', () => {
  assert.strictEqual(sel(null).candidates.length, 0);
  assert.strictEqual(sel([null, undefined, 5, 'x', {}]).candidates.length, 0);
});
t('pure: does not mutate its inputs', () => {
  const input = [sig()];
  const snap = JSON.stringify(input);
  sel(input);
  assert.strictEqual(JSON.stringify(input), snap);
});

console.log('priceGate');
const deps = { computeNetRR, computeSafeLeverage, marginUsdt: 1.5, maxLeverage: 20, minNetRR: 0.6, minRemainingPct: 25 };
const cand = () => sel([sig()]).candidates[0];
t('fresh price near entry passes with sane numbers', () => {
  const g = gf.priceGate(cand(), 100.2, deps);
  assert.ok(g.ok, JSON.stringify(g));
  assert.ok(g.netRR >= 0.6 && g.pctRemaining > 90 && g.leverage >= 1);
});
t('no live price → held back', () => assert.strictEqual(gf.priceGate(cand(), null, deps).reason, 'NO_LIVE_PRICE'));
t('NaN / negative price → held back', () => {
  assert.strictEqual(gf.priceGate(cand(), NaN, deps).reason, 'NO_LIVE_PRICE');
  assert.strictEqual(gf.priceGate(cand(), -3, deps).reason, 'NO_LIVE_PRICE');
});
t('price already past SL (BUY) → held back', () => assert.strictEqual(gf.priceGate(cand(), 96.9, deps).reason, 'PAST_SL'));
t('price past TP1 → stale', () => assert.strictEqual(gf.priceGate(cand(), 104, deps).reason, 'STALE_PRICE_MOVED'));
t('only 20% of move left (<25%) → stale', () => {
  // original 3.7; remaining 0.74 => price 102.96
  const g = gf.priceGate(cand(), 102.96, deps);
  assert.strictEqual(g.reason, 'STALE_PRICE_MOVED');
  assert.strictEqual(g.pctRemaining, 20);
});
t('plenty of move left but fee-adjusted R:R too low → held back', () => {
  // price dropped toward SL: reward big, risk tiny is fine; instead push price up
  // so remaining% is OK but risk (live→SL) is huge vs reward.
  const g = gf.priceGate(cand(), 101.9, deps);
  assert.ok(!g.ok);
  assert.ok(['NET_RR_TOO_LOW', 'STALE_PRICE_MOVED'].includes(g.reason), g.reason);
});
t('SELL mirror: past SL and stale', () => {
  const s = sel([sig({ direction: 'SELL', entryPrice: 100, slPrice: 103, tp1Price: 96.3, tp2Price: 92 })]).candidates[0];
  assert.strictEqual(gf.priceGate(s, 103.5, deps).reason, 'PAST_SL');
  assert.strictEqual(gf.priceGate(s, 96, deps).reason, 'STALE_PRICE_MOVED');
  assert.ok(gf.priceGate(s, 99.8, deps).ok);
});
t('the two real skipped trades (MNT, NEAR) are held back by the gate', () => {
  const mnt = sel([sig({ symbol: 'MNT-USDT', direction: 'SELL', entryPrice: 0.392447, slPrice: 0.4016701536, tp1Price: 0.38115, tp2Price: 0.3781875 })], ctx({ symbols: new Set(['MNT-USDT']) })).candidates[0];
  const g1 = gf.priceGate(mnt, 0.3884, deps);
  assert.ok(!g1.ok && g1.reason === 'NET_RR_TOO_LOW', JSON.stringify(g1));
  const near = sel([sig({ symbol: 'NEAR-USDT', direction: 'SELL', entryPrice: 3.3089028, slPrice: 3.4433351509, tp1Price: 3.147583978, tp2Price: 3.0 })], ctx({ symbols: new Set(['NEAR-USDT']) })).candidates[0];
  const g2 = gf.priceGate(near, 3.2044, deps);
  assert.ok(!g2.ok, JSON.stringify(g2));
});

console.log('formatAlert');
t('alert renders, has no stray underscores (Telegram Markdown safety)', () => {
  const c = sel([sig({ patterns: ['POC_RECLAIM', 'CLOSE_REJECTION'], confluencePivot: 'POC' })]).candidates[0];
  const g = gf.priceGate(c, 100.1, deps);
  const msg = gf.formatAlert(c, g, '10.44.0', new Date(NOW));
  assert.ok(!/_/.test(msg), 'underscore found');
  assert.ok(msg.includes('AVAX-USDT') && msg.includes('GWP') && msg.includes('10.44.0'));
  assert.ok((msg.match(/\*/g) || []).length % 2 === 0, 'unbalanced bold markers');
  assert.ok((msg.match(/`/g) || []).length % 2 === 0, 'unbalanced code markers');
});
t('alert handles missing optional fields', () => {
  const c = sel([sig({ patterns: undefined, fibPct: undefined, agreeing: undefined })]).candidates[0];
  const msg = gf.formatAlert(c, gf.priceGate(c, 100.1, deps), '10.44.0', new Date(NOW));
  assert.ok(msg.includes('n/a'));
});

console.log('fetchGwpSignals');
(async () => {
  const serve = (handler) => new Promise((res) => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => res(s)); });
  const base = (s) => `http://127.0.0.1:${s.address().port}/signals.log.json`;

  let s = await serve((req, rsp) => { rsp.writeHead(200, { 'Content-Type': 'text/plain' }); rsp.end(JSON.stringify([sig()])); });
  await ta('parses text/plain JSON array', async () => { const r = await gf.fetchGwpSignals(base(s), 3000); assert.ok(Array.isArray(r) && r.length === 1); });
  s.close();

  s = await serve((req, rsp) => { rsp.writeHead(200); rsp.end('{"not":"an array"}'); });
  await ta('non-array payload → null', async () => assert.strictEqual(await gf.fetchGwpSignals(base(s), 3000), null));
  s.close();

  s = await serve((req, rsp) => { rsp.writeHead(404); rsp.end('nope'); });
  await ta('HTTP 404 → null (no throw)', async () => assert.strictEqual(await gf.fetchGwpSignals(base(s), 3000), null));
  s.close();

  s = await serve((req, rsp) => { rsp.writeHead(200); rsp.end('{{{ broken'); });
  await ta('malformed JSON → null (no throw)', async () => assert.strictEqual(await gf.fetchGwpSignals(base(s), 3000), null));
  s.close();

  let hits = 0;
  s = await serve((req, rsp) => { hits++; if (hits === 1) { rsp.destroy(); return; } rsp.writeHead(200); rsp.end('[]'); });
  await ta('first attempt drops, second succeeds', async () => assert.deepStrictEqual(await gf.fetchGwpSignals(base(s), 3000), []));
  s.close();

  s = await serve(() => { /* never answers */ });
  const t0 = Date.now();
  await ta('hung server → null within the timeout budget', async () => {
    assert.strictEqual(await gf.fetchGwpSignals(base(s), 700), null);
    assert.ok(Date.now() - t0 < 6000, 'took too long');
  });
  s.close();
  if (s.closeAllConnections) s.closeAllConnections();

  console.log(`\n${passed} passed${process.exitCode ? ' — WITH FAILURES' : ' — all good'}`);
})();
