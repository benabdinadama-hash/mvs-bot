/**
 * watcher.js — runs continuously (in a loop) on a host Bybit doesn't
 * block (your phone via Termux). GitHub Actions keeps doing what it
 * already does well: scanning, generating signals, alerting Telegram,
 * writing signals.log.json. This script's only job is to notice new
 * fired signals in that log and execute them — nothing else.
 *
 * Idempotent by design: every signal it executes gets recorded in
 * execution/executed-signals.json, keyed by symbol+entryTime. A signal
 * already in that file is never executed twice, even if this script
 * restarts or the same log is re-read.
 *
 * Usage: node execution/watcher.js
 * (Runs forever — see Termux setup instructions for keeping it alive.)
 */

const fs = require('fs');
require('./local-env'); // v10.65.2: phone-only Telegram credentials from ~/.mvs-env (no-op if absent)
const path = require('path');
const { execSync } = require('child_process');
const axios = require('axios');
const { executeSignal } = require('./execute-signal');
const { runProtectionCycle } = require('./protect');
const { REMOTE_HEARTBEAT_PUSH_INTERVAL_MS } = require('./heartbeat-config');
const { checkApiKeyHealth } = require('./check-api-key');

const REPO_ROOT = path.join(__dirname, '..');
const SIGNALS_LOG = path.join(REPO_ROOT, 'signals.log.json');
const EXECUTED_LOG = path.join(__dirname, 'executed-signals.json');
const HEARTBEAT_FILE = path.join(__dirname, 'heartbeat.json');
// v10.30 addition — NOT the same file as HEARTBEAT_FILE above. That one
// is gitignored and purely local (see check-status.js) — invisible to
// anything that isn't physically looking at this phone, which is
// exactly what let a full-day watcher outage go undetected on
// 2026-09-10. This one IS git-tracked and pushed periodically (see
// maybePushRemoteHeartbeat below) so GitHub Actions can see it too —
// see execution/check-remote-heartbeat.js and heartbeat-config.js.
const REMOTE_HEARTBEAT_FILE = path.join(__dirname, 'remote-heartbeat.json');
const POLL_INTERVAL_MS = 30 * 1000; // v10.35: was 60s — halved to shrink the window between a signal firing and this watcher attempting execution. Safe with protect.js's v10.35 grace-period fix (wall-clock based, not cycle-count based), which no longer races position-tracker.js regardless of how often this fires.

// v10.24 FIX — every git exec in this file used to run with no timeout.
// On a phone's mobile connection, `git pull`/`git push` over HTTPS can
// hang on a half-open socket indefinitely instead of erroring. Nothing
// downstream ever saw a failure to react to — the async function just
// never resolved. Every git exec below now has a hard wall-clock cap;
// killSignal SIGKILL because a plain SIGTERM doesn't reliably stop git
// mid-network-call on Android/Termux.
const GIT_TIMEOUT_MS = 25000;
const gitExec = (cmd, opts = {}) =>
  execSync(cmd, { cwd: REPO_ROOT, stdio: 'pipe', timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL', ...opts });

// v10.24 FIX — the actual mechanism behind "watcher needs 2x pkill
// before it comes clear." setInterval fires every cycle NO MATTER WHAT,
// even if the previous cycle (pullLatest + protect + checkForNewSignals)
// hasn't finished. Combine that with any hang (a slow git pull, a slow
// Bybit call) and cycles start stacking: two, three, four overlapping
// runs all doing `git pull` at once, all fighting over .git/index.lock,
// which is exactly the repeated "ref-lock race" / "pull blocked by
// local changes" pairs seen twice in a row in the real watcher log —
// two overlapping cycles hitting the same recovery path back to back.
// The process stays alive (pgrep still matches it) while doing nothing
// useful, and new FIRED signals in signals.log.json just sit unexecuted
// the whole time. This flag makes a cycle skip cleanly instead of
// stacking if the previous one is still running.
let cycleInProgress = false;

const writeHeartbeat = (status, extra = {}) => {
  try {
    fs.writeFileSync(HEARTBEAT_FILE, JSON.stringify({
      status, at: new Date().toISOString(), ...extra,
    }, null, 2));
  } catch (err) {
    console.error(`[watcher] Could not write heartbeat: ${err.message}`);
  }
};

// v10.33 addition — standalone Telegram alert, same pattern as
// protect.js's sendAlert (deliberately not shared code, same reasoning:
// this safety-critical path shouldn't depend on anything the
// signal-generation pipeline could break).
const sendAlert = async (text) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error('[watcher] No Telegram credentials set — cannot send alert. Logging only:', text);
    return;
  }
  try {
    await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
      chat_id: chatId, text, parse_mode: 'Markdown',
    });
  } catch (err) {
    console.error('[watcher] Failed to send Telegram alert:', err.message);
  }
};

