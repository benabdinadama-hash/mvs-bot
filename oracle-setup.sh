#!/usr/bin/env bash
#
# oracle-setup.sh — v10.48.0. One-time installer that moves the MVS execution
# watcher from the phone to an Ubuntu server (e.g. Oracle Cloud Always Free).
#
# Run it ON THE SERVER, as the normal login user (NOT root), from anywhere:
#     curl -fsSL https://raw.githubusercontent.com/benabdinadama-hash/mvs-bot/main/oracle-setup.sh -o oracle-setup.sh
#     bash oracle-setup.sh
#
# What it does (nothing is hidden):
#   1. installs git + Node 20, clones the repo to ~/mvs-bot, runs npm install
#   2. asks for your Bybit key/secret, Telegram token/chat id and a GitHub token
#      (typed hidden, never printed, never put in the repo). They are stored in
#      ~/mvs-secrets.env and ~/.git-credentials, both chmod 600.
#   3. checks the Bybit key by running execution/check-status.js (balance only)
#   4. only after you type STOPPED (phone watcher stopped) it starts the watcher
#      as a systemd service that restarts itself, plus a 3-minute heartbeat check
#      that replaces watchdog.sh.
#
# Safe to re-run: existing secrets are kept, the repo is pulled, units rewritten.
# It never touches risk settings or trading code.

set -euo pipefail

REPO_URL="https://github.com/benabdinadama-hash/mvs-bot.git"
GH_USER_DEFAULT="benabdinadama-hash"
DIR="$HOME/mvs-bot"
ENVF="$HOME/mvs-secrets.env"
SVC="mvs-watcher"

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || die "Run as the normal user (e.g. ubuntu), not root."
command -v sudo >/dev/null || die "sudo is required."
command -v apt-get >/dev/null || die "This script is for Ubuntu/Debian."

