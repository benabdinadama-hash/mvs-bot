# MVS — Monthly Value Sniper
## By Abdin — KuCoin Edition for Ghana

![Pairs](https://img.shields.io/badge/Pairs-20%20Liquid%20Pairs-orange?style=for-the-badge)
![Platform](https://img.shields.io/badge/Exchange-KuCoin%20Ghana-red?style=for-the-badge)

## Why "Monthly Value Sniper"

The name is genuinely technical, not arbitrary — and it's staying permanently.

- **"Value"** — Volume Profile's Value Area (POC/VAH/VAL, the standard terms for where the most volume actually traded). The entire strategy is built around identifying these zones.
- **"Monthly"** — the original `BIAS_VP_LOOKBACK` (≈200 × 4H bars ≈ 33 days) was explicitly built to catch multi-week/monthly-scale structure, distinct from the faster trigger timeframes. The system has since grown into a full 5-timeframe vote (1D/4H/1H/30m/15m), so "Monthly" now describes its original anchor rather than its only timeframe — but that's the strategy's own history, worth keeping rather than erasing.
- **"Sniper"** — patient, precise, confluence-based entries rather than chasing price. This fits *better* now than when it was coined: this bot no longer just alerts, it actually fires real trades on Bybit.

Considered renaming this to reflect that it now executes live (not just signals) — decided against it. The name has real history and real meaning behind it, and a rename would touch working Termux paths, clone URLs, and months of documentation for a purely cosmetic gain. See "Value Sniper-Crypto: Execute" in earlier project notes if curious what the alternative would have looked like — but MVS is the permanent name.

![Version](https://img.shields.io/badge/Version-v10.23-purple?style=for-the-badge)

> *"Structure is everything. If price isn't at a pillar, it's not a trade."*

---

## ⚠️ On win rate — read this before you trust any number in this repo

Earlier versions of this README displayed a "90.7% real-money win rate"
badge. It's been removed deliberately. That number came from tuning several
filter knobs (per-symbol RR floors, a direction-restricted solo-trigger
rule, an asymmetric HTF tolerance boost) against the *same* 85-trade
backtest they were then used to evaluate — which inflates a backtest's own
score without telling you anything reliable about future trades. That's
overfitting, and a README badge presenting it as a verified live statistic
was misleading.

**No trading system, including this one, can predict or guarantee a
near-100% win rate.** Every backtest number in this repo (win rate, profit
factor, R:R) describes how the rules behaved on *past* data already used to
build the rules — it is not a promise about the *next* trade. Treat every
signal this bot sends as a probability-favored setup with a defined
stop-loss, not a certainty. Size positions so that 3-4 consecutive losses —
normal, expected variance even in a genuinely good system — don't
meaningfully damage your account. Never risk money you can't afford to lose
on a single position, no matter how confident the alert message sounds.

If you want to know how the current build actually performs, run
`node backtest.js` yourself on a lookback window and read the whole report
— including the funnel diagnostics and the "no-real-loss rate" caveat in
the summary — not just the win-rate line.

---

## What changed since v10.0 (v10.3 → v10.65.2, current)

Condensed record — kept short on purpose so it stays something people
actually read, not scattered commit messages. Full technical detail for
any entry below still lives in the header comments of the file it
touched (`core.js`, `config.js`, `strategy.js`, `execution/*.js`) if you
need the exact numbers or reasoning behind a specific change.

- **v10.3** — Position-size scaling (not a new gate) for POC-pivot
  entries where 1H doesn't confirm direction.
- **v10.4** — Fixed a pagination bug truncating LINK/AVAX backtest
  history; added a size discount for the `POC_RECLAIM` pattern; Telegram
  send and KuCoin fetch both gained retries.
- **v10.5** — TP3 retired (backtested: hit 0 times ever, structurally
  unreachable due to a check-ordering bug). TP1 is now a genuine 50%
  partial exit with a hard breakeven stop; TP2 is the only further
  target. Also fixed short backtest windows silently returning zero
  signals (4H volume profile warmup needs ~34 days on its own).
- **v10.6** — Adopted TD Sequential "9" as a size-only confirmation
  signal. Declined (with reasons on record): a `π`-based TP2 formula,
  4H-based Value Area/Fib, ADX/volume/news filters.
- **v10.7** — EXPERIMENTAL, off by default. `SL_ATR_MULT_MATRIX` widens
  POC's stop (shrinks size to match) to test whether POC's SL rate is
  partly noise from being a single shiftable price point.
- **v10.8** — Three more POC-quality, size-only multipliers: prominence,
  migration, naked/untested POC. Never gates, no-ops for VAH/VAL.
- **v10.9** — v10.8's three POC-quality factors went live by default
  (`SL_ATR_MULT_MATRIX` from v10.7 stayed off). `signals.log.json` /
  `diag.log.json` / `equity-curve.json` switched to newest-first.
- **v10.10** — FIVE-TIMEFRAME VOTE, 3-of-5 (1D+4H+1H+30m+15m, explicit
  request). `MIN_TF_AGREE` replaces a hardcoded 2. Fixed `/status`
  missing direction/bias/vote-tally fields, added Telegram
  auto-chunking, weekly summary entries now grouped (`×N`).
- **v10.11** — Investigated a "won't fire despite 3-of-5" report, found
  no bug (0/541 logged cases), made two evidence-based changes anyway.
- **v10.12** — POC/no-1H-confirm segment: size cut → real entry gate.
- **v10.13 / v10.13.1** — Reworked how POC avoids bad SLs; confirmed via
  fresh 360-day backtest (48 signals, 82.6% WR, PF 48.97) on deployed code.
- **v10.14 / v10.14.1** — Live position tracking added, MNT-USDT added,
  full second audit pass. Follow-ups: Actions symbol-count display,
  Telegram commands going unanswered.
- **v10.15** — Four requested improvements: multi-TF POC alignment,
  Fib-level split, vote-strength weighting, one more item.
- **v10.15.1** — CONFIRMED REGRESSION in v10.15, reverted after a fresh
  360-day backtest came back worse.
- **v10.15.2** — CRITICAL FIX: silent Telegram failures bot-wide,
  root-caused from a live "commands not responding" report.
- **v10.15.3 – v10.15.8** — A genuine multi-round root-cause chase on
  "symbols going stale in `/status`" (first thought TRX-specific, then
  a timeout issue, then broader) — each pass found something real but
  incomplete; v10.15.8 finally found the actual, complete root cause.
- **v10.15.9** — Investigated a real live SL hit (LINK-USDT) and added
  the resulting follow-up check.
- **v10.18** — Two real live-money bugs found via production logs, plus
  a requested frequency pass.
- **v10.19** — Fixed the bot's own trade ledger getting stuck "open"
  forever after a real close, silently blocking future trades.
- **v10.20 / v10.21 / v10.22** — Win-rate refinement mined from a fresh
  360-day/111-signal backtest; the first combination regressed
  (root-caused precisely), the confirmation backtest that followed came
  back genuinely stronger (88 trades, 80.7% WR, 2 SL, PF 31.6).
- **v10.23** — Three cleanup items from live use, plus a real live-money
  bug caught from actual watcher logs.
- **v10.24** — Root-caused "watcher needs 2x pkill to clear": axios has
  no default timeout, so a request can hang indefinitely on a flaky
  mobile connection. Added a timeout plus one retry on genuine
  network-level failures only.
- **v10.25** — Skip a call entirely when running on GitHub Actions
  (`strategy.js` runs on both GH Actions and the phone); added a
  symbol-specific duplicate-execution backstop.
- **v10.26** — TP1/TP2 now genuinely execute as two separate 50/50
  reduce-only limit orders, matching what the Telegram alert always
  claimed but wasn't actually doing.
- **v10.27** — Added a live-price re-check immediately before executing
  a signal. Confirmed real bad fill it was built to catch: TRX-USDT
  fired, price had already moved past target by execution time.
- **v10.28** — Defense-in-depth: cross-check against Bybit's real live
  position list directly, not just the local ledger file (confirmed a
  real desync case).
- **v10.29** — Fixed a pull-success return value being silently
  discarded, which could race `open-positions.json` writes between
  GitHub Actions and the phone.
- **v10.30** — Added the fee-adjusted R:R filter
  (`NET_RR_TOO_LOW_AFTER_FEES`) — refuses execution when round-trip
  fees would eat too much of a thin edge, at this account's margin size.
- **v10.32.1** — Fixed `backtest.js`'s LIVE-EQUIVALENT simulation sizing
  off the post-breakeven `slPrice` instead of `origSlPrice` (verified:
  swung a real 56-trade run from -46.8% to +999.3%). Removed a dead
  `push:` trigger cluttering Actions history with skipped runs.
- **v10.33.0** — `watcher.js`: HTTP fallback fetch of `signals.log.json`
  when `git pull` fails (root-caused a real missed-signal window from a
  connectivity blip), one quick retry on generic pull failures instead
  of waiting a full cycle, Telegram alert after 3+ consecutive failures.
- **v10.34.0** — Added real scan-to-alert lag measurement, shown in
  every signal (`🕐 Candle→alert lag`) and logged, to diagnose reports
  of signals arriving after price had already moved.
- **v10.35.0** — `watcher.js` poll interval 60s → 30s. `protect.js`:
  fixed a real race where it was deleting a signal's tracking entry
  (Bybit showing no real position — true for every fee/staleness-
  filtered signal) before `position-tracker.js`'s 15-min candle replay
  ever got a chance to close it correctly and send the outcome
  notification. Added a 45-min grace period.
- **v10.36.0** — CORRECTED v10.35's grace period: 45 min assumed trades
  resolve fast; confirmed live (DOGE-USDT) that a real trade can take
  hours to reach SL/TP1 while `position-tracker.js` — which runs
  independently on GitHub Actions regardless of phone uptime — is still
  correctly tracking it. Raised to 24h; no safety cost, only delays that
  one symbol's next signal.
- **v10.37.0** — `position-tracker.js`: a same-bar TP1+TP2 close
  (OP-USDT, within ~15 min) raised the question of whether an OHLC-bar
  replay can be trusted. It's an inherent limitation shared by any
  system without tick data, not a bug — but nothing recorded the actual
  bar to check. Every close now logs and shows its exact deciding 15m
  candle (O/H/L/C), so "was that real" is answerable from data instead
  of reconstructed after the fact.
- **v10.38.0** — `strategy.js`: the opening-side counterpart to v10.37.
  The alert's "Entry:" price is theoretical (from the just-closed
  candle's structure), and execute-signal.js already checks the live
  price gap at *execution* time — nothing checked it at *alert* time.
  Added a live KuCoin price fetch right before sending, showing how much
  of the move to TP1 is already gone the moment the alert fires.
- **v10.39.0** — `execution/leverage.js`: CORRECTED the maintenance-
  margin+fee safety buffer after a real trade (ARB-USDT, 2026-09-24)
  proved it insufficient — SL landed past Bybit's actual liquidation
  price, confirmed by Bybit's own on-screen warning. The assumed 0.6
  percentage-point buffer was too small; the real one this trade implied
  was ~0.95pp. Raised to 2.0pp for real margin, not just barely enough.
  Also: the computed safety margin is now always logged for every trade,
  not just when leverage gets capped — exactly the visibility gap that
  let this go unnoticed the first time.
- **v10.40.0** — `watcher.js` / `protect.js`: confirmed live
  (2026-09-28) — a real git merge conflict (two writers, GitHub Actions
  and this phone, touching the same JSON lines in `open-positions.json`/
  `state.json`) left the local repo in an unmerged state that blocked
  every subsequent `git pull` system-wide for hours, needing manual
  commands to clear. Both files now detect that specific failure and
  self-heal automatically — abort the stuck merge, then reset to
  recover, since neither file is ever treated as an original.
- **v10.41.0** — CORRECTED v10.40: resetting to local `HEAD` (the
  v10.40 recovery) was proven insufficient live (2026-09-29) — the very
  next pull re-conflicted immediately. Root cause: this phone can hold
  its own committed-but-never-pushed changes from an earlier failed
  push, and origin gains newer commits touching the same lines — `reset
  --hard HEAD` does nothing here because HEAD itself is the divergent
  side. Corrected to `git fetch origin` + `git reset --hard
  origin/main`, which actually discards the local divergence instead of
  resetting to a copy of the same problem.
- **v10.65.2** — PHONE-SIDE reliability, no strategy change. (1) Clock-skew protection in `bybit-client.js`: the phone clock ran 20.3 s behind Bybit (outside the 20 s recv window) and calls failed with "invalid request, please check your server timestamp or recv_window" — a new order would have been rejected the same way. Every request is now stamped with Bybit's time (offset measured from the public /v5/market/time, refreshed every 5 min, and re-measured and re-sent once on a retCode 10002 rejection, which is safe because the request was not processed). (2) New `execution/local-env.js`: the watcher reads `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` from `~/.mvs-env` on the phone (outside the repo; only those two keys are accepted; values never logged) so phone-side alerts (breakeven moved, leftover closed, circuit breaker, watcher warnings) actually reach Telegram. Tests 14 -> 16.
- **v10.65.1** — EXECUTION-SIDE bug fix. Root cause of the SOLUSDT "0.1 left open with no TP" and the same shape on NEARUSDT (legs 3.1 + 3.1 for a 6.3 position): `roundQtyDown()` used a plain `Math.floor(qty / step)`, which floating-point error turns one lot too small (0.3/0.1 = 2.9999999999999996; 6.3-3.1 = 3.1999999999999997), so the TP2 leg was one lot short and a runner with no take-profit stayed open and blocked the pair. Fixed with a 1e-9 epsilon in `instrument-info.js` (TP1 + TP2 now always add up to the entry qty; covered by a 1000-size randomized test). `position-manager.js` also now closes a small sliver left after TP2 is fully filled (covers trades opened before this fix, e.g. the live NEAR trade). Tests 10 -> 14.
- **v10.65.0** — EXECUTION-SIDE (Bybit) only; strategy, signals and risk parameters untouched. From the SOLUSDT evidence: after TP1 the alert said "move SL to entry" but nothing did it on Bybit, and a partly filled TP2 left a 0.1 runner that blocked the pair. New `execution/position-manager.js` (runs each watcher cycle, best-effort, cannot block execution): (1) once the TP1 leg is Filled, the position SL moves to the REAL average entry +0.1% fee buffer (`MVS_BE_BUFFER_PCT`, off-switch `MVS_BREAKEVEN_AFTER_TP1=0`), only ever tighter, skipped if price is already past it; (2) TP2 "PartiallyFilledCanceled" leftover is closed at market reduce-only, and a TP2 stuck partially filled over 360 min (`MVS_RUNNER_MAX_MIN`) is cancelled and closed; only the bot's own TP2 remainder is ever closed. `execute-signal.js`: read-only available-balance check before LIVE orders (skips with INSUFFICIENT_AVAILABLE_BALANCE if available < margin +5%; if the balance can't be read it proceeds as before). New client helpers and `ledger.updateEntry`. Tests: `test-position-manager.js` (10).
- **v10.64.1** — ALERTING only (no trading code). Second false "scanning has gone quiet (~46 min)" alert, 2026-12-29 07:47: a Commands run dispatched at ~07:10, BEFORE v10.64.0 was uploaded, waited ~37 min for a GitHub runner and then ran the old workflow/code with its stale checkout. v10.64.0 already fixes the stale read for new runs; this adds a second guard: new step "Measure how long this run waited for a runner" (GitHub API run `created_at`, falls back to empty = old behaviour) and `check-scan-freshness.js` stays silent (and writes no state) when the run waited more than 10 min and the scan looks stale; the next fresh run (every 5 min) judges. Needs `actions: read` permission (added). Tests 22 -> 26.
- **v10.64.0** — ALERTING/WORKFLOW FIX only (`.github/workflows/mvs-commands.yml`; no trading, risk or strategy code touched). 2026-12-29: a MVS Commands run waited ~51 min for a GitHub runner, then ran on its old dispatch checkout. (1) The scan-freshness check read the old `state.json` and sent a false "scanning has gone quiet (~55 min)" alert although scans ran every 15 min; the sync step now also refreshes `state.json` and `.ping.json` from latest main (working tree only, never staged). (2) The "Commit and push offset file" step died with `fatal: refusing to merge unrelated histories` (exit 128, shallow checkout too old); it now keeps its own few files, moves onto latest main, puts only those back, commits and pushes with up to 4 retries. Forcing the old merge would have been worse (`-X ours` keeps the stale copy). Tested locally with a stale shallow clone: offset pushed, newer state untouched; no-change case exits cleanly.
- **v10.63.0** — LIVE CHANGE (owner decision 2026-12-27): `MIN_REMAINING_PCT` 0.15 -> 0.3 in `execution/execute-signal.js` (the "price already ran past the setup" gate),
  on top of v10.62's net R:R gate 0. Replay (720d, gate 0): entries with <30% of the move left = 46 trades, -0.08 R; >=30% = 47 trades, +7.70 R (avg ~0.16 R),
  consistent in both halves of the period but chosen post hoc on a small sample. Rollback: set it back to 0.15. Nothing else changed.
- **v10.62.0** — LIVE CHANGE (owner decision 2026-12-27): `MIN_NET_RR_AFTER_FEES` 0.35 -> 0 in `execution/fee-estimate.js` (one constant; used by the execution gate,
  the alert text and the GWP-feed price gate; comparison is strict `<`, so only net-negative trades are refused). Replay: ~86 trades per 720 days instead of ~23 at
  similar dollars, ~0.05-0.1 R per trade, slippage not modelled. Rollback: set it back to 0.35. Nothing else changed.
- **v10.61.0** — read-only: `limit-replay.js` report gains a second HYBRID row (market when the gate passes, otherwise a limit HALF-WAY back to the zone,
  8h) next to the existing one at the zone, answering "add limit orders on top of the existing market orders". Test: `node test-limit-replay.js` (10).
- **v10.60.0** — read-only: fixes the v10.59 "why not covered" classification (it checked "zone appeared later" before "zone existed earlier then lapsed",
  and the zone always exists at the trigger bar, so all 75 uncovered signals were labelled "late"; the label was not informative) and adds section E:
  coverage as a function of how long the bot keeps a resting order after the zone stops qualifying (1h/3h/6h/12h). Test: `node test-zone-limit-replay.js` (16).
- **v10.59.0** — read-only: coverage check now explains WHY a touched signal had no resting order (no qualifying zone at all / zone appeared only after
  the touch / zone had lapsed / level shifted <1% / >1%). v10.58 result: only 17 of 92 touched signals (18%, 12.7 R) had an order resting at that level;
  75 (93 R) were hindsight-only. Test: `node test-zone-limit-replay.js` (16).
- **v10.58.0** — read-only: COVERAGE CHECK in the touch audit. The v10.56 audit chooses the zone level with hindsight (it knows which level later
  confirmed); the order replay only knows the bot's own pre-zone state. The check counts, per touched signal, whether an order at that level was
  already resting when the price touched it, and the R of each group, to separate reachable from hindsight-only. Test: `node test-zone-limit-replay.js` (16).
- **v10.57.0** — read-only: zone-limit replay variants that KEEP a resting order alive after price passes TP1 (the zone setup is still valid;
  v10.55's cancel-at-TP1 rule dropped 97% of orders), plus trades/week in section B. v10.56's touch audit showed 92 of 131 confirmed signals (70%)
  had the zone price traded at or before the trigger bar, so a resting order is physically possible for most of them. `limit-replay.js tryFill`
  gained an optional `cancelOnTp1` flag (default unchanged). Test: `node test-zone-limit-replay.js` (15), `node test-limit-replay.js` (10).
- **v10.56.0** — read-only: TOUCH AUDIT added to the zone-limit report (section D). For every confirmed backtest signal it checks whether the
  zone price the normal backtest "enters" at was ever actually traded (trigger bar / 1-8 / 9-32 / 33-96 bars before / only after / never) and
  what a perfectly-timed resting order would have made vs what the backtest credits. Upper bound for ANY resting-order design. Test: `node test-zone-limit-replay.js` (14).
- **v10.55.0** — read-only: zone-limit replay made FAIR. v10.54 recorded zones only after the near-zone gate, which fires when the 1H wick has
  ALREADY entered the zone, so a resting order was placed too late (495 of 557 orders ran away). Now `backtest.js` (LIVE_REPLAY=true only) also
  records zones BEFORE price reaches them (the WAITING_FOR_ZONE zones; funnel counters restored, normal report byte-identical), orders are
  placed once price is within N ATR of the zone, resting orders and open trades share the 3 slots (Bybit reserves margin for resting orders),
  and `live-replay.js simulate()` understands `noFill` rows. Test: `node test-zone-limit-replay.js` (13) + `node test-live-replay.js` (12).
- **v10.54.0** — read-only: PRE-SIGNAL ZONE LIMIT REPLAY (`zone-limit-replay.js`; recorder in `backtest.js` behind `LIVE_REPLAY=true`;
  writes `zone-limit-replay-report.txt`). Rests a limit at every zone that passes all gates except the trigger candle, fills on touch,
  and reports fills that later confirmed vs fills that NEVER confirmed (the real risk of resting orders), plus dollars at your size and
  $1,000/1%, next to today's market entry. The normal backtest output is byte-identical with the flag on or off. Test: `node test-zone-limit-replay.js`.
- **v10.53.0** — read-only: LIMIT-ORDER REPLAY (`limit-replay.js`, runs inside the same `LIVE_REPLAY=true` workflow, writes
  `limit-replay-report.txt`). Compares today's market entry with a limit order resting after the signal (half-way / at the zone,
  2h-24h expiry) and a hybrid (market when the gate passes, limit at zone for refused signals), with and without the net R:R gate,
  counting unfilled orders and the winners they would have missed. Trading code untouched. Test: `node test-limit-replay.js`.
- **v10.52.0** — read-only analysis tool, no trading code touched: LIVE-STYLE REPLAY (`live-replay.js`, hooked into
  `backtest.js` behind `LIVE_REPLAY=true`; workflow `mvs-live-replay.yml`). Replays every backtest signal the way the live
  bot treats it: live price = close of the trigger 15m bar, pastSl / 15%-remaining / net R:R gates, outcome walked from the
  live entry, max 3 open, one per symbol. Report shows (1) actual size ($1.5 margin, BTC $3.5, Bybit BTC 0.001 min qty,
  single exit when BTC qty < 0.002) across net-R:R thresholds, (2) the same with $1,000 capital at 1%/trade plus a size
  sensitivity table, (3) net R:R bands, (4) per symbol. Test: `node test-live-replay.js`.
- **v10.51.0** — two owner decisions: (1) BTCUSDT margin $1.5 -> $3.5 (per-symbol override `MARGIN_OVERRIDE_USDT` in
  `execution/execute-signal.js`; all other symbols stay $1.5; BTC needs >= $2.35 margin at 20x for Bybit's 0.001 BTC
  minimum order, 8 BTC signals had been skipped BELOW_MIN_ORDER_QTY; at 0.001 BTC the TP1/TP2 split is not possible so BTC
  uses a single TP1 exit; rollback: set the map to `{}`); test: `node test-margin-override.js`.
  (2) fee-adjusted R:R gate 0.6 -> 0.35 (one constant, `MIN_NET_RR_AFTER_FEES` in `execution/fee-estimate.js`):
  - Evidence: skipped-signals journal, 30 resolved NET_RR skips. Net R:R >= 0.3: 10 trades, 0 SL, +4.80 R; band
    0.2-0.3: 6 trades, 1 SL, -0.02 R; below 0.2: 14 trades, 2 SL, -0.89 R. 0.35 = 7 extra trades, 0 SL, +2.53 R,
    with a 0.05 buffer above the break-even band. Small sample - re-run `node execution/shadow/skips-by-threshold.js`
    after 3-4 weeks.
  - Same constant is used by execute-signal.js (real orders), the alert's "thin" warning, and the GWP feed price
    gate (strategy.js passes it), so all three move together. The 15% remaining-move gate, one-position-per-symbol,
    min-order-qty and all risk sizing are unchanged. Rollback: set the constant back to 0.6.
- **v10.50.0** — GWP forex + stocks scan-freshness safeguards and a duplicate-alert fix (trading code untouched):
  - New `execution/check-gwp-market-freshness.js` (+ `test-gwp-market-freshness.js`, 14 offline tests). Judges the
    GWP forex and GWP stocks scans only inside market hours (forex Mon-Fri 07:00-17:00 UTC; stocks the US cash
    session, DST-aware: 14:30-21:00 UTC in winter, 13:30-20:00 in summer). The clock starts at the window opening,
    so nights/weekends never false-alarm. Alert after 75 min without a scan, reminder every 3 h, one "back" message.
  - `mvs-commands.yml`: new step runs it; new step "Sync freshness alert state from latest main" re-reads the four
    alert-state files from origin/main before any check (two queued runs used to read the same old state and each
    sent its own alert); the commit step also commits the two new state files.
  - The cause of the forex/stocks starvation is outside the code: add cron-job.org triggers (see the delivery guide).
- **v10.49.0** — GWP scan-freshness safeguard (new `execution/check-gwp-freshness.js`, one extra step in
  `mvs-commands.yml`; trading code untouched):
  - Why: the GWP crypto scan (repo asterixcomltd/gwp-bots) is triggered only by GitHub's throttled cron, so it
    scanned ~1-3 times a day instead of every 15 min (GWP diag.log.json: 20 entries per scan, 20-60 per day
    since Nov 9). Setups that last minutes are missed or caught late. Example: DOT-USDT 2026-12-17, candle
    07:15, GWP scan 07:40, price already 8.4% above the entry level, so MVS's fee-adjusted R:R gate refused it
    (net R:R 0.22 < 0.6) - the gate worked as designed; the late scan was the cause.
  - What: one Telegram alert when the GWP scan is older than 35 min, a reminder every 3 h, and a "back"
    message. Read-only, never touches signals/positions/Bybit; network failure => no alert.
  - Fix for the cause is outside the code: add a cron-job.org trigger for the GWP crypto-scan workflow
    (see the delivery guide). Tests: `node test-gwp-freshness.js` (11 offline tests).
- **v10.48.0** — Oracle/Ubuntu server installer (deployment only; no trading code touched):
  - New root file `oracle-setup.sh`. Run once on the server as a normal user. It installs
    Node 20, clones the repo, asks (hidden) for the Bybit key/secret, Telegram token and a
    GitHub token, stores them in `~/mvs-secrets.env` and `~/.git-credentials` (chmod 600, outside
    the repo), verifies the key with `check-status.js`, and only after you type STOPPED (phone
    watcher stopped) starts the watcher as a systemd service (`mvs-watcher`, auto-restart) plus a
    3-minute heartbeat check timer that replaces `watchdog.sh`. Safe to re-run.
  - Never run the phone watcher and the server watcher at the same time.
- **v10.47.0** — GWP feed default mode NON_VWAP → QUALITY (one config value):
  - `GWP_FEED_MODE` default is now 'QUALITY' (non-VWAP pivots, or grade A).
    Evidence: combined replay (360d) NON_VWAP 2.40/wk, 76.1% win, 3 SL vs
    QUALITY 2.66/wk, 75.5% win, 3 SL, +9R more. Upper bound; small sample.
  - Revert any time: set env `GWP_FEED_MODE=NON_VWAP` or edit the one line in
    `config.js`. All feed gates, price gate and size cap 0.70 unchanged.
- **v10.46.0** — combined MVS + GWP replay tool (analysis only; no trading code touched):
  - New `combine-backtests.js` + workflow `mvs-combined-backtest.yml`. One click
    (Actions → MVS Combined Backtest) runs the MVS backtest, takes the GWP crypto
    backtest report from the public gwp-bots repo, and replays the live feed's own
    selection rules (pivot mode, x/6 vote profile, tracked symbols, no open position
    on the symbol, 2-hour same-symbol window, size cap 0.70) over both lists.
  - Reports unique signals per week, win rate, break-evens, stop-losses, R (also
    size-weighted for the capped GWP size) and why each GWP trade was not added,
    for NON_VWAP / QUALITY / ALL. Result is shown on the run Summary page.
  - Stated limit: the live price gate, minimum order size and concurrent-trade cap
    are not replayed (they only remove trades), so figures are an upper bound.
  - Tests: `node test-combine-backtests.js` (15 offline tests).
- **v10.45.0** — scan-freshness safeguard (new `execution/check-scan-freshness.js`,
  one extra step in `mvs-commands.yml`; trading code untouched):
  - Why: on 2026-12-03 the cron-job.org "MVS Scan Trigger" was found scheduled
    for 1 January only (settings slip). Scans dropped from every 15 min to
    ~2-4 a day for about two weeks (diag.log.json: 66 scans on Nov 20, then
    2-4 a day) and nothing alerted. Root cause was the external trigger, not
    the code. Fixed in cron-job.org; steady 4 scans/hour confirmed afterwards.
  - What: every 5 min the commands workflow checks when the last scan was
    committed (state.json `_lastRunAt` / `.ping.json`, newest wins). If older
    than 35 min it sends ONE Telegram alert with a 3-step checklist, a
    reminder every 3 h while still stalled, and a "scanning is back" message.
  - Safe by design: read-only on trading data, `continue-on-error`, always
    exits 0, unreadable files never raise a false alarm, a failed Telegram
    send is retried next run. Tests: `node test-scan-freshness.js` (22 offline
    tests). Thresholds: env `SCAN_STALE_MIN` (35), `SCAN_STALE_REMIND_MIN` (180).
  - Limit, stated plainly: the check lives on GitHub and is driven by the
    separate Commands trigger (every 5 min) plus its native backup. If BOTH
    cron-job.org jobs AND GitHub's scheduler die at once, nothing can alert.
- **v10.44.0** — GWP crypto signal feed (new `gwp-feed.js`, hooked into
  `strategy.js`, settings in `config.js`; `watcher.js` / `execute-signal.js`
  untouched):
  - After every MVS symbol has been scanned, the scan reads the GWP crypto bot's
    public `signals.log.json` and picks up the GWP signals worth trading. A
    picked signal is announced on Telegram ("MVS Signal (GWP feed)"), logged
    to `signals.log.json` with `source:"GWP"`, registered in
    `open-positions.json`, and then executed by the watcher through the same
    gates as any MVS signal (kill switch, stale-price, fee-adjusted R:R,
    min-qty, one position per symbol, max concurrent trades).
  - Default selection (`GWP_FEED_MODE: 'NON_VWAP'`): GWP signals whose pivot is
    POC/VAH/VAL. Evidence: GWP crypto backtest, 360 days: 37 such trades, 84%
    wins, 0 stop-losses, avg +0.81R (consistent in both halves of the year),
    versus 69 VWAP-pivot trades at 57% wins with 25+ break-evens. MVS had
    already tested a VWAP pivot itself (v10.21) and turned it OFF, so it stays
    excluded. Other modes: `'QUALITY'`, `'A_ONLY'`, `'ALL'`. Small sample:
    "0 stop-losses" is not a promise.
  - Safety: only the current 6-timeframe GWP profile is accepted; signal must be
    ≤ 45 min old; price ladder must be coherent; live price must leave ≥ 25%
    of the move to TP1 and a fee-adjusted TP1 R:R ≥ the executor's minimum;
    the size multiplier is capped at 0.70 (never above an MVS signal's);
    never throws into the scan; if GitHub/KuCoin is unreachable it simply
    retries next scan.
  - Off switch: `GWP_FEED_ENABLED: false` in `config.js` (or env
    `GWP_FEED_ENABLED=false`). No other behaviour changes when it is off.
  - New `test-gwp-feed.js` (48 offline checks): `node test-gwp-feed.js`.
- **v10.43.0** — kill-switch sync, live/backtest drift, bot profile:
  - **CRITICAL:** `/pause` and `/resume` ran on the GitHub Actions runner but
    only `tg-offset.json` was ever committed, so the phone (the only place
    real orders are placed) never saw the pause. `mvs-commands.yml` now also
    commits `execution/kill-switch.json`; `protect.js` pushes its own
    auto-pause (new `pushKillSwitchChange`) with conflict recovery that
    re-applies the pause on top of origin.
  - `kill-switch.js` now fails CLOSED (paused) if the file exists but is
    unreadable, and writes atomically.
  - `watcher.js` preserves a local pause across its reset-to-origin recovery.
  - All `git pull` calls use `--no-rebase` (git ≥ 2.27 refuses a bare pull on
    divergent branches).
  - `config.variant-nomidpocket.js` / `config.variant-struct2h.js` were stale
    copies of old config; they now spread the live `config.js` so backtest
    variants can no longer drift.
  - `setup-bot.js`: bot profile no longer hardcodes stale stats/pair count;
    `/scan`, `/pause`, `/resume` registered; `/help` lists pause/resume.
    Takes effect after re-running the "MVS Bot Setup" workflow.
- **v10.42.0** — `execution/watcher.js` / new `execution/check-api-key.js`:
  automatic Bybit API key health check, once per day, using Bybit's own
  `GET /v5/user/query-api` endpoint (verified against Bybit's official
  docs). Reports days remaining until the key's 90-day no-IP-restriction
  expiry and whether the key has gone read-only; sends one Telegram
  warning per expiry window once ≤7 days remain, and an immediate alert
  if the key is ever read-only (trading would silently fail). Purely
  additive and informational — changes no trading behavior. Deliberately
  reads only `expiredAt`/`deadlineDay`/`ips`/`readOnly` off the response
  and never logs or transmits the `apiKey`/`secret` fields Bybit also
  returns. Can also be run by hand any time: `node
  execution/check-api-key.js`. See "The one recurring task this doesn't
  remove" below for the manual renewal steps it points you to.

## ⚠️ Important: Why KuCoin for data, Bybit for execution?

**This is a deliberate split, not a limitation of either exchange in
Ghana.** Bybit works fine in Ghana — it's the live execution exchange
this bot actually trades on, from the phone, every day.

The split exists because of *where* each half of this bot runs, not
where the account holder is. Market-data scanning (`strategy.js`) runs
on **GitHub Actions' cloud servers**, and exchanges commonly restrict
API access by the *request's* IP, not the account's home country.
Verified directly (2026-09-18): a throwaway GitHub Actions test hit
Bybit's own public kline endpoint for all 20 tracked symbols and got
**HTTP 403 on every single one** — Bybit blocks that cloud IP range for
market data outright. KuCoin's API doesn't have this problem from GitHub
Actions, which is the entire reason it's the data source. Execution
(`execute-signal.js`) runs from the phone's own mobile connection, where
Bybit works normally — that's why it's the execution exchange.

Net effect: KuCoin (data, from GitHub Actions) and Bybit (execution,
from the phone) will always have some price gap between them — see
`execute-signal.js`'s `SIGNAL_STALE_PRICE_MOVED` check, which exists
specifically to catch that gap eating into a trade's edge before it
executes.

---

## Table of Contents

1. [What is MVS?](#what-is-mvs)
2. [What changed since v10.0](#what-changed-since-v100-v103--v1041-current)
3. [Core Pillars](#core-pillars)
4. [Setup Parameters](#setup-parameters)
5. [Fibonacci Roles](#fibonacci-roles-the-6-levels)
6. [Signal Taxonomy](#signal-taxonomy-all-possible-states)
7. [Rejection Patterns](#rejection-patterns-2-of-5-rule-on-the-15m-trigger-candle)
8. [Expected Signal Frequency](#expected-signal-frequency)
9. [Entry Logic](#entry-logic-step-by-step)
10. [Backtest Results](#backtest-results)
11. [Why MVS Works](#why-mvs-works-and-where-its-limits-are)
12. [Deployment](#deployment)
13. [Keeping the Bot Alive](#keeping-the-bot-alive)
14. [Log File Ordering](#log-file-ordering)
15. [File Structure](#file-structure)
16. [Troubleshooting](#troubleshooting)

---

## What is MVS?

The **Monthly Value Sniper (MVS)** is a trading strategy built on one
principle: **price tends to revisit where the most volume was traded.**
That's a real, well-documented market tendency — not a guarantee about any
single trade.

By combining four structural pillars — **POC** (Point of Control), **VAH**
(Value Area High), **VAL** (Value Area Low), and **Fibonacci** (all 6
levels) — across **three timeframes** (4H macro bias, 1H structure, 15m
trigger), MVS identifies zones where volume, retracement math, and
short-term price action line up, and requires at least two of the three
timeframes to agree on direction before anything fires.

No EMA. No lagging indicators of any kind. Just structure: volume profile +
Fibonacci, cross-checked across three timeframes.

---

## Core Pillars

| Pillar | Symbol | Role |
|--------|--------|------|
| **POC** | Point of Control | Highest-volume price — institutional magnet |
| **VAH** | Value Area High (top of 70%) | Supply defense line — sellers stack here |
| **VAL** | Value Area Low (bottom of 70%) | Demand defense line — buyers stack here |
| **FIBO** | Fibonacci Retracement | Mathematical gravity well — 60–80% pocket guides entries |

### Five-Timeframe Architecture (v10.10, current — was Three-Timeframe/2-of-3 through v10.9)

```
1D  → Macro-macro bias  (POC + VAH + VAL + Fib50% — 3-of-4 vote: BULLISH/BEARISH/NEUTRAL) [NEW v10.10]
4H  → Macro bias vote   (same 4-pillar vote)
1H  → Structure         (same 4-pillar vote + the actual zone: swing, Fib 60–80% pocket, POC/VAH/VAL)
30m → Mid-rung bias     (same 4-pillar vote) [NEW v10.10]
15m → Trigger           (same 4-pillar vote + the rejection candle that fires entry)

Direction requires 3-of-5 timeframes to agree (see core.js: resolveDirection(),
config.MIN_TF_AGREE). The 1H zone still has to align with a 4H structural level
(HTF — Higher TimeFrame, meaning 4H specifically — zone cross-check), and the 15m candle still has to show a real rejection
pattern in that 1H zone — the vote is an added agreement gate, not a
replacement for the structural checks. 1H still supplies the structural zone
and 15m still supplies the trigger candle, exactly as before — only the
direction-agreement vote gained two more independent timeframes.
```

This is the mechanical form of "1H + 15m, confirmed by 4H": no single
timeframe can force a trade on its own, and the 1H zone is where the trade
actually happens — 15m only sharpens *when* inside that zone.

> **v10.0 architecture note:** all of the logic above now lives in one file,
> `core.js`, imported by both `strategy.js` (live) and `backtest.js`
> (simulation). Previous versions kept two independent copies of this logic
> that drifted out of sync repeatedly — including a live-only bug where the
> 4H zone cross-check threw on every call because a `direction` variable
> was referenced but never passed in, which is the most likely reason live
> signals stayed at zero while backtests fired normally. A shared module
> makes that specific class of bug impossible going forward.

---

## Setup Parameters

| Parameter | Value | Rationale |
|-----------|-------|-----------|
| **Bias timeframe** | 4H, 200 bars | Macro direction vote |
| **Structure timeframe** | 1H, 500 bars (VP) / 200 bars (Fib swing) | Matches the TradingView A-ICT/SMC PRO_v5 indicator settings (Lookback Bars 500, Swing Lookback 200) so the bot's levels match your chart |
| **Trigger timeframe** | 15m, 500 bars (VP) / 200 bars (Fib swing) | Entry timing precision inside the 1H zone |
| **Symbols** | ETH, SOL, BTC, XRP, ADA, DOGE, AVAX, LINK, BNB, DOT, LTC, TRX, POL, MNT, ATOM, NEAR, APT, ARB, OP, SUI (USDT) | 20 liquid pairs (14 through v10.17, +6 more in v10.18) — repo is public, Actions minutes are free |
| **Scan cadence** | Every 15 minutes | Matches the 15m trigger timeframe |
| **VP rows** | 100 | Matches TradingView "Profile Rows: 100" |
| **Command polling** | Every 5 minutes | Near real-time response to Telegram commands |

---

## Fibonacci Roles (The 6 Levels)

| Level | Role | Action |
|-------|------|--------|
| 23.6% | Momentum Gauge | Trend strength only — ignore for entries |
| 38.2% | Momentum Gauge | Trend strength only — ignore for entries |
| **50.0%** | **TP1 floor** | **One of two inputs to TP1 (see TP structure below) — closes 50% of position when hit** |
| **61.8%** | **ENTRY ZONE start** | **Must overlap with POC, VAH, or VAL within ATR×0.85** |
| **78.6%** | **ENTRY ZONE end** | **Must overlap with POC, VAH, or VAL within ATR×0.85** |
| **88.6%** | **D4 EXTREME** | **Beyond this = over-extended, signal blocked** |

---

## Signal Taxonomy (All Possible States)

### A — Structural / Setup (No Trade Yet)

| Signal | Condition | Action |
|--------|-----------|--------|
| **A1** Golden Zone | Fib 60–80% pocket overlaps POC, VAH, or VAL within ATR×0.85 | Confluence found. Proceed to HTF (4H) check. |
| **A2** Structural Remap | Price breaks the 1H STRUCT_FIB_LOOKBACK-bar swing high/low | All previous zones VOID. Wait for recalculation. |
| **A3** Zone Expiry | No Fib/POC/VAH/VAL confluence found | Silent reset. Wait for next scan. |

### B — Entry Signals (Trade Triggered)

| Signal | Condition | Action |
|--------|-----------|--------|
| **BUY** | 3-of-5 TF vote BULLISH + 4H zone aligned + 1H confluence + 2-of-5 15m rejection patterns | Signal alert sent with entry/SL/TP. You decide position size. |
| **SELL** | 3-of-5 TF vote BEARISH + 4H zone aligned + 1H confluence + 2-of-5 15m rejection patterns | Signal alert sent with entry/SL/TP. You decide position size. |

> There is no built-in risk-per-trade percentage baked into a live order —
> this bot does not place trades for you, it alerts. Decide your own
> position size before you need it, not in the moment an alert arrives.

### C — Active Trade Management (Post-Entry)

| Signal | Condition | Action |
|--------|-----------|--------|
| **C1** Halfway-to-TP1 | Price reaches the midpoint between entry and TP1 | SL auto-moves to entry (breakeven) — automatic, not manual. |
| **C2** TP1 Hit | Price reaches TP1 (max of 50% Fib / entry+1.2R) | 50% of position closes, locking in real profit. Remaining 50%'s SL moves to entry (hard breakeven) and now targets TP2. |
| **C3** TP2 Hit | Runner half reaches TP2 (1H VAH for BUY / VAL for SELL — the value-area edge) | Full exit. Both halves realized. |
| **C4** SL Hit | Price breaches swing wick ± 0.25×ATR (before TP1) | Full loss on the position. Position-size tiering (see below) already discounts the segments most likely to end here. |
| **C5** TP1+BE | TP1 already banked, then runner half stops out at breakeven | Net result: still a real win (≈half of TP1's R), not a scratch — the 50% banked at TP1 doesn't go away. |

> **v10.14 note:** table C1-C5 above describes the RULES this bot uses to
> decide what "closed" means — as of v10.14 those rules are also
> **checked automatically, live**, by `position-tracker.js`, which runs
> at the start of every scan and replays real KuCoin candle history since
> each signal's entry through the same logic backtest.js uses (see that
> file's header). This closes the loop that used to only exist in
> backtest simulation. It does NOT place, modify, or close anything on
> an exchange — it only determines, after the fact, whether your
> declared SL/TP1/TP2 would have been hit, and logs that outcome so
> `/positions`, `/status`, and the weekly equity curve reflect real
> results instead of staying silent. You still place and manage the
> actual order yourself.

> **v10.5 note:** TP1 used to be a full, instant close — the code checked
> "did the far target get hit" *before* checking "did TP1 get hit," so in
> ordinary gradual price movement TP1 always closed the whole trade first.
> A third target (TP3) existed on paper but was reachable only when a
> single candle jumped through two levels at once — confirmed by four
> separate backtests (30/360/720/1800 days) all showing **TP3 hits: 0**.
> Fixed: TP1 is now a genuine partial exit, TP3 was retired, and its
> VAH/VAL formula became the new TP2 (the only further target). Two real
> targets, not three targets where the third was structurally unreachable.

### D — Invalidation / Skip (Do NOT Trade)

| Signal | Condition | Action |
|--------|-----------|--------|
| **D1** Absorption | Zone touched, but high-volume directional candle opposes entry | SKIP. Telegram alert sent. |
| **D2** Sharp Breakout | Price slices through zone without pausing | Do NOT fade. Trend continuation. |
| **D3** Shallow Retrace | Rejects at 23.6/38.2 before reaching 60–80% pocket | Ignore. Trend too strong. |
| **D4** Over-Extended | Price already beyond 88.6% Fib | Skip. Swing invalidated. |
| **D5** No 3-of-5 Vote | Fewer than 3 of {1D, 4H, 1H, 30m, 15m} agree on direction | Skip. Timeframes disagree. |
| **D6** 4H Zone Mismatch | 1H entry price doesn't sit near any 4H structural level | Skip. No multi-timeframe confluence. |
| **D7** POC / No-1H-Confirm (v10.12) | Pivot is POC AND 1H isn't one of the 3+ agreeing timeframes | Skip (`POC_NO1H_GATED`). Confirmed weakest segment in every backtest to date — see changelog. Toggle: `config.POC_REQUIRE_1H_CONFIRM`. |
| **D8** POC Contested / Prominence (v10.13) | Pivot is POC AND its volume peak doesn't clearly beat neighboring price rows (ratio < 1.5) | Skip (`POC_PROMINENCE_GATED`). ~10pp WR gap vs. decisive POC, replicated across two backtest windows — see changelog. Toggle: `config.POC_PROMINENCE_REQUIRE_DECISIVE`. |
| **D9** Volatility Regime (v10.15, **OFF by default since v10.15.1**) | Current 1H ATR is in the outer 5% of this symbol's own trailing 200-bar history (either extreme) | Skip (`VOLATILITY_REGIME_GATED`) if enabled. Reverted to off by default after a confirmed backtest regression — see changelog. Toggle: `config.VOLATILITY_REGIME_ENABLED`. |
| **D10** Signal Cooldown (v10.15.3 — now logged) | Same direction fired within the last `config.SIGNAL_COOLDOWN_BARS` 1H bars | Skip (`SIGNAL_COOLDOWN`). Existed since early versions but was never written to `diag.log.json` until this fix — see changelog. |
| **D11** TP2 Extension Too Short (v10.15.3 — now logged) | TP2 (1H VAH/VAL) doesn't clear TP1 by ≥ `config.TP2_MIN_EXTENSION_RR` | Skip (`TP2_EXTENSION_TOO_SHORT`). Existed since v10.5 but was console-log-only until this fix — see changelog. |
| **D12** Not Near Zone (v10.15.8 — now logged) | Price isn't within `ATR×config.NEAR_ZONE_ATR_MULT` of the 1H Fib pocket | Skip (`NOT_NEAR_ZONE`) AND updates `state.json` with current price/bias. The single most common outcome on any scan — was completely silent through v10.15.7 (no diag entry, no state update at all), which is the actual reason behind the multi-round "symbols look stale in /status" reports — see changelog. |

---

## Rejection Patterns (2-of-5 Rule, on the 15m trigger candle)

A signal fires only if **at least 2 of these 5 patterns** appear on the last closed 15m candle touching the 1H zone:

| Pattern | Bullish (BUY) | Bearish (SELL) |
|---------|--------------|----------------|
| **POC_RECLAIM** | Wicked through 1H POC, closed back above it | Wicked through 1H POC, closed back below it |
| **VAH_VAL_RECLAIM** | Wicked below 1H VAL, closed back above it | Wicked above 1H VAH, closed back below it |
| **PIN_BAR** | Lower wick > 1.5× body | Upper wick > 1.5× body |
| **ENGULFING** | Bullish candle fully engulfs prior bar | Bearish candle fully engulfs prior bar |
| **CLOSE_REJECTION** | Candle wicked into zone, closed above it | Candle wicked into zone, closed below it |

**Absorption Veto (overrides all):** If a high-volume 15m candle (body > 70% of range) closes strongly in the opposite direction, the signal is suppressed even if 2-of-5 patterns fire.

**Solo trigger (ON by default — `ALLOW_SOLO_TRIGGER` in config.js):** a single pattern in `SOLO_ELIGIBLE_PATTERNS` (currently `VAH_VAL_RECLAIM`, `CLOSE_REJECTION` — `POC_RECLAIM` removed in v10.11, see changelog) can qualify alone if every other gate still passes. Applies identically to BUY and SELL. `PIN_BAR` and `ENGULFING` are deliberately excluded from solo eligibility — backtest data shows they're weakest exactly when they co-occur with each other, so letting either fire completely alone isn't supported by the data. `POC_RECLAIM` still counts toward the 2-of-5 pattern requirement below, it just can't fire alone anymore — trades where it fired solo ran 39.3% WR (10 SL / 61 trades) vs. 72.7% WR (5 SL / 154 trades) without it. Change the list in `config.js` (not here) if you want to test a different set — re-run `node backtest.js` before trusting live results against any change.

---

## Expected Signal Frequency

There is no hardcoded frequency table here anymore. Earlier versions of
this README pinned specific hardcoded numbers (signals/week, per-pair win
rates) to the README text — which is exactly the kind of number that goes
stale or misleading the moment the underlying code changes, and v10.0
changed the underlying code substantially (new timeframe, new vote logic,
removed overfit filters).

**Generate a current, honest number yourself:**

```bash
node backtest.js                    # all 20 symbols, config.BACKTEST_DAYS
```

The report (`backtest-report.txt`) prints signals/week, win rate, no-loss
rate, profit factor, and a full gate-by-gate funnel — read the whole thing,
not just the top line. If a change to `config.js` makes the top-line
numbers look better, check the funnel diagnostics before trusting it: a
smaller sample size or a single lucky stretch can do that too.

---

## Entry Logic (Step-by-Step)

This mirrors `runStrategy()` in `strategy.js`, which calls the shared
functions in `core.js` — the backtest replays the identical sequence.

> **v10.14 note:** this walkthrough's STEP numbers used to drift out of
> sync with the actual code every time a gate got added or moved —
> STEP 1 was still describing the pre-v10.10 3-timeframe fetch, and by
> v10.12/v10.13 the POC gates were labeled "STEP 6a/6b" against a "STEP 6"
> that didn't exist in the code (the real confluence check was STEP 4).
> Rewritten below to match `strategy.js`'s actual `STEP N` comments
> exactly, line for line — if this ever drifts again, the `grep -n
> "STEP [0-9]" strategy.js` command is the fastest way to check.

```
STEP 1:  Fetch all FIVE timeframes — 1D (config.DAILY_VP_LOOKBACK bars),
         4H, 1H, 30m, and 15m — from KuCoin in parallel.
STEP 2:  Five-timeframe bias vote — each timeframe casts BULLISH/BEARISH/
         NEUTRAL via the same POC+VAH+VAL+Fib50 4-pillar vote
         (core.tfBiasVote). 1D and 4H are optional (null if too little
         history — doesn't crash the scan, just removes a possible vote).
         Resolve direction: need config.MIN_TF_AGREE (3) of these 5 to
         agree (core.resolveDirection). Fewer than 3 agree → D5 stop, no
         entry this scan — state.json still updates with the current bias
         breakdown either way (v10.10 fix, so /status is never more than
         one scan stale).
STEP 3:  1H structure — get the swing/Fib pocket from the 1H bias vote.
           • Volatility/regime check (v10.15, **OFF by default since
             v10.15.1** — a confirmed backtest regression, see changelog):
             when enabled, current 1H ATR ranked against this symbol's own
             trailing config.VOLATILITY_LOOKBACK_BARS (200) — below
             config.VOLATILITY_MIN_PCTL (5) or above
             config.VOLATILITY_MAX_PCTL (95) → skip
             (`VOLATILITY_REGIME_GATED`). Per-symbol percentile, not a
             fixed number — a quiet day for BTC and a quiet day for a
             small-cap alt aren't the same absolute ATR.
           • Price broke the 1H swing entirely → structural remap alert, stop.
           • Price already beyond 1H Fib 88.6% → D4 over-extended, stop.
           • Price not within ATR×config.NEAR_ZONE_ATR_MULT of the zone
             → skip (`NOT_NEAR_ZONE`, v10.15.8 — see changelog). This is
             the single most common "nothing happened" case on any given
             scan (a symbol can legitimately trend for hours without
             retracing into its Fib pocket) — through v10.15.7 this was
             silent (no diag entry, no state.json update at all), which
             made a perfectly healthy, actively-scanned symbol look
             identical to a genuinely broken one in `/status`. Now logs
             and updates state like every other gate.
STEP 4:  1H Confluence Check — does the 60–80% Fib pocket overlap 1H POC,
         VAH, or VAL? Score >= 1 (within ATR×config.CONFLUENCE_ATR_MULT)
         required for VAH/VAL; POC entries need score >= 2 (tight
         alignment — reverted back from score >= 1 in v10.11 once the
         720-day backtest confirmed POC's win rate had degraded at the
         looser threshold; see changelog). No confluence → stop.
           • POC / 1H-confirm gate (v10.12): if the pivot is POC AND 1H
             is NOT one of the 3+ agreeing timeframes, stop
             (`POC_NO1H_GATED`). Toggle: `config.POC_REQUIRE_1H_CONFIRM`.
           • POC prominence gate (v10.13, relocated here in v10.14 — see
             note below): if the pivot is POC and its volume peak doesn't
             clearly beat neighboring price rows (prominenceRatio < 1.5),
             stop (`POC_PROMINENCE_GATED`). Toggle:
             `config.POC_PROMINENCE_REQUIRE_DECISIVE`.
STEP 5:  4H Zone Cross-Check ("HTF" in the diag log / field names means
         4H specifically, not "any higher timeframe" — renamed the field
         itself to `htf4hAligned` in v10.14 since this was a fair point of
         confusion) — is the 1H entry price near a 4H structural level
         (POC/VAH/VAL/Fib50%, tolerance ATR×config.HTFZONE_ATR_MULT, same
         both directions)? No → D6 block, stop.
STEP 6:  Zone Invalidation — did the 1H close THROUGH the zone by more
         than ATR×config.ZONE_INVALIDATION_ATR_MULT? Yes → discard zone, stop.
STEP 7:  Signal Cooldown — signal fired this direction in the last
         config.SIGNAL_COOLDOWN_BARS × 1H bars? Yes → suppress, stop.
STEP 8:  15m Trigger — check the last closed 15m candle inside the 1H
         zone for config.REJECTION_MIN_PATTERNS (2) of the 5 available
         patterns (POC_RECLAIM, VAH_VAL_RECLAIM, PIN_BAR, ENGULFING,
         CLOSE_REJECTION) — **there are 5 patterns checked, not 2; "2" is
         how many of those 5 must show up on the trigger candle** (or one
         solo-eligible pattern alone — currently VAH_VAL_RECLAIM or
         CLOSE_REJECTION; see config.SOLO_ELIGIBLE_PATTERNS). Absorption
         veto active → stop. Fewer than required AND no solo-eligible
         pattern alone → wait, no signal yet (`PATTERNS_N_OF_2` in the
         diag log — N is how many of the 5 actually fired, not a total
         pattern count).
STEP 9:  Calculate SL / TP (v10.5: two real targets, not three — see below)
         Entry: best 1H Fib/POC/VAH/VAL confluence level
         SL:    1H swing wick ± config.SL_ATR_MULT × ATR (or ±
                SL_ATR_MULT_MATRIX's per-pivot override — v10.7, off by
                default, untested)
         TP1:   max(50% Fib, entry + config.TP1_RR_FLOOR R) — closes 50%
                of position, moves remaining SL to entry (breakeven)
         TP2:   1H VAH (BUY) / VAL (SELL) — the runner's target for the
                other 50%, must clear TP1 by ≥ config.TP2_MIN_EXTENSION_RR
                or the setup is skipped (this floor is why TP2 is actually
                reachable now — see the v10.5 note under Signal Taxonomy above)
STEP 10: Build and fire the Telegram alert (which TFs agreed, entry/SL/
         TP1/TP2, suggested size). Along the way (not gates, sizing/info
         only):
           • TD Sequential "9" (v10.6) — 1H exhaustion signal agrees with
             direction? Bounded upward size adjustment only, never a gate.
           • POC quality notes (v10.8/v10.9, POC pivot only) — migration
             (as of v10.13: PENALTY when it confirms trade direction — the
             original v10.8 theory had this backwards, see changelog),
             naked-POC alignment (unconfirmed either way — no trades with
             this factor present in either backtest window reviewed so
             far), and multi-timeframe POC alignment (v10.15 NEW — does
             1H POC also line up with 4H and/or 1D POC? Also genuinely
             untested — see changelog). All three size-only, not gates.
             Prominence is NOT re-checked here — it's already a gate back
             in STEP 4.
           • Vote-strength sizing (v10.15, **OFF by default since
             v10.15.1**) — when enabled, 3-of-5/4-of-5/5-of-5 tallies size
             at 0.70x/0.85x/1.0x respectively (config.VOTE_STRENGTH_MULT).
             Reverted to off after a confirmed backtest regression: 87% of
             real signals turned out to be 3-of-5, so this was discounting
             almost every trade by 30%, not an occasional weak one — see
             changelog for the exact isolated-test numbers.
         Save state.json + signals.log.json (newest-first as of v10.9)
         + open-positions.json (v10.14 — see below).

Separately, at the very START of every scan (before STEP 1 for any
symbol), position-tracker.js checks every currently-open position against
real KuCoin candle history and logs an exit if one closed — see
"Live Position Tracking" below for the full mechanism.
```

---

## Live Position Tracking (v10.14)

Through v10.13, this bot was alert-only: it told you a signal fired, and
that was the end of its involvement. Nothing ever checked what happened
next, so the equity curve in the weekly summary was always empty — a
known, documented gap, not a silent bug (see the v10.13.1 changelog entry
if you want the exact history of that gap being flagged).

**`position-tracker.js` closes that gap, with one hard constraint kept
throughout: no dedicated server, no new hosting cost.** It doesn't poll
continuously — it runs once at the very start of every existing 15-min
scan (`mvs-scan.yml` already invokes `strategy.js` on that cadence;
`checkOpenPositions()` is just called first, before any new-signal
scanning). Zero new infrastructure, zero new GitHub Actions workflow.

How it stays accurate on a 15-minute cadence instead of continuous
polling: for every open position, it re-fetches **all** 15m candles from
that position's entry time up to now (KuCoin's per-request limit is 1500
candles — comfortably more than the ~800 a full `MAX_HOLD_1H_BARS` hold
needs) and replays them one-by-one through `core.js`'s
`evaluateOpenTrade()` — the exact same function `backtest.js` uses for
simulation. So even on a 15-minute check-in, it isn't just looking at the
current price; it's replaying the full candle-by-candle history since
entry, so a SL/TP1/TP2 touch on any candle between two scans is still
caught, in the correct order, using the same high/low-based hit logic the
backtest already trusts. This is also why `evaluateOpenTrade()` was
extracted out of `backtest.js` and into `core.js` in this same pass —
one function, shared, instead of two copies that could quietly drift
apart the way other logic in this repo has before.

**Stateless by design.** `open-positions.json` stores only the ORIGINAL,
unmutated trade parameters (entry/SL/TP1/TP2/direction/entry time) — it
never persists which candles have already been checked, or whether TP1
has already banked. Every run clones a fresh copy of those original
parameters and replays from entry time forward. This costs a bit of
redundant computation each cycle (re-checking candles that were already
checked last run) but buys real robustness: there's no "the tracker's own
persisted state quietly drifted from what the candles actually say"
failure mode, because there is no persisted intermediate state to drift.

**What it does and doesn't do:**
- Does: determine whether your declared SL/TP1/TP2 would have been hit,
  log the outcome (result, exit price, R, hours held) back onto the
  *original* `signals.log.json` entry for that signal (matched by symbol
  + entry time — not a new row, the same row the alert used), update
  `state.json`, and send a Telegram notification when a position closes.
- Does NOT place, modify, or cancel any order on KuCoin or any exchange.
  It has no execution capability at all — it only tells you, after the
  fact, what would have happened if you took the trade at the alerted
  levels. You still decide your own entry and manage your own order.
- One open position per symbol is the model tracked (matches
  `state.json`'s existing one-entry-per-symbol shape). If a fresh signal
  would otherwise fire for a symbol that already has a tracked position
  open, it's skipped (`POSITION_ALREADY_OPEN` in the diag log) rather
  than silently overwritten — rare in practice given
  `SIGNAL_COOLDOWN_BARS`, but possible with an opposite-direction signal.

**Commands:** `/positions` now shows real tracked state (🟢 OPEN with
entry time, or the last closed result) instead of just "last active
signal." `/status` is unaffected for still-open positions; once a
position closes, its `state.json` entry gets `signal: 'CLOSED_<result>'`
plus the exit fields.

**New file:** `open-positions.json` — created automatically the first
time a signal fires after v10.14 is deployed; starts as `{}`.



Run it yourself — numbers below are illustrative of *how to read the
report*, not a performance claim:

```bash
node backtest.js                    # all 20 symbols, config.BACKTEST_DAYS (360)
node backtest.js SOL-USDT 180       # single symbol, custom window
```

`backtest-report.txt` gives you, in order: total signals + signals/week,
win rate, no-real-loss rate (explicitly labeled as different from win
rate), profit factor, outcome breakdown (TP1-reached/TP2-reached/SL/BE/
timeout counts — see the "Active Trade Management" table above for what
each means), a $ P&L simulation, a timeframe-vote-agreement breakdown (2/3
vs 3/3), per-symbol and per-direction stats, and — most important —
**funnel diagnostics per symbol** showing exactly how many scan ticks
survived each gate. If a config change makes the headline win rate go up,
check whether the trade count also collapsed; a strategy that fires twice
in 360 days at 100% WR has told you almost nothing about its real edge.

**Before you trust a number:** run the backtest over a window you have NOT
already used to tune `config.js`. Tuning filters until a specific window
looks good and then reporting that same window's stats is the exact
mechanism that produced the misleading "90.7%" badge this README used to
have.

### Reference snapshot (v10.6, 2026-07-04 — a dated historical record, not a live performance guarantee)

> **⚠️ This snapshot predates v10.7 through v10.12.** It does not
> reflect `SL_ATR_MULT_MATRIX` (still off by default, untested), the
> three POC-quality factors from v10.8 (live by default as of v10.9),
> the 5-timeframe/3-of-5 vote from v10.10 (was 3-timeframe/2-of-3 here),
> the `MIN_CONFLUENCE_POC` revert and `POC_RECLAIM` solo-trigger removal
> from v10.11, or the POC/no-1H-confirm hard gate from v10.12 — the
> single biggest frequency-cutting change made so far, since that
> segment was 68% of trades in the report that flagged it. **Run
> `node backtest.js` and replace this table** — the numbers below are a
> dated historical record of a meaningfully looser ruleset, not a
> current performance claim.

Two overlapping windows, run back to back on the same ruleset. Kept here
because consistency *between* windows is more informative than either
number alone — if a future config change makes one window look great and
the other looks worse, that's the tuning-to-one-window trap this repo has
been actively avoiding since v10.0.

| Metric | 360 days | 720 days |
|---|---|---|
| Signals fired | 96 (~1.85/wk) | 188 (~1.82/wk) |
| Closed trades | 95 | 187 |
| Win rate | 60.0% (57W/38L) | 62.0% (116W/71L) |
| No-real-loss rate | 88.4% | 89.8% |
| Profit factor | 7.03 | 8.47 |
| Total R | 61.55R | 128.54R |
| Avg win / avg loss | +1.26R / -0.27R | +1.26R / -0.24R |
| Avg hold time | 33h | 33h |
| SL hits | 9 (100% POC pivot) | 15 (100% POC pivot) |
| $1,000 → | $1,964.52 (+96.5%) | $4,055.63 (+305.6%) |
| Max drawdown | 1.9% | 2.3% |
| 2-of-3 vs 3-of-3 vote split | 92 / 4 | 176 / 12 |

Every single SL in both windows is **POC pivot** — that part holds
exactly. Most also lack 1H confirmation (9 of 9 in the 360-day window,
12 of 15 in the 720-day window) — the segment `RISK_TIER_MATRIX` already
sizes down (see `core.js` `computeRiskMultiplier()`). The 720-day window
also shows 3 SLs where 1H *did* confirm — a reminder that even the
strongest segment (76.1% WR overall in the 720-day confidence-tier
breakdown) has a real, nonzero loss rate, not a guarantee. VAH and VAL
pivots carried zero SLs in either window (n=4 and n=8 in the 360-day
run — small samples, watch this rather than assume it holds forever).
Top 6 by total R differs somewhat between windows (360-day: AVAX, DOGE,
ETH, LINK, DOT, BTC — 720-day: ETH, AVAX, BTC, DOGE, POL, LTC); only
**AVAX, BTC, DOGE, ETH** appear in the top 6 of both. This is a snapshot
of one point in time on one ruleset — it will go
stale the moment `config.js` changes again. Re-run `node backtest.js` and
replace this table rather than trust it past its date.

### Reference snapshot (v10.10, 2026-07-07 — dated, and now itself superseded by v10.11/v10.12)

> **⚠️ Same caveat as above, one version later.** These three runs were
> on the 5-timeframe/3-of-5 vote (v10.10) but BEFORE the `MIN_CONFLUENCE_POC`
> revert, the `POC_RECLAIM` solo-trigger removal, and the POC/no-1H-confirm
> gate (all v10.11/v10.12). Kept here because the 720-day POC-pivot numbers
> in this exact run are the direct evidence those later changes were made
> from — not because these are today's numbers. Expect the next backtest to
> show materially fewer signals and a cleaner POC-pivot segment.

| Metric | 90 days | 360 days | 720 days |
|---|---|---|---|
| Signals fired | 9 (~0.47/wk) | 126 (~2.39/wk) | 291 (~2.80/wk) |
| Closed trades | 6 | 123 | 288 |
| Win rate | 16.7% (1W/5L) | 63.4% (78W/45L) | 61.1% (176W/112L) |
| No-real-loss rate | 50.0% | 91.1% | 85.8% |
| Profit factor | 0.10 | 9.05 | 6.44 |
| Total R | -2.70R | 86.41R | 188.38R |
| Avg win / avg loss | +0.30R / -0.60R | +1.25R / -0.24R | +1.27R / -0.31R |
| $1,000 → | $975.19 (-2.5%) | $2,553.11 (+155.3%) | $7,551.47 (+655.1%) |
| Max drawdown | 2.5% | 1.5% | 4.5% |
| POC pivot SLs (of total) | 3 of 3 | not broken out separately this run | 23 of 30 (77%) |

The 90-day window is 6 closed trades — not remotely enough to draw a
conclusion from on its own, but it's also not nothing: it's the most
recent quarter, and it's meaningfully worse than the two longer windows
that contain it. Could be regime (a choppier recent market genuinely
suits this system less), could be noise, could be some of both — worth
watching the next few weeks of live results rather than either dismissing
it or overreacting to it. The 720-day POC-pivot number (23 of 30 total
SLs) is the evidence behind the v10.11/v10.12 changes described above.

### Reference snapshot (v10.13, 2026-07-07 — CONFIRMED, current code)

This is the first backtest run against the actual deployed v10.13 code
(`MIN_CONFLUENCE_POC` reverted to 2, `POC_RECLAIM` off solo-trigger,
POC/no-1H-confirm gate, POC-prominence gate, POC-migration direction
fixed) — not a projection, an actual run. 360-day window only (no fresh
90/720-day runs yet).

| Metric | 360 days |
|---|---|
| Signals fired | 48 (~0.89/wk) |
| Closed trades | 46 (2 still open) |
| Win rate | 82.6% (38W / 8L) |
| No-real-loss rate | 97.8% (45 no-loss / 1 real SL, excl. 7 BE scratches) |
| Profit factor | 48.97 |
| Total R | 47.97R |
| Avg win / avg loss | +1.29R / -0.13R |
| $1,000 → | $1,872.48 (+87.2%) |
| Max drawdown | 0.9% |
| POC pivot | 14 trades, 78.6% WR, 1 SL |
| VAH pivot | 21 trades, 90.5% WR, 0 SL |
| VAL pivot | 11 trades, 72.7% WR, 0 SL |

Frequency (~0.89/wk) sits below the original 2-3/week target — this is
the direct, expected cost of stacking four quality gates in one session
(v10.11's two changes plus v10.12's and v10.13's gates) on top of each
other without re-checking in between. Only 1 real SL across 46 closed
trades either means the gates are doing exactly their job, or that a
0.89/wk sample is still too thin to fully trust yet, or (most likely)
some of both — worth confirming against a fresh 90-day and 720-day run
before treating 82.6% WR as the new normal. If frequency needs to come
back up toward 2-3/week, the honest levers are the ones documented at
each gate above (`POC_REQUIRE_1H_CONFIRM`, `POC_PROMINENCE_REQUIRE_DECISIVE`,
`MIN_CONFLUENCE_POC`) — not a new gate, one of the existing ones dialed
back with a fresh backtest to confirm the trade-off.

---

## Why MVS Works (and where its limits are)

1. **Five-Timeframe Confirmation (v10.10)** — 1D + 4H macro bias, 1H structure, 30m mid-rung bias, 15m trigger, each casting an independent POC+VAH+VAL+Fib50 vote. 3-of-5 must agree before anything is even considered.
2. **4H Zone Cross-Check** — The 1H entry must also sit near an actual 4H structural level. Two independent timeframes pointing to the same price is real confluence, not coincidence — but it is still not certainty.
3. **Full Value Area (POC + VAH + VAL)** — Both supply (VAH) and demand (VAL) walls are tracked, symmetrically for BUY and SELL.
4. **ATR-Relative Confluence** — Tolerance scales with current volatility instead of a fixed percentage that goes stale as volatility regimes change.
5. **60–80% Fib Pocket** — Treats the entry zone as a price range, not two lines — models the retracement zone between 61.8% and 78.6% rather than a single trigger price.
6. **2-of-5 Rejection Rule on the 15m trigger** — Requires multiple forms of confirmation on the timeframe closest to the actual entry, not a single pattern match.
7. **Symmetric rules, every symbol and direction** — No per-symbol or per-direction filter overrides. This very likely means the backtest numbers are somewhat *less* flattering than prior versions' — that's the honest tradeoff for a ruleset less likely to be curve-fit to one historical window.
8. **Zero lagging indicators** — no EMA, no moving averages. Every input is raw price/volume structure.

**What this strategy does NOT do:** predict the future, eliminate variance, or protect you from a string of losses. Volume-profile mean-reversion is a real, studied tendency in liquid markets — it is also, like every trading approach, wrong often enough that risk management (position sizing, stop-losses you actually honor, not risking capital you need) matters more to your outcome than any single filter tweak in this repo.

---

## Order-Execution Module — Bybit Live Trading (BUILT & LIVE)

**Status: this module is built, tested, and actively executing real trades.** `strategy.js` now calls `execution/execute-signal.js` after every fired signal, which places real orders on Bybit (USDT-M perpetuals) via `execution/bybit-client.js`. `execution/watcher.js` runs continuously on a phone (via Termux — see "Always-On Execution" below) to catch signals and execute them, since Bybit blocks GitHub Actions' cloud IP ranges outright (see Known Issues below).

The section below is kept as-is from the original planning phase — it's a useful record of the design reasoning, and every phase in it is now complete. See "Current Status & Known Issues" at the end of this section for what's actually true today, and "Kill Switch — Security Model" / "Always-On Execution" further down for the operational details.

### Why this is a separate, deliberate phase (not a quick bolt-on)

Signal generation being wrong costs nothing but a bad alert. Order execution being wrong costs real money — a bad symbol string, a sign error on quantity, a stale price, a retried duplicate order, or a crashed process mid-position can all lose capital in ways a signal-only bot never could. So this module gets built and tested to a higher bar than everything else in this repo, in stages, with paper/testnet trading proven first.

### Phase 0 — Decisions made
- [x] **Exchange:** Bybit (not KuCoin — chosen for Ghana accessibility and USDT-M perpetual support).
- [x] **Product type:** USDT-M perpetual futures, One-Way position mode.
- [x] **Position sizing:** fixed $1 margin per trade, leverage ceiling 20x with automatic cap-down (`execution/leverage.js`) when a signal's technical SL is wider than the leverage's liquidation buffer allows.
- [x] **Circuit breaker:** `MAX_CONCURRENT_TRADES = 3` in `execution/execute-signal.js`, plus the kill switch (see below) for a manual stop.

### Phase 1 — Read-only account wiring
- [x] Authenticated (HMAC-signed) Bybit v5 API calls — `execution/bybit-client.js`.
- [x] Verified via `execution/test-auth.js` (wallet balance + open positions, read-only, no orders touched).
- [x] `execution/check-status.js` and `execution/check-telegram.js` — manual verification tools, run anytime from Termux.

### Phase 2 — Testnet / paper execution
- [ ] **Skipped, by explicit informed decision** — went straight to live with the $3 balance treated as disposable test capital. Documented risk tradeoff, not an oversight (see "Current Status & Known Issues" below).

### Phase 3 — Live execution, small size, manual kill-switch
- [x] Real Bybit API key, **Withdrawal permission disabled at the key level**.
- [x] $1 margin per trade, leverage auto-capped per trade (never manually tuned per-trade in the moment).
- [x] `/pause` and `/resume` Telegram commands — instant kill switch, no code deploy needed (see "Kill Switch — Security Model" below).
- [x] Every execution attempt logged: signal caught → leverage/sizing computed → order sent → result (success or specific failure reason) — see `execution/logs/watcher-*.log`.

### Phase 4 — Full exit management
- [x] Real stop-loss and take-profit attached directly on the order at entry time (`execution/bybit-client.js` → `placeOrder`) — not just simulated tracking.
- [x] Handles real-world failure modes as they've actually occurred: wrong position mode (fixed), insufficient margin (fails safely, logs, moves on), credential/session issues (documented in Known Issues below).

### Explicitly out of scope for now
- No multi-exchange routing or smart order routing.
- No leverage beyond whatever's decided in Phase 0 — this is not the place to also decide "and let's add leverage" mid-build.
- No automated position-size scaling based on recent win streaks (that's a way to blow up an account, not a feature).

**When ready to start:** say so, and we'll begin at Phase 0 — the decisions above need answers before any code gets written, since they shape everything downstream (which exchange's SDK/signing scheme, spot vs futures order types, etc.). *(Historical note: this line is preserved from the original planning doc — Phase 0 is long since decided, see above.)*

### Current Status & Known Issues (for future reference)

As of the most recent live signals: **4 real signals processed, 1 stopped out (SL), 1 execution skipped on insufficient margin** — small sample, genuinely encouraging start. Issues hit and resolved along the way, kept here so they're not re-debugged from scratch later:

- **Error 10001 "position idx not match position mode"** — account was in Hedge Mode, orders assumed One-Way. Fixed once via `execution/set-position-mode.js` (switches the whole USDT category to One-Way in one call). Also fixed permanently in code: `bybit-client.js`'s `placeOrder` now sends `positionIdx: 0` explicitly.
- **Error 110012 "not enough for new leverage"** — not a bug, a real balance/margin constraint. At very low account balances (~$1 available), there's no buffer for fees/funding, and orders fail cleanly (logged, no crash). Solved by keeping enough headroom in Unified Trading, not by any code change.
- **Credentials not loading in a fresh Termux session** — `export`-ing variables only lasts for that terminal session; closing Termux clears them. Fixed by sourcing `execution/.env.sh` from both `~/.bashrc` and `~/.profile` (Termux inconsistently uses one or the other depending on how it's launched), so credentials auto-load on every new session.
- **Watcher process dying unexpectedly** — despite wake-lock + battery-unrestricted + Termux:Boot, the background watcher has needed manual restarting more than once in practice. Not fully solved — see "Always-On Execution" below for the current mitigation (habit of checking `pgrep` regularly), since phone-based background processes are inherently less bulletproof than a dedicated server.
- **Entry price vs. live fill price** — signals show a technical trigger price; live execution uses **Market orders** (confirmed working well, kept deliberately — see commit history/chat for the full reasoning), so real fills happen at whatever price the market is at when the watcher catches the signal (up to ~60s after the signal fires), not the exact alert price. This is expected slippage, not a bug.
- **(2026-08-14, v10.18/v10.19) Three real live-money bugs found via production logs and fixed** — full detail in the changelog above, summarized here since this section is the "current status" reference: (1) `watcher.js` could fail to pull new signals forever, silently, after one local/remote file conflict — root cause of one real missed trade, now self-heals; (2) a case-sensitivity bug made `protect.js` force-close the Telegram-facing signal-side display for every genuinely-open position, every cycle — real trades/protection were never affected, just that display; (3) the bot's own trade ledger (`our-positions.json`, what `MAX_CONCURRENT_TRADES` actually reads) had no way to un-stick an entry that failed its exact-match reconciliation — confirmed stuck for 12+ hours straight on one real trade — now self-heals with a bounded 5-minute fallback. Confirmed live afterward: a fresh signal (POL-USDT) was caught and auto-executed correctly, and `check-status.js`'s ledger count matched reality for the first time in this debugging session.
- **(v10.32) Requested assessment: does the backtest reflect the live system, and what would improve R:R/win rate/frequency without changing the strategy's character.** Answer confirmed three real, quantifiable gaps and fixed what was safely fixable without touching the (working, historically-tuned) signal-detection logic itself. **(1) Live sizing never used the confidence weighting it already computes.** strategy.js has computed a per-signal `riskMult` (pivot/pattern/TD9 confidence, via core.js `computeRiskMultiplier`/`computePOCQualityMultiplier`) since v10.8/v10.9 and shown it in the Telegram alert as "Suggested size: X% of normal" — but `execute-signal.js` never read it; every trade executed at full $1.5 margin regardless. backtest.js's $ P&L simulation DOES apply this multiplier, so this was also a live/backtest fidelity gap, not just a missed optimization. Wired `riskMult` through `watcher.js` → `execute-signal.js`, scaling margin (and therefore notional/qty/fee-adjusted netRR) by it, with a defensive [0.1, 1.0] clamp independent of core.js's own clamp for any malformed/older-format signal record. Costs zero trade frequency — every signal still fires and executes, just sized by its own already-computed, already-vetted confidence. **Deliberately did NOT enable `VOTE_STRENGTH_SIZE_ENABLED`** despite a fresh backtest's vote-tally win-rate split (78.9% at 3-of-5 vs 100% at 4/5-of-5) looking like an obvious case for it — found on closer reading of this file's own v10.15.1 entry that this exact change was already tried and explicitly reverted: it cut simulated return roughly in half (confirmed on an isolated 47-trade backtest) because 3-of-5 tallies are 87% of all real signals, so discounting them by 30% just shrinks the vast majority of positive-EV trades rather than removing a genuinely bad segment. Recommending it without having read that history would have reintroduced an already-disproven regression. **(2) Backtest's $ P&L simulation had zero exchange fees.** Added a second, separate "LIVE-EQUIVALENT $ SIMULATION" section to backtest.js's report — same closed trades, same rr/riskMult, but run through the actual `execution/leverage.js`/`execution/fee-estimate.js` math live itself uses (fixed non-compounding $1.5 margin, real 0.055%×2 taker fee), instead of the existing GROWTH-oriented $1000/1.5%-risk/compounding/no-fees simulation, which is now clearly labeled as NOT representative of what this account's real trades did or will do. New config.js `LIVE_STARTING_BALANCE_ILLUSTRATIVE` controls only the reported return % (live sizing is fixed, not equity-scaled, so it doesn't change any individual trade's $ P&L). **(3) Signals/SL/TP levels are computed on KuCoin SPOT candles; execution happens on Bybit LINEAR PERPETUAL FUTURES** — confirmed via config.js `BASE_URL` and bybit-client.js's `category:'linear'` — a real, previously-unmeasured cross-venue/cross-instrument-type basis risk, most relevant for lower-liquidity alts. The existing staleness checks (`SIGNAL_STALE_PAST_SL`/`SIGNAL_STALE_PRICE_MOVED`) already catch severe cases functionally, but nothing measured typical basis size. Rather than restructure the proven, months-tuned signal engine onto a different data source (high risk, uncertain payoff), added plain observability: `execute-signal.js` now logs and records the KuCoin-theoretical-vs-Bybit-live basis % on every execution, turning this from a theoretical concern into reviewable data. **Also added `config.js` `TP2_MIN_EXTENSION_RR_MATRIX`** (OFF by default, mirrors the existing `SL_ATR_MULT_MATRIX` pattern exactly) — DOT-USDT and TRX-USDT both show real trigger activity in the funnel diagnostics but zero opened trades, 100% dying at the `tp2RangeOk` gate; this is a testable hypothesis (0.15 vs the global 0.25, explicitly an untested first guess, not a tuned value) for the user to A/B via `node backtest.js`, not a live change. **Scheduling**: confirmed via live logs that v10.31's phase offset alone couldn't fully eliminate mvs-scan.yml's collision — a ~4.5 min typical run + the 5 min duplicate-guard needs ~9.5 min of separation, but two triggers in a 15-min cycle can never be more than 7.5 min apart. Chose to reduce the native backup's frequency to once/hour (still at :07) rather than shrink the guard (weakens real double-write protection) or speed up the scan pipeline (real engineering effort, unjustified risk to a live 20-symbol pipeline for a cosmetic gain) — cuts collision exposure 75% for a bounded, deliberately-accepted cost: slower fallback only if cron-job.org itself ever fails, which has never actually happened in this system's history (unlike the Termux watcher, which has, repeatedly, and whose detection via the heartbeat-check step is completely unaffected by this change since that step runs on every trigger from either source). Left `mvs-commands.yml`'s schedule untouched — its v10.31 offset already fully avoids landing on a primary-cadence mark (3 is never a multiple of 5), and there's no log evidence of a residual issue there the way there was for scan.yml.**
- **(v10.31) Confirmed from live run logs: mvs-scan.yml's GitHub-native backup schedule (`*/15 * * * *`) was landing on the exact same minute as cron-job.org's primary ping often enough to trip the duplicate-run guard regularly — checkout/Node-setup/npm-install still ran and got thrown away every time (no $ cost, this repo has unlimited free Actions minutes on a public repo, but still pointless work). Root cause: cron-job.org's simplest "every 15 min" preset lands on the same four standard marks (:00/:15/:30/:45) that `*/15 * * * *` does. Offset to `7,22,37,52 * * * *` — the midpoint of each 15-min window — so the backup trigger no longer competes with the primary for the same instant, and as a side benefit now checks a different point in each window instead of re-checking the exact instant the primary already checks. **Found and fixed the same, worse-in-practice issue in `mvs-commands.yml`** while addressing this: its backup was `*/10 * * * *` against a 5-min primary — since 10 is a multiple of 5, EVERY backup firing landed on a primary mark, not just sometimes. Offset to `3,13,23,33,43,53 * * * *`, which (3 not being a multiple of 5) never lands on a primary mark at all. Neither `mvs-weekly.yml`, `mvs-backtest.yml`, nor `mvs-setup.yml` have this dual-trigger pattern, so none needed a change.**
- **(v10.30) Three fixes from a direct real-money bug report: "signal fired on Telegram but Bybit didn't pick it up," "the R:R is very bad for the SL," and a request to confirm Termux/GitHub Actions is still the right platform.** (1) **Watcher-down blind spot, confirmed real:** the Termux watcher genuinely was not running at all on 2026-09-10 — GitHub Actions kept scanning and alerting Telegram exactly as designed, but nothing on the execution side ever noticed, because the only heartbeat that existed (`execution/heartbeat.json`) is gitignored and lives ONLY on the phone, invisible to anything that isn't physically checking it. `watcher.js` now also pushes a small, git-tracked `execution/remote-heartbeat.json` periodically (`execution/heartbeat-config.js`), and a new `execution/check-remote-heartbeat.js` runs every scan (`mvs-scan.yml`) to Telegram-alert on the ok→stale transition (and again on recovery) — so a dead watcher is caught within one scan-cycle's margin of the staleness threshold, not by manually running `check-status.js` after the fact and placing the trade by hand. (2) **Fee-blind R:R, confirmed structural, not cosmetic:** every alert's R:R has always been a pure price-distance ratio with zero allowance for Bybit's own taker fees (0.055%, confirmed current rate). At a full-size account that's a rounding error; at this account's $1.5 margin/trade, round-trip fees are a fixed dollar cost that can eat a large share of a 1.2R TP1 target — worked example in `execution/fee-estimate.js`: a 0.3%-away SL turns a clean 1.2:1 gross R:R into ~0.6:1 net. New shared module `execution/fee-estimate.js` computes this once; `strategy.js`'s Telegram alert now shows it plainly next to the gross number, and `execute-signal.js` refuses to execute outright (`NET_RR_TOO_LOW_AFTER_FEES`) when it falls below `MIN_NET_RR_AFTER_FEES` (0.6, deliberately permissive — tune in one place, not two, if you want it pickier). (3) **Missing close notification, found while fixing the above:** a normal SL/TP close reconciling in `protect.js`'s `reconcileLedger()` — the ordinary, most-common case — has never once sent a Telegram message, only logged to a console nobody's watching on a phone; every other alert in this file (self-heal, circuit-breaker) already did. Now sends one, with the real Bybit-confirmed PnL, exactly once per close (can't re-fire — `recordClosed()` moves the entry out of `getOpen()`'s results for good). On the platform question: Termux + GitHub Actions is not the constraint here — every bug above was a logic/visibility gap in this codebase, not a platform limitation; a dedicated always-on server would remove the "phone has to stay alive" factor entirely, but wasn't the root cause of any of these three, so wasn't required to fix them.**
- **(v10.29) Found the actual root cause of the ledger wiping itself — and a second, related bug causing the same signal to re-fire for 11+ hours straight.** v10.28 added a defense-in-depth check after the *cause* of the ledger going empty couldn't be pinned down; this time it was found precisely. `position-ledger.js`'s `load()` treated ANY read/parse failure (not just a missing file) the same as "start fresh" and silently returned `[]`. `clearPendingClose()` — called on every reconciliation cycle for every genuinely-open position, the normal case, most cycles — then called `save()` unconditionally, even when nothing needed clearing. Together: any cycle where the file was transiently unreadable (exactly what an interrupted git pull, confirmed happening repeatedly in the watcher log both times this occurred, would cause mid-write) silently fabricated an empty ledger and wrote it straight back, permanently erasing the real one. Fixed both halves: `load()` now only treats a genuinely missing file as "start fresh" — an existing-but-unreadable file throws, and every function (read or write) has an explicit, logged, safety-first fallback (`countOpen`/`isSymbolOpen` fail toward blocking new trades; `getOpen`/`getRecentClosed` fail toward "nothing to reconcile this cycle," safe since no write follows; every write function refuses to write at all rather than save a fabricated empty state). `clearPendingClose`/`markPendingClose` also now skip the write entirely when there's nothing to actually change — closing the main amplifier, a write on literally every healthy cycle for no reason. Separately, confirmed why BTC-USDT re-fired the identical setup roughly a dozen times over 11+ hours (2026-08-31 into 09-01, the user's own words: "worsening with repetitive btc signals"): `open-positions.json` — the file that's supposed to suppress re-alerting a setup that's already open — is written by BOTH GitHub Actions (`strategy.js`, the instant a signal fires) and this phone (`protect.js`, when a position closes), a genuine cross-machine race. `pullLatest()`'s success/failure used to be silently discarded, so a cycle where the pull failed proceeded anyway on a local copy that could already be missing an entry GitHub Actions had just committed; if `syncOrphanedSignals()` then wrote that stale copy back (even just to remove some unrelated, genuinely-closed symbol) and pushed it, it silently carried the missing entry's absence back up to the shared remote — erasing the very marker meant to stop the same setup firing again. `pullLatest()` now returns whether the pull actually succeeded, threaded through `runCycle()` → `runProtectionCycle()` → `syncOrphanedSignals()`, which skips its write-back entirely on a cycle where local data can't be trusted as current. Tested by reproducing the exact confirmed corruption scenario end to end (real open position → file corrupted mid-cycle → `clearPendingClose` called, the normal case → confirmed the real position survives untouched, and is fully intact again the moment the file is readable); confirmed `clearPendingClose` is now a true no-op (zero writes, checked via file mtime) when there's nothing to clear; reproduced the BTC race directly (a signal "open" in `open-positions.json`, a failed-pull cycle → confirmed preserved; a successful-pull cycle → confirmed correctly cleaned up); re-ran the full v10.25–v10.28 regression suite to confirm every prior fix still works correctly alongside these two.
- **(v10.28) Confirmed the local ledger can genuinely diverge from reality — added a defense-in-depth check that no longer trusts it alone.** `execution/our-positions.json` went from correctly showing an open TRXUSDT entry to a fully empty array between two `check-status.js` runs, while the real Bybit position was (and still is) genuinely open the entire time — confirmed directly against live screenshots of the actual position. Traced through `reconcileLedger()` and `watcher.js`'s pull-conflict recovery in detail: neither one actually deletes an entry from the ledger array (they only ever change its `status` field), so the exact mechanism that produced a fully empty array isn't pinned down with certainty — rather than guess at one specific cause and patch only that, this closes the consequence directly regardless of cause. `execute-signal.js` now checks Bybit's own live position list as a second, independent gate right after the local ledger check — if the exchange shows a real open position for that symbol, the trade is refused even if `isSymbolOpen()` said no, and a loud `LEDGER MISMATCH` warning is logged so a recurrence is visible immediately instead of silently risking a duplicate order. A failed exchange check also refuses to execute (stricter than the ledger check, never looser) rather than proceeding on missing information. Verified by reproducing the exact confirmed scenario (empty local ledger, Bybit showing TRXUSDT genuinely open at size=45) and confirming the trade is correctly refused with zero orders placed; verified a genuinely clean symbol with no exposure anywhere still executes normally; re-ran the full v10.25/v10.26/v10.27 regression suite to confirm every prior fix still works correctly with this new gate in front of them.
- **(v10.27) v10.26's new split-exit legs confirmed for real (44/45 TRX, exactly matching the math) — but the TP1 leg filled instantly at ~breakeven, and the exact cause traced to a real 67-minute execution delay.** A TRX-USDT signal fired at 10:45 (theoretical entry 0.3365606, TP1 0.34025) but wasn't actually executed until 11:52 — 67 minutes later, matching git-pull/DNS failures visible in the watcher log for that window. By execution time the real market price had already climbed to 0.3405, past where TP1 was calculated — so the TP1 reduce-only limit order (correctly split as designed, 44 of 89 TRX) was placed BELOW the live price and filled the instant it was submitted, capturing ~nothing. Root cause: every price level (entry sizing, TP1/TP2 targets) was taken from the signal's stale theoretical numbers with no check against what the market was actually doing by execution time — a risk that exists any time there's a meaningful gap between signal generation and execution, not just during a connectivity outage. Fixed in `execute-signal.js`: fetches a live ticker price (`bybit-client.js` gained `getTicker()`) before ever entering, and rejects the trade outright — no entry order placed at all — if (a) price has already blown through the stop-loss, or (b) less than 15% of the original theoretical distance to TP1 remains. Leverage/quantity sizing also switched from the stale theoretical `entryPrice` to this live price, since that's what the real Market order will actually fill near. Verified against the exact real TRX numbers that this specific bad trade is now rejected before entry (not after); verified a fresh, healthy signal still executes normally (no false positive); verified the SL-already-breached and borderline-15%-floor cases separately; re-ran the full v10.25/v10.26 regression suite to confirm the dedup guard and split-exit logic still work correctly with this new gate in front of them.
- **(v10.26) Real trade confirmed the bot never implemented its own advertised exit strategy — fixed.** A live NEAR-USDT trade closed in full the instant TP1 was touched (small profit banked), while price kept climbing well past TP1 toward TP2 — but Bybit showed 0 open positions immediately after, meaning nothing was left running as a runner. Traced to `execute-signal.js`: it only ever read `tp1Price` from the signal — `tp2Price` was silently dropped at TWO call sites (`strategy.js` AND `execution/watcher.js`, the one that actually executes real trades) — and placed a single Market order for the FULL quantity with ONE take-profit at TP1. The Telegram alert has always said "TP1 (exit 50%, move SL to entry)... TP2 (runner, remaining 50%)", and `config.js`'s `PARTIAL_EXIT_PCT=0.5` is exactly what `core.js`'s backtest engine has always assumed when computing this strategy's advertised win-rate/R:R — live execution just never matched either one. Fixed: `execute-signal.js` now splits qty into two legs (matching `PARTIAL_EXIT_PCT`) and places TP1/TP2 as separate reduce-only limit orders (`bybit-client.js` gained `placeReduceOnlyLimit()`) instead of one TP on the entry order. The entry's stop-loss stays attached to the whole position and — confirmed against Bybit's own docs before relying on it ("Once the order is fully or partially filled, the TP/SL order will be placed for the entire position") — automatically keeps protecting whatever quantity remains after TP1 fills, no extra code needed for that part. Falls back cleanly to the old single-TP behavior when a position is too small to legally split into two exchange-minimum order sizes (routine at this account's $1.5 margin for coarser-lot-size symbols like BTC/ETH) — verified with a real too-small-to-split case that it falls back correctly rather than attempting an order Bybit would reject. Also verified the failure-resilience path: if one TP leg fails to place after the entry succeeds, the position is still correctly recorded as open (it genuinely is) with the failure surfaced, not silently lost. **Not included in this fix, deliberately scoped out:** automatically moving the stop-loss to breakeven when TP1 fills — the alert's "move SL to entry" language. The remaining leg is still fully protected by the original stop the whole time, just not as tightly as the ideal breakeven version — a real future enhancement, not a safety gap.
- **(v10.25) Double-execution structural gap found and closed, before it ever fired in production.** `strategy.js` runs on BOTH GitHub Actions (`mvs-scan.yml`, every 15 min) and is what `execution/watcher.js` effectively re-triggers execution for via its own independent poll of `signals.log.json` on Termux — two paths that could both call `executeSignal()` for the same fired signal, with no shared check between them (`watcher.js`'s dedup tracker only remembers signals it personally executed; `executeSignal()`'s only safety check was a total open-trade COUNT, never "is this exact symbol already open"). Safe so far only because Bybit's IP block against GitHub Actions has held — not a guarantee against a large, rotating cloud IP range. Two fixes, tested against mocked execution paths (no live calls) before shipping: (1) `strategy.js` now skips its inline `executeSignal()` call entirely when `process.env.GITHUB_ACTIONS === 'true'` (confirmed via GitHub's own docs: always `true` on every hosted-runner job, exactly the documented use case) — `watcher.js` on Termux is now the sole execution path, matching this repo's own documented Phase 3/4 design intent; (2) `position-ledger.js` gained `isSymbolOpen()`, checked in `execute-signal.js` as a backstop independent of cause — verified end-to-end with mocked Bybit calls that a second `executeSignal()` call for a symbol already in the ledger is rejected (`SYMBOL_ALREADY_OPEN`) before any order is placed, regardless of which two processes triggered it.

---

## Kill Switch — Security Model

`/pause` and `/resume` (see Telegram Commands above) toggle `execution/kill-switch.json`, which `executeSignal()` checks before every single order — see `execution/execute-signal.js`. This raised an obvious question: **could a stranger message the bot and pause/resume trading without the owner's consent?**

No — and this isn't a new safeguard added because of that question, it's already how every command in this bot has worked from the start. The exact mechanism, in `commands.js`:

```js
const chatId = msg && msg.chat && msg.chat.id;
...
if (String(chatId) !== String(config.TELEGRAM_CHAT_ID)) {
  console.log(`  Ignored update ${update.update_id} from chat ${chatId} (not our chat)`);
  continue;
}
```

Every incoming Telegram update carries the `chat.id` of whoever sent it. Before any command — `/pause`, `/resume`, `/scan`, anything — is allowed to run, that `chat.id` is compared against `config.TELEGRAM_CHAT_ID`, the one chat ID the bot's owner set during setup. A message from any other chat is logged as ignored and nothing executes. This isn't a permissions system bolted onto `/pause` specifically — it's the gate every single command already has to pass through, so `/pause`/`/resume` inherit it automatically with zero extra code.

**Practical implication:** the only way someone else could trigger `/pause` is if they had access to the Telegram account tied to `TELEGRAM_CHAT_ID` itself (i.e., your phone/Telegram login) — at which point they could do far more damage through other means (reading your alerts, impersonating you elsewhere) than pausing a bot. Ordinary bot exposure — someone finding the bot's username and messaging it — changes nothing, because their `chat.id` will never match yours.

---

## Always-On Execution — Free, No Server Required

GitHub Actions can't run this (Bybit blocks cloud-provider IP ranges — see the earlier troubleshooting history in this README/chat). AWS/GCP free-tier VMs sit on well-established, widely-blocked datacenter IP ranges, so they're not worth trying. **Oracle Cloud's Always-Free tier is the one exception worth testing rather than ruling out** — it hasn't actually been tested against Bybit yet, and if its IP range turns out to be accepted, it would be a genuinely free, always-on alternative to the phone (no Android battery/Doze/background-data fighting). The plan: once a card is available for Oracle's signup verification (no charge — Always-Free is really free, the card is identity verification only), spin up an Ampere A1 instance and test ONE read-only Bybit API call from it before moving anything real over. Until that test happens, the genuinely-confirmed-working free option is your own phone, on its real mobile/WiFi IP, running continuously in the background — not a terminal window you have to keep open.

### One-time setup (Termux)

1. Install the **Termux:Boot** add-on from **F-Droid** (not the Play Store — Google's Play Store version of Termux doesn't support the boot add-on).
2. In Android's own Settings → Apps → Termux → Battery: set to **"Unrestricted"** / disable battery optimization for Termux specifically. Without this, Android's Doze mode can still freeze the process even with a wake lock held.
3. Create `execution/.env.sh` on your phone (see `execution/.env.sh.example` for the format) with your real Bybit credentials. This file is git-ignored — it never gets committed.
4. Copy `execution/termux-boot-start.sh` to `~/.termux/boot/start-mvs-watcher.sh` on your phone (this is Termux's own boot folder, separate from the cloned repo — copy it there, don't just leave it in the repo folder). Edit the `REPO_PATH` line inside to match wherever you cloned the repo.
5. Make credentials auto-load on every future Termux session (Termux inconsistently uses `.bashrc` or `.profile` depending on launch method, so cover both):
   ```
   echo 'source ~/mvs-bot/execution/.env.sh' >> ~/.bashrc && echo 'source ~/mvs-bot/execution/.env.sh' >> ~/.profile
   ```
6. Run once manually to start it immediately, without waiting for a reboot:
   ```
   bash execution/start-watcher.sh
   ```

From this point on, the watcher restarts automatically every time your phone reboots, and stays alive in the background between reboots via the wake lock — no terminal window needs to stay open, no manual relaunch needed.

### Checking it's alive, and checking on trades

```
pgrep -f "node execution/watcher.js"
```
Returns a process ID if running, nothing if not. Logs land in `execution/logs/watcher-YYYYMMDD.log`.

For a full picture (balance, real Bybit positions labeled bot-vs-manual, kill switch state, recent log lines) in one command: `node execution/check-status.js`. For the signal-generation side specifically (same info as Telegram's `/status`/`/positions`, read locally, no need to open Telegram): `node execution/check-telegram.js`.

### The one recurring task this doesn't remove: the 90-day key expiry

Because the Bybit API key has **no IP restriction** (a deliberate choice — your phone's IP isn't stable enough to whitelist), Bybit auto-expires it after 90 days. This is Bybit's own policy. **Renewal keeps the same key and secret — no code or GitHub secrets need updating:** Bybit app → API → your key → Edit (under IP Address) → select "No IP restriction" again → Submit. That resets the clock another 90 days from that moment.

As of v10.42, you no longer have to track this by memory or calendar alone: the watcher checks the key's real remaining days once a day (via Bybit's own `/v5/user/query-api` endpoint) and sends a Telegram warning automatically once it's within 7 days of expiring, plus an immediate alert if the key is ever read-only. You can also check on demand any time with `node execution/check-api-key.js` — it prints the exact expiry date and days remaining, nothing more (it never prints the key or secret itself).

---

## Deployment

### Quickstart (GitHub Actions — Recommended)

1. Fork or clone this repo to your GitHub account
2. Go to **Settings → Secrets and variables → Actions** and add:
   - `TELEGRAM_BOT_TOKEN` — from [@BotFather](https://t.me/BotFather)
   - `TELEGRAM_CHAT_ID` — from [@userinfobot](https://t.me/userinfobot)
3. Go to **Actions tab** → enable workflows
4. Go to **Actions → MVS Scan → Run workflow** once to bootstrap
5. Send `/health` to your bot in Telegram — you'll get a response within 5 minutes

> The repo must be **public** for unlimited free GitHub Actions minutes. Your secrets are never exposed.

### Local / Termux (Phone or Laptop)

```bash
git clone https://github.com/YOUR_USERNAME/mvs-bot
cd mvs-bot
npm install
# Edit config.js with your TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID
node strategy.js
```

---

## Telegram Commands

| Command | Description |
|---------|-------------|
| `/scan` | Run a fresh scan immediately |
| `/status` | Last saved scan result |
| `/health` | KuCoin API connectivity + last run time |
| `/positions` | Last active signal per symbol |
| `/pairs` | All tracked pairs + backtest stats |
| `/about` | Strategy overview + how to run your own backtest |
| `/signal` | How to read a signal |
| `/source` | GitHub link |
| `/pause` | Stop new live order execution (signals still fire/alert normally) — see security note below |
| `/resume` | Re-enable live order execution |
| `/help` | List all commands |

---

## Keeping the Bot Alive

GitHub automatically disables **all** scheduled workflows in a repo after
60 days with no repository activity (commits) —
[docs](https://docs.github.com/actions/using-workflows/disabling-and-enabling-a-workflow).
`mvs-scan.yml` already commits a fresh `.ping.json` timestamp on every run
(every 15 minutes), which normally keeps the whole repo "active" on its
own — any commit from any workflow resets the 60-day clock for every
scheduled workflow in the repo, not just the one that made it.

`keepalive.yml` is a second, fully independent safety net: it commits a
tiny heartbeat file once a day on its own separate schedule, regardless of
whether the scan workflows are healthy. If `mvs-scan.yml`'s two triggers
(cron-job.org's external ping and GitHub's own native schedule) ever
somehow both stopped firing for an extended stretch, this keeps the repo
active anyway, so the underlying workflows never get caught in the
auto-disable trap in the first place. You don't need to open the repo or
do anything for this to work.

If you ever DO see a workflow show as disabled (Actions tab → workflow
name → banner saying it's disabled), a manual **Run workflow** click
re-enables it immediately — this only happens after a genuine 60-day gap
with all triggers failing, which `keepalive.yml` is specifically here to
prevent.

---

## Log File Ordering

As of v10.9, `signals.log.json`, `diag.log.json`, and `equity-curve.json`
are all written **newest-first** — the most recent entry is at index 0 /
the top of the file, not the bottom. Requested so you don't have to
scroll through months of history to see what the bot just did.

If you're writing your own tooling against these files, don't assume
chronological (oldest-first) order — `weekly-summary.js`'s equity-curve
math explicitly re-sorts by timestamp internally for exactly this reason
rather than trusting the stored order, which is the safer pattern if you
add your own reader. `backtest-report.json` is **not** affected — it's a
complete, freshly-regenerated report each run (not an incrementally
growing log), and reads better as a chronological trade-by-trade replay,
so it stays oldest-first.

---

## File Structure

```
mvs-bot/
├── package.json            # Node.js dependencies
├── config.js               # All settings (tokens, symbols, parameters) — single source of truth
├── core.js                 # Shared decision logic — used by BOTH strategy.js and backtest.js
├── strategy.js             # Live runner — fetches KuCoin data, calls core.js, sends Telegram alerts
├── commands.js             # Telegram command handler (/scan /status /health etc.)
├── weekly-summary.js       # Weekly digest — reads signals.log.json, sends to Telegram
├── README.md               # This file
├── backtest.js             # Historical simulator — same core.js logic, configurable days (default 360)
│
├── .github/
│   └── workflows/
│       ├── mvs-scan.yml        # Runs strategy.js every 15 min (own lock)
│       ├── mvs-commands.yml    # Polls Telegram commands every 2 min (own lock)
│       ├── mvs-backtest.yml    # On-demand backtester workflow
│       ├── mvs-setup.yml       # Manual-only — configures Telegram bot profile/commands
│       ├── mvs-weekly.yml      # Sends weekly summary every Monday 07:00 UTC (own lock)
│       └── keepalive.yml       # Daily heartbeat commit — prevents GitHub's 60-day
│                                #   scheduled-workflow auto-disable (see "Keeping the
│                                #   Bot Alive" above)
│
└── (auto-generated at runtime)
    ├── state.json          # Last scan result per symbol + signal cooldown state
    ├── signals.log.json    # Rolling log of last 500 signals, NEWEST-FIRST (v10.9)
    ├── diag.log.json       # Per-bar diagnostic log, NEWEST-FIRST (v10.9)
    ├── equity-curve.json   # Weekly equity snapshots, NEWEST-FIRST (v10.9) — not yet
    │                        #   populated live; see weekly-summary.js HONESTY NOTE
    ├── tg-offset.json      # Telegram update offset (prevents duplicate command processing)
    ├── .ping.json          # Timestamp touched every scan (keeps repo "active")
    └── .github/keepalive/  # Heartbeat file touched daily by keepalive.yml
```

---

## Troubleshooting

| Problem | Likely Cause | Fix |
|---------|-------------|-----|
| No signals after several days | Confluence or 3-of-5 vote never firing | Check `diag.log.json` — look at the `reason` field distribution. `NO_3OF5_AGREEMENT` dominating means timeframes rarely agree (expected — that's the gate working, and stricter with 5 TFs than the old 3); `NO_CONFLUENCE` dominating means widen `CONFLUENCE_ATR_MULT` in `config.js` (current default is `0.85`; try `1.0`); `POC_NO1H_GATED` dominating (v10.12) means most of your recent candidate setups were POC pivot without 1H confirmation — that's the gate working as designed (it's the confirmed weakest segment), not a bug, but if frequency drops too far below target, set `POC_REQUIRE_1H_CONFIRM: false` in `config.js` to fall back to the old size-only treatment and re-backtest to compare; `POC_PROMINENCE_GATED` dominating (v10.13) means POC pivot but a contested (non-decisive) volume peak — same idea, toggle `POC_PROMINENCE_REQUIRE_DECISIVE: false` to fall back to size-only if frequency needs it |
| `/status` shows a symbol "stale" for hours while others update fine | Through v10.15.7: almost certainly `NOT_NEAR_ZONE` — the symbol's price has been legitimately trending away from its 1H Fib pocket, which was a completely silent code path (no diag entry, no state update) until v10.15.8 fixed it. As of v10.15.8 this now updates `state.json` every scan like every other gate, so a symbol actually stuck for hours post-upgrade means a REAL problem (check the GitHub Actions run history for the scan workflow directly — is it running at all, is it failing) rather than this specific, very common, entirely normal market condition |
| Too many signals (noise) | Confluence/rejection too loose | Lower `CONFLUENCE_ATR_MULT` (current default `0.85`; try `0.65`) or raise `REJECTION_MIN_PATTERNS` to `3` |
| Commands not responding | `tg-offset.json` not committed yet | Go to **Actions → MVS Commands → Run workflow** once manually to bootstrap the offset |
| `/health` shows "Last scan run: never" | `state.json` not yet committed | Go to Actions → MVS Scan → Run workflow manually once to bootstrap |
| KuCoin returns empty data | Temporary API issue | Wait a few minutes and re-run. KuCoin public API has occasional timeouts |
| Actions tab shows no runs | Workflows not enabled | Go to repo → Actions tab → enable workflows |
| Want to test WITHOUT the solo-trigger rule | `ALLOW_SOLO_TRIGGER` defaults to `true` in `config.js` (it's a net-positive rule for the reclaim/close-rejection patterns per backtest data, so it's on by default — see `config.js` for the exact patterns and reasoning) | Set to `false`, or run `ALLOW_SOLO_TRIGGER=false node backtest.js`, and compare the funnel/win-rate against the default before disabling live |
| Backtest feels slow | 360+ day backtest across 20 symbols fetches and replays a lot of 15m data | Normal — expect low tens of seconds per symbol depending on connection. Run a single symbol (`node backtest.js SOL-USDT`) while iterating on config changes |
| A workflow shows as "disabled" in the Actions tab | Genuine 60-day gap where all of a workflow's triggers failed (rare — `keepalive.yml` exists specifically to prevent this) | Click into the workflow → **Enable workflow**, or just push any commit to the repo, which re-enables all previously auto-disabled scheduled workflows |

---

## License

MIT — By Abdin. Institutional grade, zero subjectivity.
