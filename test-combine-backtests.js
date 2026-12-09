// Offline tests for combine-backtests.js — node test-combine-backtests.js
const assert = require('assert');
const { combine, stats, passesMode, gradeOf } = require('./combine-backtests');
let n = 0; const t = (f) => { f(); n++; };
const H = 3600, T0 = 1_800_000_000;
const mvs = (sym, at, hrs, result = 'TP1+TP2', rr = 1.5) => ({ symbol: sym, direction: 'BUY', entryTime: T0 + at * H, exitTime: T0 + (at + hrs) * H, result, rr, voteTally: '3/5' });
const gwp = (sym, at, pivot = 'POC', tally = '4/6', result = 'TP1+TP2', rr = 1.2) => ({ symbol: sym, direction: 'BUY', entryTime: T0 + at * H, exitTime: T0 + (at + 5) * H, result, rr, pivot, voteTally: tally, agreeing: ['M15', 'M30'] });
const opt = { symbols: new Set(['BTC-USDT', 'ETH-USDT']), mode: 'NON_VWAP', cap: 0.7, dupHours: 2 };

t(() => { const r = combine([], [gwp('BTC-USDT', 1)], opt); assert.strictEqual(r.picked.length, 1); assert.strictEqual(r.picked[0].sizeMult, 0.7); });
t(() => { const r = combine([], [gwp('BTC-USDT', 1, 'VWAP')], opt); assert.strictEqual(r.picked.length, 0); assert.strictEqual(r.rejected.MODE_EXCLUDED, 1); });
t(() => { const r = combine([], [gwp('BTC-USDT', 1, 'VWAP')], { ...opt, mode: 'ALL' }); assert.strictEqual(r.picked.length, 1); });
t(() => { const r = combine([], [gwp('BTC-USDT', 1, 'POC', '4/5')], opt); assert.strictEqual(r.rejected.OLD_VOTE_PROFILE, 1); });
t(() => { const r = combine([], [gwp('XRP-USDT', 1)], opt); assert.strictEqual(r.rejected.SYMBOL_NOT_TRACKED, 1); });
t(() => { const r = combine([mvs('BTC-USDT', 0, 10)], [gwp('BTC-USDT', 5)], opt); assert.strictEqual(r.rejected.POSITION_OPEN_ON_SYMBOL, 1); });          // MVS still open
t(() => { const r = combine([mvs('BTC-USDT', 0, 3)], [gwp('BTC-USDT', 5)], opt); assert.strictEqual(r.picked.length, 1); });                               // MVS already closed
t(() => { const r = combine([mvs('BTC-USDT', 0, 1)], [gwp('BTC-USDT', 1.5)], opt); assert.strictEqual(r.rejected.RECENT_SIGNAL_2H, 1); });                 // closed but <2h
t(() => { const r = combine([mvs('BTC-USDT', 0, 1)], [gwp('ETH-USDT', 0.5)], opt); assert.strictEqual(r.picked.length, 1); });                            // other symbol is fine
t(() => { const r = combine([], [gwp('BTC-USDT', 1), gwp('BTC-USDT', 2)], opt); assert.strictEqual(r.picked.length, 1); });                                // 2nd GWP while 1st open
t(() => { const r = combine([{ ...mvs('BTC-USDT', 0, 1), exitTime: null, result: null, rr: null }], [gwp('BTC-USDT', 10)], opt); assert.strictEqual(r.rejected.POSITION_OPEN_ON_SYMBOL, 1); }); // unresolved blocks 24h
t(() => { const r = combine([mvs('BTC-USDT', 0, 1)], [gwp('BTC-USDT', 2.5)], { ...opt, from: T0 + 100 * H }); assert.strictEqual(r.mvs.length + r.gwpAll.length, 0); }); // window filter
t(() => { assert.strictEqual(passesMode({ pivot: 'VWAP', voteTally: '5/6', agreeing: [] }, 'QUALITY'), true); assert.strictEqual(passesMode({ pivot: 'VWAP', voteTally: '4/6', agreeing: [] }, 'QUALITY'), false); assert.strictEqual(gradeOf({ voteTally: '4/6', agreeing: ['H2'] }), 'A'); });
t(() => { const s = stats([{ result: 'TP1+TP2', rr: 2 }, { result: 'BE', rr: 0 }, { result: 'SL', rr: -1 }, { result: null, rr: null }]); assert.strictEqual(s.n, 3); assert.strictEqual(s.wins, 1); assert.strictEqual(s.sl, 1); assert.strictEqual(s.be, 1); assert.strictEqual(s.sumR, 1); assert.strictEqual(s.unresolved, 1); });
t(() => { const s = stats([{ result: 'TP1+TP2', rr: 2, sizeMult: 0.7 }], true); assert.ok(Math.abs(s.sumR - 1.4) < 1e-9); });
console.log(`✅ ${n} tests passed`);
