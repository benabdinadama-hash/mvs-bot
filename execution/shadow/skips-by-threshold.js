/**
 * skips-by-threshold.js — READ-ONLY analysis (v10.51 helper). Changes nothing, places no orders, uses no keys.
 *
 * Question it answers: "if the NET_RR_TOO_LOW_AFTER_FEES gate (MIN_NET_RR_AFTER_FEES, now 0.6) were lower,
 * how many more trades would MVS have taken, and would they have made or lost money?"
 * It joins the journal results (~/mvs-skips/state.json, written by mvs-skips.js) with the skip details the
 * watcher saved (execution/executed-signals.json: result.netRR.netRR) and prints, for several thresholds,
 * count / stop-losses / total net R / average net R. It also shows BELOW_MIN_ORDER_QTY per symbol.
 *
 * Run:  node execution/shadow/skips-by-threshold.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const HOME = process.env.HOME || process.env.USERPROFILE || '.';
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

// pure, unit-testable
function analyse(state, executed, thresholds = [0.5, 0.45, 0.4, 0.35, 0.3, 0.2, 0]) {
  const rows = [];
  for (const [key, rec] of Object.entries((state && state.done) || {})) {
    if (!rec || rec.reason !== 'NET_RR_TOO_LOW_AFTER_FEES' || rec.status !== 'RESOLVED') continue;
    const nr = executed && executed[key] && executed[key].result && executed[key].result.netRR;
    const v = nr && Number.isFinite(+nr.netRR) ? +nr.netRR : null;
    rows.push({ key, symbol: rec.symbol, netRR: v, netR: +rec.netR || 0, result: rec.result });
  }
  const known = rows.filter((r) => r.netRR != null);
  const table = thresholds.map((t) => {
    const sel = known.filter((r) => r.netRR >= t);
    const net = sel.reduce((a, r) => a + r.netR, 0);
    return { minNetRR: t, trades: sel.length, stopLosses: sel.filter((r) => r.result === 'SL').length,
      netR: net, avgR: sel.length ? net / sel.length : 0 };
  });
  return { total: rows.length, withNetRR: known.length, table, rows: known };
}

function minQtyBySymbol(state) {
  const by = {};
  for (const rec of Object.values((state && state.done) || {})) {
    if (!rec || rec.reason !== 'BELOW_MIN_ORDER_QTY' || rec.status !== 'RESOLVED') continue;
    const g = (by[rec.symbol] = by[rec.symbol] || { n: 0, netR: 0 });
    g.n++; g.netR += +rec.netR || 0;
  }
  return by;
}

function main() {
  const state = readJSON(path.join(HOME, 'mvs-skips', 'state.json'), null);
  const executed = readJSON(path.join(REPO, 'execution', 'executed-signals.json'), {});
  if (!state) { console.log('No journal found at ~/mvs-skips/state.json - start it with: bash execution/shadow/start-mvs-skips.sh'); return; }
  const a = analyse(state, executed);
  console.log(`NET_RR_TOO_LOW_AFTER_FEES skips resolved: ${a.total} (with a recorded net R:R: ${a.withNetRR})`);
  console.log('\nIf the minimum net R:R after fees were ...   trades taken | stop-losses | total net R | avg per trade');
  for (const r of a.table) {
    console.log(`  >= ${String(r.minNetRR).padEnd(5)} (extra trades that gate would let through)   ${String(r.trades).padStart(3)} | ${String(r.stopLosses).padStart(2)} | ${r.netR.toFixed(2).padStart(6)} R | ${r.avgR.toFixed(2)} R`);
  }
  console.log('\nBand view (net R:R of the skip -> what happened):');
  const bands = [[0.5, 0.6], [0.4, 0.5], [0.3, 0.4], [0.2, 0.3], [0, 0.2], [-9, 0]];
  for (const [lo, hi] of bands) {
    const s = a.rows.filter((r) => r.netRR >= lo && r.netRR < hi);
    const n = s.reduce((x, r) => x + r.netR, 0);
    console.log(`  ${String(lo).padStart(4)} .. ${String(hi).padEnd(4)} : ${String(s.length).padStart(3)} trades, ${s.filter((r) => r.result === 'SL').length} SL, net ${n.toFixed(2)} R`);
  }
  const mq = minQtyBySymbol(state);
  console.log('\nBELOW_MIN_ORDER_QTY by symbol (margin too small for the exchange minimum):');
  for (const [s, g] of Object.entries(mq)) console.log(`  ${s}: ${g.n} skipped, net ${g.netR.toFixed(2)} R`);
  console.log('\nRead it as a hint only (small samples). Nothing was changed.');
}

if (require.main === module) main();
module.exports = { analyse, minQtyBySymbol };
