/**
 * position-manager.js (v10.65.0) — looks after positions the bot already
 * holds on Bybit. Runs once per watcher cycle, best-effort: every error is
 * caught and logged, it can never stop signal execution.
 *
 * 1. BREAKEVEN AFTER TP1. After the TP1 leg fills, the stop-loss moves from
 *    the original SL to the REAL average entry price (plus a tiny fee
 *    buffer). Before this, the Telegram text said "move SL to entry" but
 *    nothing on Bybit did it. Only ever tightens; never loosens.
 * 2. RUNNER CLEANUP. If the TP2 order ended "PartiallyFilledCanceled", the
 *    leftover quantity is closed at market (reduce-only). If TP2 sits
 *    "PartiallyFilled" longer than RUNNER_MAX_MIN minutes, the rest of it is
 *    cancelled and closed at market. This frees the pair for new signals.
 *
 * Only touches quantities this bot opened (entry.qty2 minus what TP2 already
 * filled), so a manual position on the same symbol is never over-closed.
 */
const bybit = require('./bybit-client');
const ledger = require('./position-ledger');
const { getInstrumentInfo, roundQtyDown, roundPriceToTick } = require('./instrument-info');

const BE_ENABLED = process.env.MVS_BREAKEVEN_AFTER_TP1 !== '0';
const BE_BUFFER_PCT = parseFloat(process.env.MVS_BE_BUFFER_PCT || '0.1'); // covers round-trip fees
const RUNNER_MAX_MIN = parseFloat(process.env.MVS_RUNNER_MAX_MIN || '360');
const TAG = '[position-manager]';

const f = (x) => parseFloat(x);

const lookupOrder = async (api, symbol, orderId) => {
  if (!orderId) return null;
  let res = await api.getOrder(symbol, orderId);
  let o = res?.retCode === 0 ? res.result?.list?.[0] : null;
  if (!o) {
    res = await api.getOrderHistory(symbol, orderId);
    o = res?.retCode === 0 ? res.result?.list?.[0] : null;
  }
  return o || null;
};

const getPosition = async (api, symbol) => {
  const res = await api.get('/v5/position/list', { category: 'linear', symbol });
  if (res?.retCode !== 0) throw new Error(`position/list: ${res?.retMsg}`);
  return (res.result?.list || []).find(p => f(p.size) > 0) || null;
};

// Pure: the SL price to move to, or a reason not to.
const planBreakeven = ({ side, avgPrice, currentSl, markPrice, tickSize, bufferPct = BE_BUFFER_PCT }) => {
  const long = side === 'Buy';
  const raw = long ? avgPrice * (1 + bufferPct / 100) : avgPrice * (1 - bufferPct / 100);
  const newSl = roundPriceToTick(raw, tickSize);
  const cur = f(currentSl) || 0;
  if (long) {
    if (cur > 0 && newSl <= cur) return { move: false, reason: 'already_tighter' };
    if (markPrice <= newSl) return { move: false, reason: 'price_below_breakeven' };
  } else {
    if (cur > 0 && newSl >= cur) return { move: false, reason: 'already_tighter' };
    if (markPrice >= newSl) return { move: false, reason: 'price_above_breakeven' };
  }
  return { move: true, newSl };
};

// Pure: what to do about the TP2 leg.
const planRunner = ({ tp2, qty2, posSize, nowMs, maxMin = RUNNER_MAX_MIN }) => {
  if (!tp2) return { action: 'none' };
  const remaining = Math.min(posSize, Math.max(0, qty2 - f(tp2.cumExecQty || 0)));
  const sliver = tp2.orderStatus === 'Filled';
  if (remaining <= 0 && !sliver) return { action: 'none' };
  // v10.65.1: TP2 completely filled but a small sliver is still open. Happened because
  // the TP2 leg used to be sized one lot short (rounding bug, fixed in instrument-info.js),
  // so trades opened BEFORE the fix can still carry one. Only a sliver smaller than a
  // whole leg is swept, never a bigger (e.g. manual) position.
  if (tp2.orderStatus === 'Filled' && posSize > 0 && posSize < qty2) {
    return { action: 'close', cancel: false, remaining: posSize, why: 'TP2 filled but a small sliver was left open' };
  }
  if (tp2.orderStatus === 'PartiallyFilledCanceled') return { action: 'close', cancel: false, remaining, why: 'TP2 partially filled then cancelled' };
  if (tp2.orderStatus === 'PartiallyFilled') {
    const ageMin = (nowMs - f(tp2.updatedTime || nowMs)) / 60000;
    if (ageMin >= maxMin) return { action: 'close', cancel: true, remaining, why: `TP2 partially filled and stuck for ${Math.round(ageMin)} min` };
  }
  return { action: 'none' };
};