// v10.33 addition — root-cause fix for signals that fire on Telegram
// but never execute on Bybit. Confirmed live 2026-09-11: the watcher
// log showed 4 straight "git pull failed: ... ETIMEDOUT" cycles (a
// mobile-data connectivity blip, not a code bug) spanning several
// minutes. checkForNewSignals() below has always read signals.log.json
// straight off local disk NO MATTER what pullLatest() just returned —
// so during that whole window it kept re-reading the same pre-blip
// snapshot. Any signal GitHub Actions posted during those minutes was
// invisible here until the pull finally recovered — by which point
// execute-signal.js's live zone re-check can correctly refuse (price
// already moved on), and the trade never happens even though the
// Telegram alert clearly fired. This is a real gap, not the same
// question as "why didn't a signal execute" in general (that's
// execute-signal.js's live re-check, working as designed) — this is
// specifically about the LOCAL COPY being stale during a pull outage.
//
// Fix: when a cycle's pull fails, fall back to fetching just
// signals.log.json over plain HTTPS from raw.githubusercontent.com —
// a single small file over a fresh short-lived connection, which
// survives exactly the kind of flaky-mobile-socket conditions that
// choke a full `git pull`'s longer-lived HTTP-based git-over-smart-http
// exchange. This is read-only and kept entirely in memory — it never
// writes signals.log.json to disk, so it can never conflict with git's
// own state; the next successful `git pull` still owns disk truth.
let cachedRawBaseUrl = null;
const getRawBaseUrl = () => {
  if (cachedRawBaseUrl !== null) return cachedRawBaseUrl;
  try {
    // Local read of git's own config — no network involved, so this
    // can't itself fail for the same reason we're working around.
    const remoteUrl = execSync('git config --get remote.origin.url', {
      cwd: REPO_ROOT, stdio: 'pipe', timeout: 5000,
    }).toString().trim();
    // Handles both "https://github.com/OWNER/REPO.git" and
    // "git@github.com:OWNER/REPO.git" remote URL forms.
    const m = remoteUrl.match(/github\.com[:/]([^/]+)\/([^/.]+)/);
    if (!m) throw new Error(`could not parse owner/repo from remote URL: ${remoteUrl}`);
    cachedRawBaseUrl = `https://raw.githubusercontent.com/${m[1]}/${m[2]}/main`;
  } catch (err) {
    console.error(`[watcher] Could not determine raw.githubusercontent.com base URL (HTTP fallback disabled this run): ${err.message}`);
    cachedRawBaseUrl = ''; // falsy but not null — don't retry the git config read every cycle for a config problem that won't fix itself mid-run
  }
  return cachedRawBaseUrl;
};

const fetchSignalsOverHttp = async () => {
  const base = getRawBaseUrl();
  if (!base) return null;
  try {
    const res = await axios.get(`${base}/signals.log.json?nocache=${Date.now()}`, { timeout: 8000 });
    // raw.githubusercontent.com serves .json as text/plain, so axios
    // frequently hands back a raw string here instead of auto-parsing —
    // handle both rather than treating a string response as "no data."
    const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    return Array.isArray(data) ? data : null;
  } catch (err) {
    console.error(`[watcher] HTTP fallback fetch of signals.log.json also failed: ${err.message} — using local disk copy this cycle.`);
    return null;
  }
};

// v10.33 addition — visibility fix, so a repeat of the exact outage
// above is something you find out about from Telegram in real time,
// not by reading a log file after the fact. Counts CONSECUTIVE
// failures only (see pullLatest's return value); resets to 0 the
// moment a pull succeeds. In-memory only, same as lastRemotePushAt —
// deliberately so a watcher restart doesn't immediately re-alert on a
// streak that was already reported before the restart.
let consecutivePullFailures = 0;
let alertedForCurrentStreak = false;
const PULL_FAILURE_ALERT_THRESHOLD = 3; // 3 straight cycles ≈ 3 min — long enough to skip single-blip noise, short enough to still matter