say "1/6 Installing git, curl and Node 20"
sudo apt-get update -y
sudo apt-get install -y git curl ca-certificates
NODE_MAJOR=0
if command -v node >/dev/null; then NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"; fi
if [ "$NODE_MAJOR" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "node $(node -v)"

say "2/6 Secrets (typed hidden; nothing is echoed)"
ask_secret() { # name prompt
  local v=""
  while [ -z "$v" ]; do read -rsp "$2: " v; echo; done
  printf -v "$1" '%s' "$v"
}
if [ -f "$ENVF" ]; then
  echo "$ENVF already exists — keeping it."
else
  ask_secret BYBIT_API_KEY    "Bybit API key (the NEW Oracle-IP-locked key)"
  ask_secret BYBIT_API_SECRET "Bybit API secret"
  ask_secret TELEGRAM_BOT_TOKEN "Telegram bot token (same bot as now)"
  ask_secret TELEGRAM_CHAT_ID "Telegram chat id"
  ( umask 077
    {
      printf 'BYBIT_API_KEY=%s\n' "$BYBIT_API_KEY"
      printf 'BYBIT_API_SECRET=%s\n' "$BYBIT_API_SECRET"
      printf 'TELEGRAM_BOT_TOKEN=%s\n' "$TELEGRAM_BOT_TOKEN"
      printf 'TELEGRAM_CHAT_ID=%s\n' "$TELEGRAM_CHAT_ID"
    } > "$ENVF" )
  chmod 600 "$ENVF"
  unset BYBIT_API_KEY BYBIT_API_SECRET TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID
fi

if [ ! -f "$HOME/.git-credentials" ]; then
  echo "The watcher pushes small state files (heartbeat, kill switch) to GitHub."
  echo "Use a fine-grained token limited to the mvs-bot repo, Contents: Read and write."
  read -rp "GitHub username [$GH_USER_DEFAULT]: " GH_USER
  GH_USER="${GH_USER:-$GH_USER_DEFAULT}"
  ask_secret GH_TOKEN "GitHub token"
  ( umask 077; printf 'https://%s:%s@github.com\n' "$GH_USER" "$GH_TOKEN" > "$HOME/.git-credentials" )
  chmod 600 "$HOME/.git-credentials"
  unset GH_TOKEN
fi
git config --global credential.helper store
git config --global user.name  "mvs-server"
git config --global user.email "mvs-server@users.noreply.github.com"

say "3/6 Repo + dependencies"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch origin
  git -C "$DIR" pull --no-rebase || die "git pull failed in $DIR — fix it before continuing."
else
  git clone "$REPO_URL" "$DIR"
fi
cd "$DIR"
npm install --omit=dev
mkdir -p execution/logs
echo "version $(node -p "require('./package.json').version")"

say "4/6 Checking the Bybit key (balance + open positions only)"
set -a; . "$ENVF"; set +a
node execution/check-status.js || true
unset BYBIT_API_KEY BYBIT_API_SECRET TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID
echo
echo "Look above: you should see your USDT balance and 'Open positions'."
echo "If you see a network/403/IP error, STOP here — fix the Bybit key's IP whitelist."
read -rp "Does the balance look right? (yes/no): " OK
[ "$OK" = "yes" ] || die "Not starting the watcher. Re-run this script after fixing the key."

say "5/6 Installing the service and heartbeat check"
sudo tee /etc/systemd/system/$SVC.service >/dev/null <<UNIT
[Unit]
Description=MVS execution watcher
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$DIR
EnvironmentFile=$ENVF
ExecStart=$(command -v node) execution/watcher.js
Restart=always
RestartSec=10
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT

cat > "$HOME/mvs-hb-check.sh" <<CHK
#!/usr/bin/env bash
# Restarts the watcher if its heartbeat is older than 5 minutes (replaces watchdog.sh).
DIR="$DIR"
HB="\$DIR/execution/heartbeat.json"
systemctl is-active --quiet $SVC || exit 0
UP=\$(systemctl show $SVC -p ActiveEnterTimestamp --value)
UP_EPOCH=\$(date -d "\$UP" +%s 2>/dev/null || echo 0)
NOW=\$(date +%s)
[ \$((NOW - UP_EPOCH)) -gt 300 ] || exit 0
AGE=999999
if [ -f "\$HB" ]; then
  AT=\$(node -e "console.log(JSON.parse(require('fs').readFileSync('\$HB','utf8')).at)" 2>/dev/null)
  E=\$(date -d "\$AT" +%s 2>/dev/null || echo 0)
  [ "\$E" -gt 0 ] && AGE=\$((NOW - E))
fi
if [ "\$AGE" -gt 300 ]; then
  echo "[hb-check] \$(date -u +%FT%TZ) heartbeat \${AGE}s old - restarting $SVC"
  systemctl restart $SVC
fi
CHK
chmod 755 "$HOME/mvs-hb-check.sh"

sudo tee /etc/systemd/system/mvs-hb-check.service >/dev/null <<UNIT
[Unit]
Description=MVS watcher heartbeat check

[Service]
Type=oneshot
ExecStart=/usr/bin/env bash $HOME/mvs-hb-check.sh
UNIT
sudo tee /etc/systemd/system/mvs-hb-check.timer >/dev/null <<UNIT
[Unit]
Description=Run MVS heartbeat check every 3 minutes

[Timer]
OnBootSec=5min
OnUnitActiveSec=3min

[Install]
WantedBy=timers.target
UNIT
sudo systemctl daemon-reload

say "6/6 Start"
echo "IMPORTANT: the phone watcher and the server watcher must NEVER run together."
echo "On the phone run:  pkill -f \"node execution/watcher.js\"; pkill -f \"execution/watchdog.sh\""
echo "and delete ~/.termux/boot/start-mvs-watcher.sh if you use Termux:Boot."
read -rp "Type STOPPED once the phone watcher is stopped: " GO
[ "$GO" = "STOPPED" ] || die "Not started. Re-run when the phone watcher is stopped."
sudo systemctl enable --now $SVC
sudo systemctl enable --now mvs-hb-check.timer
sleep 8
systemctl --no-pager --lines=15 status $SVC || true
echo
echo "Done. Follow the log:  journalctl -u $SVC -f"
echo "Then send /status to your Telegram bot and check 'Watcher heartbeat: ok'."