const manage = async ({ api = bybit, led = ledger, alert = async () => {}, nowMs = Date.now() } = {}) => {
  const out = [];
  const entries = led.getOpen().filter(e => e.split && e.tp1OrderId);
  for (const e of entries) {
    try {
      const pos = await getPosition(api, e.symbol);
      if (!pos) continue; // closed — protect.js reconciles it
      const exitSide = e.side === 'Buy' ? 'Sell' : 'Buy';
      const inst = await getInstrumentInfo(e.symbol);
      const tp1 = await lookupOrder(api, e.symbol, e.tp1OrderId);
      const tp1Filled = tp1 ? tp1.orderStatus === 'Filled' : (f(e.qty2) > 0 && f(pos.size) <= f(e.qty2) + 1e-12); // size fallback only when the order can't be looked up

      if (BE_ENABLED && tp1Filled && !e.beMoved) {
        const plan = planBreakeven({ side: e.side, avgPrice: f(pos.avgPrice), currentSl: pos.stopLoss, markPrice: f(pos.markPrice), tickSize: inst.tickSize });
        if (plan.move) {
          const r = await api.setTradingStop({ symbol: e.symbol, stopLoss: plan.newSl });
          if (r?.retCode === 0 || r?.retCode === 34040) {
            led.updateEntry(e.orderId, { beMoved: true, beSl: plan.newSl, beMovedAt: nowMs });
            console.log(`${TAG} ${e.symbol}: TP1 filled — SL moved to breakeven ${plan.newSl} (real avg entry ${pos.avgPrice}).`);
            await alert(`🔒 *${e.symbol}* TP1 hit — stop-loss moved to breakeven *${plan.newSl}* on Bybit (real entry ${pos.avgPrice}).`);
            out.push({ symbol: e.symbol, action: 'be_moved', sl: plan.newSl });
          } else {
            console.error(`${TAG} ${e.symbol}: Bybit refused SL move: ${r?.retMsg} (code ${r?.retCode}). Original SL stays; will retry.`);
          }
        } else {
          console.log(`${TAG} ${e.symbol}: breakeven not moved (${plan.reason}).`);
          if (plan.reason === 'already_tighter') led.updateEntry(e.orderId, { beMoved: true });
        }
      }

      if (tp1Filled && e.tp2OrderId && !e.runnerSwept) {
        const tp2 = await lookupOrder(api, e.symbol, e.tp2OrderId);
        const plan = planRunner({ tp2, qty2: f(e.qty2), posSize: f(pos.size), nowMs });
        if (plan.action === 'close') {
          const qty = roundQtyDown(plan.remaining, inst.qtyStep);
          if (qty >= inst.minOrderQty) {
            if (plan.cancel) await api.cancelOrder(e.symbol, e.tp2OrderId).catch(err => console.error(`${TAG} cancel TP2 failed: ${err.message}`));
            const r = await api.placeReduceOnlyMarket({ symbol: e.symbol, side: exitSide, qty });
            if (r?.retCode === 0) {
              led.updateEntry(e.orderId, { runnerSwept: true, runnerSweptAt: nowMs });
              console.log(`${TAG} ${e.symbol}: ${plan.why} — closed leftover ${qty} at market.`);
              await alert(`🧹 *${e.symbol}* leftover ${qty} closed at market (${plan.why}). Pair is free for new signals.`);
              out.push({ symbol: e.symbol, action: 'runner_closed', qty });
            } else {
              console.error(`${TAG} ${e.symbol}: runner close refused: ${r?.retMsg} (code ${r?.retCode}). Will retry.`);
            }
          }
        }
      }
    } catch (err) {
      console.error(`${TAG} ${e.symbol}: ${err.message} — skipped this cycle.`);
    }
  }
  return out;
};

module.exports = { manage, planBreakeven, planRunner, BE_BUFFER_PCT, RUNNER_MAX_MIN };