// v10.30 addition — pushes execution/remote-heartbeat.json to git at
// most once per REMOTE_HEARTBEAT_PUSH_INTERVAL_MS, so GitHub Actions'
// check-remote-heartbeat.js has something fresh to check. In-memory
// only (resets to 0 on a watcher restart) — deliberately so: a freshly
// (re)started watcher pushes immediately on its next due cycle instead
// of waiting up to the full interval, which is the case you'd most want
// fast confirmation for.
let lastRemotePushAt = 0;

const maybePushRemoteHeartbeat = async (pullSucceeded) => {
  // Don't push on top of a repo this cycle couldn't sync — pushing from
  // a possibly-behind local HEAD risks fighting the very pull that's
  // supposed to happen next, for a file whose only job is a timestamp
  // that can simply wait one more cycle.
  if (!pullSucceeded) return;

  const now = Date.now();
  if (now - lastRemotePushAt < REMOTE_HEARTBEAT_PUSH_INTERVAL_MS) return;

  try {
    fs.writeFileSync(REMOTE_HEARTBEAT_FILE, JSON.stringify({ at: new Date().toISOString() }, null, 2));
    gitExec('git add -f execution/remote-heartbeat.json');

    try {
      gitExec('git diff --cached --quiet');
      lastRemotePushAt = now; // nothing staged (shouldn't happen — the timestamp always differs — but harmless either way)
      return;
    } catch { /* exit code 1 = there IS a staged diff — continue below */ }

    gitExec('git commit -m "watcher: remote heartbeat"');

    // Same fetch + merge -X ours pattern used throughout this repo for
    // small, fully-self-contained, fully-regenerated files (see
    // mvs-scan.yml's and protect.js's identical comments for the full
    // reasoning) — this file has no meaning to preserve from a prior
    // version, so on any real conflict this run's fresh timestamp
    // should simply win rather than risk a failed/blended merge.
    for (let i = 0; i < 3; i++) {
      try {
        gitExec('git push --quiet');
        lastRemotePushAt = now;
        console.log('[watcher] Remote heartbeat pushed.');
        return;
      } catch (err) {
        if (i === 2) throw err;
        gitExec('git fetch origin main');
        gitExec('git merge -X ours --no-edit origin/main');
      }
    }
  } catch (err) {
    // Never let this block the real cycle — the local heartbeat.json
    // above already proves the watcher is alive to anyone looking at
    // the phone directly; this only affects how fast GitHub Actions
    // finds out. Next due cycle retries.
    console.error(`[watcher] Could not push remote heartbeat (will retry next due cycle): ${err.message}`);
  }
};

// v10.42 addition — answers "does the Bybit API key need renewing?"
// automatically instead of relying only on a human remembering the
// 90-day no-IP-restriction policy (see README). Runs at most once a day
// (this is a slow-moving signal — no reason to hit Bybit's key-info
// endpoint every 30s cycle) and sends one Telegram warning per
// "expiring soon" window, same throttling shape as maybePushRemoteHeartbeat
// above. Never blocks or crashes the real execution cycle: a failure here
// (e.g. transient network error) is logged and simply retried a day later.
const API_KEY_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
let lastApiKeyCheckAt = 0;
let apiKeyWarnedForCurrentWindow = false; // one alert per expiry window, not one per day for as long as it's within it — resets once the key is renewed (deadlineDay climbs back out of the warn range)

const maybeCheckApiKeyHealth = async () => {
  const now = Date.now();
  if (now - lastApiKeyCheckAt < API_KEY_CHECK_INTERVAL_MS) return;
  lastApiKeyCheckAt = now;
  try {
    const h = await checkApiKeyHealth();
    console.log(`[watcher] Bybit API key check: deadlineDay=${h.deadlineDay} expiredAt=${h.expiredAt} readOnly=${h.readOnly} ipRestricted=${h.hasIpRestriction}`);
    if (h.readOnly) {
      await sendAlert(
        `🚨 *MVS watcher*: the Bybit API key is currently READ-ONLY — no trade can execute. ` +
        `Check Bybit app → API → your key's permissions and re-enable trade access.`
      );
    } else if (h.expiringSoon) {
      if (!apiKeyWarnedForCurrentWindow) {
        apiKeyWarnedForCurrentWindow = true;
        await sendAlert(
          `⚠️ *MVS watcher*: Bybit API key expires in ${h.deadlineDay} day(s)` +
          (h.expiredAt ? ` (${h.expiredAt})` : '') + `. ` +
          `Renew now — same key/secret, no GitHub changes needed: Bybit app → API → your key → Edit → re-select "No IP restriction" → Submit.`
        );
      }
    } else {
      apiKeyWarnedForCurrentWindow = false; // outside the warn window (freshly renewed) — allow a future warning again
    }
  } catch (err) {
    console.error(`[watcher] Could not check Bybit API key health (non-fatal, retrying in ~24h): ${err.message}`);
  }
};

