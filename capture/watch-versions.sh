#!/bin/bash
# Poll npm for new Claude Code 2.x releases; run a capture cycle (capture/cycle.sh)
# on those missing from the corpus and on those whose earlier cycle never completed,
# refresh the release dates (corpus/releases.json) and the official changelog snapshot
# (corpus/changelog/), and rebuild the site data (data.js + changelog artifacts).
# Designed for launchd/cron: quiet and cheap when there is nothing to do.
#
# Usage:
#   capture/watch-versions.sh                     # one poll/update cycle
#   capture/watch-versions.sh --push              # also commit corpus (versions +
#                                                 # manifest + release dates + changelog
#                                                 # snapshot) + push
#                                                 # (skipped unless a git remote exists)
#   capture/watch-versions.sh --install-launchd [seconds] [--push]
#       Generate ~/Library/LaunchAgents/com.lineage.watch-versions.plist
#       (default interval 3600s) and print the enable/disable commands. The job
#       captures and rebuilds; it commits and pushes only when --push is given here.
#       Activation is left to you — it schedules real API captures.
#       Elsewhere, run this script from cron with ccwrap, node, npm and jq on its PATH.
#
# Exit codes: 0 = nothing new / updated OK / another run in progress;
#             1 = a cycle is still incomplete (what it did capture is rebuilt), a rebuild or
#                 sanitize failed, or a leftover lock needs a look; 2 = bad usage.
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
PROJ="$(cd "$HERE/.." && pwd)"
CORPUS="$PROJ/corpus"
PKG="@anthropic-ai/claude-code"
CACHE="$CORPUS/_cache"
LOCK="$CACHE/watch.lock"
LOG="$CACHE/watch.log"
PER_RUN=5   # versions per run
mkdir -p "$CACHE"
say() { printf '%s %s\n' "$(date '+%F %T')" "$*" | tee -a "$LOG"; }

# ---- --install-launchd: emit a per-machine plist (absolute paths stay local) ----
if [ "${1:-}" = "--install-launchd" ]; then
  INTERVAL=3600; ARG=""; DOES="captures only"
  for a in "${@:2}"; do
    case "$a" in
      --push) ARG=$'\n    <string>--push</string>'; DOES="commits and pushes too" ;;
      ''|*[!0-9]*) echo "usage: capture/watch-versions.sh --install-launchd [seconds] [--push]" >&2; exit 2 ;;
      *) INTERVAL="$a" ;;
    esac
  done
  PLIST="$HOME/Library/LaunchAgents/com.lineage.watch-versions.plist"
  mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.lineage.watch-versions</string>
  <key>ProgramArguments</key><array>
    <string>/bin/bash</string>
    <string>$HERE/watch-versions.sh</string>$ARG
  </array>
  <key>StartInterval</key><integer>$INTERVAL</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
</dict></plist>
EOF
  echo "wrote $PLIST (interval ${INTERVAL}s, $DOES)"
  echo "enable:  launchctl load \"$PLIST\""
  echo "disable: launchctl unload \"$PLIST\""
  exit 0
fi

PUSH=0
[ "${1:-}" = "--push" ] && PUSH=1

# ---- one run at a time ----
. "$HERE/lock.sh"
take_lock "$LOCK"
case $? in
  0) ;;
  1) say "$LOCK_NOTE — skipping"; exit 0 ;;
  *) say "$LOCK_NOTE"; exit 1 ;;
esac
trap release_lock EXIT

# ---- discover: npm 2.x versions vs corpus manifest ----
MISSING="$(npm view "$PKG" versions --json --registry https://registry.npmjs.org 2>/dev/null | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  let all; try { all=JSON.parse(s); } catch(e) { process.exit(2); }
  const cmp=(a,b)=>{const x=a.split(".").map(Number),y=b.split(".").map(Number);
    for(let i=0;i<3;i++){if((x[i]||0)!==(y[i]||0))return (x[i]||0)-(y[i]||0)}return 0};
  const have=new Set(require(process.argv[1]).versions);
  const missing=all.filter(v=>/^2\.\d+\.\d+$/.test(v)&&!have.has(v)).sort(cmp);
  console.log(missing.join(" "));
});' "$CORPUS/manifest.json")" || { say "npm/registry unreachable — will retry next cycle"; exit 0; }

# Versions already in the manifest whose cycle never completed — a failed capture, a variant or
# an attribution still missing — whatever their age.
PENDING="$(node "$PROJ/site/scripts/attribute.js" --unfinished "$CACHE/cycle-done" 2>>"$LOG")" || { say "cannot list the unfinished versions — see $LOG"; exit 1; }

# The newest $PER_RUN of them all per run, so that an outage costs a bounded number of attempts
# an hour; a longer backlog drains over the next runs.
# shellcheck disable=SC2086
ALL="$(printf '%s\n' $MISSING $PENDING | sed '/^$/d' | sort -uV)"
TODO="$(printf '%s\n' "$ALL" | tail -n "$PER_RUN" | xargs)"
LATER="$(printf '%s\n' "$ALL" | awk -v n="$PER_RUN" '{ v[NR] = $0 } END { for (i = 1; i <= NR - n; i++) print v[i] }' | xargs)"

