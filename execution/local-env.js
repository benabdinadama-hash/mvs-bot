/**
 * local-env.js (v10.65.2) — loads secrets that live ONLY on this phone from
 * ~/.mvs-env (outside the repo, so git never sees or uploads it).
 * Format: one KEY=VALUE per line, e.g.
 *   TELEGRAM_BOT_TOKEN=...
 *   TELEGRAM_CHAT_ID=...
 * Only fills variables that are not already set. Never logs values.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE = process.env.MVS_LOCAL_ENV || path.join(os.homedir(), '.mvs-env');
const ALLOWED = new Set(['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']);

const parse = (text) => {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || !ALLOWED.has(m[1])) continue;
    out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
};

const load = () => {
  try {
    if (!fs.existsSync(FILE)) return [];
    const vars = parse(fs.readFileSync(FILE, 'utf8'));
    const set = [];
    for (const [k, v] of Object.entries(vars)) {
      if (v && !process.env[k]) { process.env[k] = v; set.push(k); }
    }
    return set;
  } catch (err) {
    console.error(`[local-env] could not read ${FILE}: ${err.message}`);
    return [];
  }
};

const loaded = load();
module.exports = { parse, load, FILE, loaded };