const loadExecuted = () => {
  try { return JSON.parse(fs.readFileSync(EXECUTED_LOG, 'utf8')); }
  catch { return {}; }
};

const saveExecuted = (data) => fs.writeFileSync(EXECUTED_LOG, JSON.stringify(data, null, 2));

const signalKey = (s) => `${s.symbol}_${s.entryTime}`;

// v10.18 FIX — pullLatest() used to be a bare `git pull --quiet`, which
// silently fails FOREVER (not just once) whenever there's a conflict,
// and every subsequent pull just repeats the same failure — this is
// exactly what happened on 2026-08-13: protect.js's syncOrphanedSignals()
// wrote a local change to open-positions.json, that diverged from what
// GitHub Actions had committed remotely, and from that point on EVERY
// pull failed with "untracked working tree files would be overwritten,"
// silently, for hours — including the pull that would have delivered
// the SOL-USDT signal this function exists to catch. The bot never
// executed it; it had to be placed manually.
// Two independent failure modes, both handled below:
//  1. A stale .git/index.lock left behind by a killed/crashed git
//     process (blocks ALL git commands, not just pull, until removed).
//  2. Local uncommitted changes to open-positions.json / state.json —
//     the only two files this bot's LOCAL side (protect.js) ever
//     writes — conflicting with what GitHub Actions committed remotely.
//     Both are safe to discard before pulling: state.json is rewritten
//     fresh from Bybit/scan data every cycle, and open-positions.json's
//     local edits are pure deletions of entries Bybit confirms are
//     closed (see protect.js syncOrphanedSignals) — if discarded, the
//     very next protect cycle just re-derives and re-deletes them from
//     Bybit truth again. Nothing is lost either way; new remote signals
//     ARE, which is what actually matters.
const LOCK_FILE = path.join(REPO_ROOT, '.git', 'index.lock');
const LOCK_STALE_MS = 2 * 60 * 1000; // 2 min — a real git op finishes in ms; anything older is garbage from a dead process

const clearStaleLock = () => {
  try {
    const stat = fs.statSync(LOCK_FILE);
    if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
      fs.unlinkSync(LOCK_FILE);
      console.log('[watcher] Removed stale .git/index.lock (older than 2 min — from a previous killed process).');
    }
  } catch { /* no lock file present — nothing to do, this is the normal case */ }
};

