#!/bin/bash
# Self-contained corpus capture for claude-code-api-requests.
#
# Runs the version-matrix engine against THIS project's ./corpus, using the
# tracked example artifacts as the capture environment — no switching to the
# ccwrap repo, no cp. ccwrap is an EXTERNAL CLI dependency; provide it via:
#   npm i -g @hoper-j/ccwrap (→ PATH)  |  --ccwrap <path>  |  CCWRAP_BIN=<path>  |  ~/ccwrap/ccwrap
#
# ── ONE-TIME (isolated login, your own account, separate from real ~/.claude) ──
#   mkdir -p ~/.claude-demo-capture
#   CLAUDE_CONFIG_DIR=~/.claude-demo-capture claude login
#
# ── USE (args pass through to the engine) ──
#   capture/capture.sh --only "2.1.169" --refresh-versions --force --skip-preflight
#   capture/capture.sh --force --skip-preflight                  # full re-capture
#   capture/capture.sh --reclassify              # recompute status from existing full.json
#   capture/capture.sh --check                   # only check the sign-in, capture nothing
#   … --fresh-model-list                         # when another version ran last: drop the model list it left (see below)
#
# Nothing is captured while the config dir is signed out.
#
# The builds come from the registry npm is set up with, by default the official one.
# Slow networks (e.g. mainland China) may add: --registry https://registry.npmmirror.com
# (optional; used for the version list and the installs — a mirror may lag behind
# npmjs by hours).
#
# Every run ends with an automatic in-place PII sanitize of ./corpus
# (sanitize/sanitize.js, idempotent). Skip it with --no-sanitize (debug only —
# raw captures carry operator PII; the pre-commit gate will still block commits).
#
# Exit codes: the engine's own; 3 when that sanitize failed — corpus/ then holds raw identifiers
# and must not be committed; 4 when the config dir is signed out, so trying again will not help.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
PROJ="$(cd "$HERE/.." && pwd)"
CORPUS="$PROJ/corpus"
ARTIFACTS="$CORPUS/example-artifacts"
WORKDIR="/tmp/example"
CFG="${CCWRAP_DEMO_CONFIG_DIR:-$HOME/.claude-demo-capture}"
PROJECT_DIR=-private-tmp-example   # where the client keeps the workdir's memory: macOS resolves /tmp/example to /private/tmp/example

# Resolve the external `ccwrap` CLI. Install it with `npm i -g @hoper-j/ccwrap`
# (ships a prebuilt per-platform binary, lands on PATH). Discovery order:
# CCWRAP_BIN -> PATH -> ~/ccwrap/ccwrap -> sibling ../ccwrap/ccwrap -> --ccwrap arg.
# Exports CCWRAP_BIN for the engine.
ensure_ccwrap() {
  local cc="${CCWRAP_BIN:-}"
  [ -z "$cc" ] && cc="$(command -v ccwrap 2>/dev/null || true)"
  if [ -z "$cc" ]; then
    for c in "$HOME/ccwrap/ccwrap" "$PROJ/../ccwrap/ccwrap"; do
      [ -x "$c" ] && { cc="$c"; break; }
    done
  fi
  if [ -n "$cc" ] && [ -x "$cc" ]; then export CCWRAP_BIN="$cc"; return 0; fi
  for a in "$@"; do [ "$a" = "--ccwrap" ] && return 0; done   # engine gets it via --ccwrap

  cat >&2 <<EOF
ccwrap (external capture CLI) not found. Install it by one of:
  • npm (prebuilt, recommended):  npm i -g @hoper-j/ccwrap
  • build from source:  git clone https://github.com/Hoper-J/ccwrap && cd ccwrap && go build -o ccwrap ./cmd/ccwrap
  • then re-run, or pass:  --ccwrap /path/to/ccwrap   (or export CCWRAP_BIN=/path/to/ccwrap)
EOF
  exit 1
}

[ -d "$ARTIFACTS" ] || { echo "ERROR: missing example artifacts: $ARTIFACTS" >&2; exit 1; }

# isolated config must be logged in
if [ ! -d "$CFG" ] || [ -z "$(ls -A "$CFG" 2>/dev/null)" ]; then
  echo "ERROR: isolated config dir '$CFG' is missing/empty — you are not logged in there." >&2
  echo "  mkdir -p \"$CFG\"" >&2
  echo "  CLAUDE_CONFIG_DIR=\"$CFG\" claude login" >&2
  exit 1
fi

ensure_ccwrap "$@"   # resolve ccwrap (or print an install hint) before doing any work

# Build the capture workdir from the tracked example artifacts (idempotent).
# memory-snapshot belongs in CLAUDE_CONFIG_DIR, not the workdir.
mkdir -p "$WORKDIR"
cp -R "$ARTIFACTS/." "$WORKDIR/"
rm -rf "$WORKDIR/memory-snapshot" "$WORKDIR/.DS_Store"
for d in "$PROJECT_DIR" "$(cd "$WORKDIR" && pwd -P | tr / -)"; do   # the second is the same folder on macOS
  mkdir -p "$CFG/projects/$d/memory"
  cp -f "$ARTIFACTS/memory-snapshot/"*.md "$CFG/projects/$d/memory/" 2>/dev/null || true