if [ -z "$TODO" ]; then
  say "up to date ($(node -e 'const m=require(process.argv[1]);console.log(m.versions.length+" versions, newest "+m.versions.map(v=>v.split(".").map(Number)).sort((a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2]).pop().join("."))' "$CORPUS/manifest.json"))"
  exit 0
fi

say "to capture or complete: $TODO${LATER:+ — in later runs: $LATER}"

# ---- one cycle per version ----
# capture/cycle.sh: the default request, the pinned-model variants and — where the step from the
# previous version shows a change — a control + repeat capture that classifies it as version /
# server / unstable. All in one window, so the axes of a version are never days apart. It pins
# the install registry to npmjs: since 2.1.214 the CLI's native binary ships as a platform
# optionalDependency, and a mirror that hasn't synced it yet makes npm "succeed" with just the
# bootstrap shell — the engine then fails with "no runnable binary".
MARK="$CACHE/watch.mark"; : > "$MARK"
# shellcheck disable=SC2086
bash "$HERE/cycle.sh" $TODO >>"$LOG" 2>&1; rc=$?
if [ "$rc" = 3 ]; then say "sanitize FAILED — corpus/ holds raw identifiers; nothing rebuilt or committed, see $LOG"; exit 1; fi
[ "$rc" = 0 ] || say "cycle still incomplete for some of: $TODO — see $LOG; taken up again next run"

# What the run did store gets rebuilt below even when something else is still missing.
GOT="$(find "$CORPUS/versions" \( -name full.json -o -name attribution.json -o -path '*/variants/*.json' \) -newer "$MARK" \
  | sed -E 's#.*/versions/([^/]+)/.*#\1#' | sort -uV | xargs)"
[ -n "$GOT" ] || exit "$rc"

# ---- release dates: npm's publish times, by which the site groups its timeline ----
# Non-fatal: a version without one is shown with its neighbour until a later run gets it.
if ! { npm view "$PKG" time --json --registry https://registry.npmjs.org > "$CACHE/npm-time.json" 2>>"$LOG" \
       && node "$PROJ/site/scripts/merge-releases.js" "$CACHE/npm-time.json" "$CORPUS" >>"$LOG" 2>&1; }; then
  say "release dates not refreshed — see $LOG"
fi

# ---- rebuild local site data (Pages rebuilds its own at deploy time) ----
if ! node "$PROJ/site/scripts/build-data.js" "$CORPUS" >>"$LOG" 2>&1; then
  say "data rebuild FAILED — see $LOG"
  exit 1
fi
say "captured + sanitized + data.js rebuilt: $GOT"

# ---- refresh the official changelog snapshot + rebuild its artifacts ----
# Non-fatal: the committed snapshot keeps the site consistent if the fetch
# fails; new versions just show the "no entry" state until the next run.
# The fetch is MERGED into the snapshot (site/scripts/merge-changelog.js), not
# copied over it: upstream only keeps its recent history, the snapshot keeps
# every section the corpus versions need.
if curl -sfL --max-time 60 https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md \
     -o "$PROJ/corpus/changelog/CHANGELOG.md.tmp" >>"$LOG" 2>&1 \
   && [ -s "$PROJ/corpus/changelog/CHANGELOG.md.tmp" ] \
   && node "$PROJ/site/scripts/merge-changelog.js" "$PROJ/corpus/changelog/CHANGELOG.md.tmp" >>"$LOG" 2>&1; then
  rm -f "$PROJ/corpus/changelog/CHANGELOG.md.tmp"
  node "$PROJ/site/scripts/build-changelog.js" >>"$LOG" 2>&1 \
    && node "$PROJ/site/scripts/build-changelog-zh.js" >>"$LOG" 2>&1 \
    || say "changelog rebuild FAILED (data.js unaffected) — see $LOG"
else
  rm -f "$PROJ/corpus/changelog/CHANGELOG.md.tmp"
  say "changelog fetch failed — keeping committed snapshot"
fi

# ---- rebuild the committed offline single-file (non-fatal; its gates re-check PII) ----
OFFLINE_OK=0
if node "$PROJ/site/scripts/build-offline.js" >>"$LOG" 2>&1; then
  OFFLINE_OK=1; say "offline single-file rebuilt: claude-code-api-requests-offline.html"
else
  say "offline rebuild FAILED (corpus/data unaffected) — see $LOG"
fi

# ---- optional commit + push (pre-commit hook re-checks PII) ----
if [ "$PUSH" = 1 ]; then
  if git -C "$PROJ" remote | grep -q .; then
    git -C "$PROJ" add corpus/versions corpus/manifest.json corpus/releases.json corpus/changelog/CHANGELOG.md
    [ "$OFFLINE_OK" = 1 ] && git -C "$PROJ" add claude-code-api-requests-offline.html
    if git -C "$PROJ" commit -m "corpus: add $GOT" >>"$LOG" 2>&1; then
      git -C "$PROJ" push >>"$LOG" 2>&1 && say "pushed: corpus: add $GOT" \
        || say "push FAILED (commit kept locally) — see $LOG"
    else
      say "nothing to commit (corpus unchanged?)"
    fi
  else
    say "--push requested but no git remote configured — skipped"
  fi
fi
exit "$rc"