// v10.23 FIX — a NEW, distinct git failure mode caught live: "error:
// cannot lock ref 'refs/remotes/origin/main': is at X but expected Y".
// This is a ref-lock RACE, not a local-file conflict (that's the
// isLocalConflict branch below, a different problem with a different
// fix) — it happens when two git operations hit this same repo at
// almost the same instant. Confirmed from the actual log: the "is at"
// value in one error became the "expected" value in the very next
// error, moments later — proof two concurrent git processes were both
// updating the same ref. Most likely cause: the watcher's own
// automatic pull racing against a manual `git pull` run from the
// same compound status-check command Ahmed runs by hand (which
// includes its own separate `git pull`) — right after restarting the
// watcher, which pulls immediately on startup. This is inherently
// transient (the other process finishes in well under a second) —
// unlike the local-conflict case, there's nothing to discard or fix,
// just a genuine timing collision that resolves itself. Short delay,
// then retry once.
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// v10.29 FIX — this used to return nothing; success/failure was
// silently discarded by every caller. Confirmed real consequence:
// open-positions.json is written by BOTH GitHub Actions (strategy.js,
// the moment a signal fires) AND this phone (protect.js, when a
// position closes) — a genuine cross-machine race. When a pull fails
// here (confirmed happening repeatedly during real connectivity
// outages — see the watcher log), the rest of the cycle used to run
// anyway on a LOCAL copy that might already be behind what GitHub
// Actions just committed. If protect.js's syncOrphanedSignals() then
// wrote that stale copy back (even just to delete some unrelated,
// genuinely-closed symbol) and pushed it, it would silently ERASE a
// newly-fired signal's "already open" marker that GitHub Actions had
// just added but this phone never successfully pulled — with nothing
// left to suppress the SAME setup from firing (and re-alerting on
// Telegram) again on the very next scan. Confirmed live: BTC-USDT
// re-fired the identical setup roughly a dozen times over 11+ hours on
// 2026-08-31/09-01, spanning a stretch with heavy "git pull failed"
// activity in this exact log. Returning true/false lets callers that
// write to cross-machine-shared files (currently: syncOrphanedSignals)
// skip that write on a cycle where local data can't be trusted as
// current, rather than silently regressing the shared file.
const pullLatest = async () => {
  clearStaleLock();
  try {
    gitExec('git pull --no-rebase --quiet');
    return true;
  } catch (err) {
    const msg = err.message || '';
    const isRefLockRace = msg.includes('cannot lock ref');
    const isLocalConflict = msg.includes('untracked working tree files would be overwritten')
      || msg.includes('Your local changes to the following files would be overwritten');
    // v10.40 FIX — confirmed live (2026-09-28): a genuinely different,
    // more severe failure than isLocalConflict above. That branch covers
    // a DIRTY working tree blocking a NEW pull from starting. This is a
    // pull that already partially ran and left the index with actual
    // unmerged (conflicted) entries — git refuses to even attempt
    // another pull until that's resolved by hand: "Pulling is not
    // possible because you have unmerged files... Exiting because of an
    // unresolved conflict." The generic retry branch below (built for
    // transient network failures) can never fix this — retrying a pull
    // does nothing to clear an already-unmerged index, so every single
    // pull kept failing identically for hours until a human ran git
    // commands manually. Root cause: two independent writers commit to
    // open-positions.json/state.json (GitHub Actions and this phone's
    // own protect.js) — see pullSignalSideChanges's comment in
    // protect.js — and a merge between genuinely overlapping edits to
    // the same lines of a JSON file can produce a real, non-auto-
    // mergeable conflict, not just diverged history. Since both files
    // are fully re-derivable (GitHub Actions and protect.js both
    // regenerate them from live truth, never from what's on disk), the
    // safe recovery is the same principle as isLocalConflict: abort
    // whatever's stuck and let the next pull rebuild them fresh, rather
    // than trying to actually resolve a JSON merge conflict in code.
    const isUnmergedConflict = msg.includes('you have unmerged files')
      || msg.includes('unresolved conflict');
    if (isRefLockRace) {
      console.error('[watcher] git pull hit a ref-lock race (another git process updated the same ref at the same instant) — waiting 3s and retrying once.');
      await sleep(3000);
      try {
        gitExec('git pull --no-rebase --quiet');
        console.log('[watcher] Pull recovered after the ref-lock race cleared.');
        return true;
      } catch (err2) {
        console.error(`[watcher] Pull still hitting a ref-lock race after retry: ${err2.message} — will retry next cycle.`);
        return false;
      }
    } else if (isLocalConflict) {
      console.error('[watcher] git pull blocked by local open-positions.json/state.json — discarding and retrying (both are safely re-derivable, see comment above).');
      try {
        // Deliberately plain `rm`, not `git checkout --`: the real error
        // ("untracked working tree files would be overwritten") means
        // git does NOT consider these tracked-and-modified on this local
        // branch — `git checkout --` only works on files git already
        // tracks and fails with "did not match any file(s) known to
        // git" here. Removing the file outright works for both that
        // case AND a genuinely-tracked-and-modified case, since either
        // way `git pull` immediately below recreates it fresh from the
        // merged remote result.
        for (const f of ['open-positions.json', 'state.json']) {
          const fp = path.join(REPO_ROOT, f);
          if (fs.existsSync(fp)) fs.unlinkSync(fp);
        }
        gitExec('git pull --no-rebase --quiet');
        // A file we deleted above might not have been part of THIS
        // pull's incoming diff (e.g. only open-positions.json changed
        // remotely, not state.json) — git's merge only recreates files
        // it actually merged, so a deleted-but-undiffed file would
        // otherwise stay missing from disk. Force both back to exactly
        // what's now in HEAD (guaranteed to succeed post-pull) so
        // neither file is ever left missing.
        gitExec('git checkout HEAD -- open-positions.json state.json');
        console.log('[watcher] Pull recovered after discarding local changes.');
        return true;
      } catch (err2) {
        console.error(`[watcher] Pull still failing after recovery attempt: ${err2.message} — will retry next cycle.`);
        return false;
      }
    } else if (isUnmergedConflict) {
      console.error('[watcher] git pull blocked by an unresolved merge conflict — aborting the stuck merge and forcing local to match origin/main exactly (both files are safely re-derivable, see comment above).');
      try {
        // v10.41 CORRECTION — confirmed live (2026-09-29): resetting to
        // local HEAD (the v10.40 version of this fix) was NOT enough.
        // The real scenario: this phone has its own committed-but-never-
        // successfully-pushed changes (from an earlier failed push
        // attempt) sitting in local HEAD, and origin has since gained
        // newer commits touching the same JSON lines. `git reset --hard
        // HEAD` does nothing to fix this, because HEAD itself IS the
        // divergent side — the very next pull immediately re-conflicts
        // the exact same way, which is exactly what happened. The only
        // recovery that actually clears it is discarding local's commit
        // history entirely in favor of origin's — safe here because
        // neither file is ever treated as an original.
        // v10.43: kill-switch.json is now tracked and is NOT re-derivable
        // (unlike the two files above) — a local auto-pause whose push
        // never landed would be silently reverted to "not paused" by this
        // reset, i.e. real orders resuming after a circuit-breaker trip.
        // Remember a local pause and re-apply it (committed locally, so it
        // can't block the next pull) if the reset would have undone it.
        const ksPath = path.join(__dirname, 'kill-switch.json');
        let wasPaused = false;
        try { wasPaused = JSON.parse(fs.readFileSync(ksPath, 'utf8')).paused === true; } catch { /* absent/unreadable: nothing to preserve */ }
        try { gitExec('git merge --abort'); } catch { /* fine if none was in progress */ }
        gitExec('git fetch origin --quiet');
        gitExec('git reset --hard origin/main');
        if (wasPaused) {
          let nowPaused = false;
          try { nowPaused = JSON.parse(fs.readFileSync(ksPath, 'utf8')).paused === true; } catch { /* treat as not paused */ }
          if (!nowPaused) {
            require('./kill-switch').setPaused(true);
            try {
              gitExec('git add -f execution/kill-switch.json');
              gitExec('git commit -m "[watcher] preserve local kill-switch pause across reset"');
            } catch { /* file is still paused on disk — enforcement intact */ }
            console.error('[watcher] Local kill-switch pause preserved across reset-to-origin.');
          }
        }
        console.log('[watcher] Pull recovered — local reset to match origin/main exactly.');
        return true;
      } catch (err2) {
        console.error(`[watcher] Pull still failing after reset-to-origin recovery: ${err2.message} — will retry next cycle.`);
        return false;
      }
    } else {
      // v10.33 FIX — every OTHER failure mode here already gets one
      // quick retry before giving up for the cycle (ref-lock: 3s,
      // local-conflict: immediate). A bare network failure (ETIMEDOUT,
      // ECONNRESET — exactly what a mobile signal drop produces) used
      // to skip straight to "wait the full next cycle," which was
      // the single biggest contributor to the pull-outage gap described
      // in the v10.33 comment above signals.log.json's HTTP fallback.
      // One retry after a short pause costs a few seconds and clears
      // most single-blip drops without waiting a full cycle.
      console.error(`[watcher] git pull failed: ${msg} — retrying once in 5s before giving up for this cycle.`);
      await sleep(5000);
      try {
        gitExec('git pull --no-rebase --quiet');
        console.log('[watcher] Pull recovered on quick retry.');
        return true;
      } catch (err2) {
        console.error(`[watcher] Pull still failing after quick retry: ${err2.message} — will retry next cycle.`);
        return false;
      }
    }
  }
};