done

# --no-sanitize and --fresh-model-list are ours, not the engine's — filter them out of the pass-through args.
# --help just prints the engine usage: skip the sanitize tail (nothing was captured).
SANITIZE=1
FRESH_LIST=0
HELP=0
CHECK=0; LIVE=1           # LIVE=0: nothing is sent, so the sign-in does not matter
PROFILE=official          # corpus default; the ambient CCWRAP_PROFILE is deliberately ignored
ARGS=()
WANT_PROFILE=0
for a in "$@"; do
  if [ "$WANT_PROFILE" = 1 ]; then PROFILE="$a"; WANT_PROFILE=0; continue; fi
  case "$a" in
    --no-sanitize) SANITIZE=0 ;;
    --fresh-model-list) FRESH_LIST=1 ;;
    --profile)     WANT_PROFILE=1 ;;        # explicit per-run override (testing only)
    --help|-h)     HELP=1; LIVE=0; ARGS+=("$a") ;;
    --check)       CHECK=1 ;;
    --reclassify|--dry-run) LIVE=0; ARGS+=("$a") ;;
    *)             ARGS+=("$a") ;;
  esac
done

# A capture run from inside a Claude Code session inherits that session's variables (its messaging
# socket, effort, entrypoint, …), and they change the request.
for v in $(env | sed -nE 's/^((CLAUDE|ANTHROPIC)[A-Z0-9_]*)=.*/\1/p'); do unset "$v"; done
export CLAUDE_CONFIG_DIR="$CFG"
# The account's claude.ai connectors are not part of the sample environment, and as remote servers
# they would be listed as connected in one capture and as still connecting in the next.
export ENABLE_CLAUDEAI_MCP_SERVERS=false
if [ "$(uname -s)" != Darwin ]; then
  # Keep the memory, and its path in the request, where macOS has them (client 2.1.234 or later;
  # an older one finds its copy in the folder it derives itself).
  export CLAUDE_CODE_PROJECT_DIR_NAME="$PROJECT_DIR"
  # The request names the shell; cron would make it /bin/sh.
  login_shell="$(getent passwd "$(id -u)" | cut -d: -f7 || true)"; [ -z "$login_shell" ] || export SHELL="$login_shell"
fi
# Captures default to the official Anthropic profile (passthrough, claude's own OAuth).
# The operator's default/ambient ccwrap profile may be a third-party gateway whose auth
# override strips the oauth-2025-04-20 beta and yields a non-faithful request — so we set
# CCWRAP_PROFILE explicitly here, IGNORING any ambient value, to keep an interactively-set
# profile from silently leaking into the corpus. Override per-run for testing only with
# `capture.sh --profile <name>` (do NOT commit non-official captures).
export CCWRAP_PROFILE="$PROFILE"

if [ "$LIVE" = 1 ]; then
  jq -e .oauthAccount "$CFG/.claude.json" > /dev/null 2>&1 \
    || { echo "error: $CFG is signed out — CLAUDE_CONFIG_DIR=\"$CFG\" claude login" >&2; exit 4; }
  [ "$CHECK" = 0 ] || { echo "[capture] signed in"; exit 0; }
fi
# The client keeps the server's model list, which names the default model, in the config dir for up to an
# hour. The server answers each build with its own list, so a build that starts from another one's takes
# that one's default model.
[ "$LIVE$FRESH_LIST" != 11 ] || rm -f "$CFG"/cache/model-catalog/*.json
echo "[capture] corpus=$CORPUS  config=$CFG  workdir=$WORKDIR  profile=$CCWRAP_PROFILE  (real ~/.claude untouched)"
rc=0
bash "$HERE/capture-version-matrix.sh" --root "$CORPUS" --workdir "$WORKDIR" ${ARGS[@]+"${ARGS[@]}"} || rc=$?

# ── auto-sanitize: fresh captures land with raw PII; scrub before anything can commit ──
# Runs even when the engine failed mid-run (partial captures are raw too).
if [ "$HELP" = 1 ]; then
  exit "$rc"
elif [ "$SANITIZE" = 1 ]; then
  echo "[capture] sanitizing corpus in place (idempotent) …"
  if ! node "$PROJ/sanitize/sanitize.js" --corpus "$CORPUS"; then
    echo "ERROR: sanitize failed — corpus may still contain raw PII; do NOT git add." >&2
    echo "       fix and re-run:  node sanitize/sanitize.js" >&2
    exit 3
  fi
else
  echo "[capture] --no-sanitize: corpus left RAW (operator PII on disk); run 'node sanitize/sanitize.js' before committing." >&2
fi
exit "$rc"