const checkForNewSignals = async (pullSucceeded) => {
  let signals;
  if (!pullSucceeded) {
    // v10.33 FIX — see the HTTP-fallback comment above fetchSignalsOverHttp
    // for the full incident this addresses. Only reached when THIS
    // cycle's pull failed, so the local file on disk cannot be trusted
    // as current — try the lightweight HTTP fetch first.
    signals = await fetchSignalsOverHttp();
    if (signals) {
      console.log('[watcher] Pull failed this cycle — used HTTP fallback to read signals.log.json instead of a possibly-stale local copy.');
    } else {
      console.error('[watcher] Pull failed AND HTTP fallback failed — falling back to local disk copy, which may be stale until the next successful pull.');
    }
  }
  if (!signals) {
    try {
      signals = JSON.parse(fs.readFileSync(SIGNALS_LOG, 'utf8'));
    } catch (err) {
      console.error(`[watcher] Could not read signals.log.json: ${err.message}`);
      return;
    }
  }

  const executed = loadExecuted();
  const fired = (Array.isArray(signals) ? signals : []).filter(s => s.signal === 'FIRED');

  for (const s of fired) {
    const key = signalKey(s);
    if (executed[key]) continue; // already handled — never re-execute

    console.log(`[watcher] New signal found: ${s.symbol} ${s.direction} @ ${s.entryPrice} — executing...`);
    const result = await executeSignal({
      symbol: s.symbol, direction: s.direction,
      entryPrice: s.entryPrice, slPrice: s.slPrice, tp1Price: s.tp1Price, tp2Price: s.tp2Price,
      // v10.32 FIX — s.riskMult has been recorded on every signal since
      // v10.15 (strategy.js's logSignal() call) but was never actually
      // read here — every trade executed at identical full size
      // regardless of the signal's own computed confidence. See
      // execute-signal.js's v10.32 comment for the full story.
      riskMult: s.riskMult,
    });
    console.log(`[watcher] Result:`, JSON.stringify(result));

    executed[key] = { result, checkedAt: Date.now() };
    saveExecuted(executed);
  }
};

const runCycle = async () => {
  if (cycleInProgress) {
    // The previous cycle is still running — this is the case that used
    // to silently stack overlapping git/API calls. Skip this tick
    // cleanly instead; the next tick will try again, and the heartbeat
    // file's age (see check-status.js) makes this visible from Termux
    // if it keeps happening instead of resolving within a cycle or two.
    console.error('[watcher] Previous cycle still in progress — skipping this tick instead of stacking on top of it.');
    writeHeartbeat('skipped_overlap');
    return;
  }
  cycleInProgress = true;
  try {
    const pullSucceeded = await pullLatest();

    if (pullSucceeded) {
      consecutivePullFailures = 0;
      alertedForCurrentStreak = false;
    } else {
      consecutivePullFailures += 1;
      if (consecutivePullFailures >= PULL_FAILURE_ALERT_THRESHOLD && !alertedForCurrentStreak) {
        alertedForCurrentStreak = true; // one alert per streak, not one per cycle for as long as it lasts
        await sendAlert(
          `⚠️ *MVS watcher*: git pull has failed ${consecutivePullFailures} cycles in a row (connectivity issue on this phone, not a code problem). ` +
          `Falling back to HTTP for signal detection in the meantime — execution may still lag if that also fails. Worth checking the phone's connection.`
        );
      }
    }

    await runProtectionCycle(pullSucceeded);
    await checkForNewSignals(pullSucceeded);
    await maybePushRemoteHeartbeat(pullSucceeded);
    await maybeCheckApiKeyHealth();
    writeHeartbeat('ok');
  } catch (err) {
    // v10.24 FIX — previously an uncaught error anywhere in this chain
    // would crash the whole process silently into the log file, with
    // nothing to auto-restart it until you noticed and ran
    // start-watcher.sh again by hand. Logging + heartbeating here keeps
    // the process (and setInterval) alive so it can recover on its own
    // next tick if the error was transient.
    console.error(`[watcher] Cycle failed: ${err.message}`);
    writeHeartbeat('error', { error: err.message });
  } finally {
    cycleInProgress = false;
  }
};

(async () => {
  console.log('--- MVS execution watcher started ---');
  console.log(`Polling every ${POLL_INTERVAL_MS / 1000}s. Ctrl+C to stop.\n`);

  await runCycle();
  setInterval(runCycle, POLL_INTERVAL_MS);
})();
