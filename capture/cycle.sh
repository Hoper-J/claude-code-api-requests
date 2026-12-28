#!/bin/bash
# capture/cycle.sh — one capture cycle for one or more versions.
#
#   capture/cycle.sh <version> [<version>…] [--controls all|canonical|none] [--force-attribution]
#
# For each version, oldest first and in ONE window:
#   1. the default request (skipped when a 200 sample already exists)
#   2. the pinned-model variants: per model family, the generation that is current at that
#      version, and at a handover the outgoing model once more
#      (`node site/scripts/attribute.js <version> --variants`)
#      — a sample of 1 or 2 that lost the MCP connect race ("still connecting") is taken once
#      more after an idle pause
#   3. on every axis whose step from the previous version shows a change:
#        repeat  — this build, captured once more
#        control — the PREVIOUS build, same model, captured now
#      from which `site/scripts/attribute.js` classifies every changed item as version / server /
#      unstable into corpus/versions/<v>/attribution.json. It takes both captures; with one of
#      them missing nothing is written and the version stays unfinished. A control that differs
#      from its stored sample, or a repeat that differs from the new one, is kept (sanitized)
#      under versions/<v>/controls/ or versions/<v>/repeats/ as the evidence; the rest is
#      discarded. Model-handover steps are skipped — the model accounts for those.
#
# Every run shares one client config dir, and the client caches its feature flags there. The first
# run of a build after another one goes out with the flags that one left, and only then fetches its
# own. The server's model list, which names the default model, is cached there as well, for up to an
# hour and whichever build it was meant for. So each change of build starts with a throwaway run that
# drops the list, and the repeats of all axes come before the first control.
#
# Idempotent: existing 200 samples and attributions are left alone, so a run that was cut short
# resumes where it stopped. A version whose cycle completed is stamped in
# corpus/_cache/cycle-done/ (machine-local); the watcher keeps re-running those without a stamp.
# A version that is to stay without the pinned models goes into DEFAULT_ONLY in
# site/scripts/lib/corpus.js. Captures go through capture.sh (official profile, isolated config
# dir); the npm registry is pinned to npmjs for the version list and installs.
#
# Exit codes: 0 = every version is complete; 1 = something is still missing, or another run holds
#             the lock; 2 = bad usage; 3 = sanitize failed: corpus/ holds raw identifiers, do NOT
#             commit.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PROJ="$(cd "$HERE/.." && pwd)"
CORPUS="$PROJ/corpus"
ATTRIBUTE="$PROJ/site/scripts/attribute.js"
REG="https://registry.npmjs.org"
PAUSE=20          # seconds between captures
LIMIT=2700        # cut a run off after this long: above the engine's own limits (1800 s for the install, 600 s for the capture)

CONTROLS=all; FORCE_ATTR=0; VERSIONS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --controls) CONTROLS="${2:-}"; shift; [ $# -gt 0 ] && shift ;;
    --force-attribution) FORCE_ATTR=1; shift ;;
    --help|-h) awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$0"; exit 0 ;;
    --*) echo "cycle: unknown option $1" >&2; exit 2 ;;
    *) VERSIONS+=("$1"); shift ;;
  esac
done
[ "${#VERSIONS[@]}" -gt 0 ] || { echo "usage: capture/cycle.sh <version> [<version>…] [--controls all|canonical|none] [--force-attribution]" >&2; exit 2; }
case "$CONTROLS" in all|canonical|none) ;; *) echo "cycle: --controls must be all, canonical or none" >&2; exit 2 ;; esac
VERSIONS=($(printf '%s\n' "${VERSIONS[@]}" | sort -uV))   # a step is attributed against the version before it

cd "$PROJ" || exit 1
mkdir -p "$CORPUS/_cache"
. "$HERE/lock.sh"
take_lock "$CORPUS/_cache/watch.lock" || { echo "cycle: $LOCK_NOTE" >&2; exit 1; }
TMP="$(mktemp -d /tmp/cycle.XXXXXX)" || { release_lock; exit 1; }
trap 'rm -rf "$TMP"; release_lock' EXIT
timeout 60 bash "$HERE/capture.sh" --check || exit 1   # signed in?
OUT="$TMP/output"
START=$(date +%s)
say() { printf '[cycle %s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
DIRTY=0           # 1 once sanitize failed: stop, nothing may be captured on top or committed
LAST=""           # the build that ran last in the config dir, as far as this script knows

# sample_ok <sample.json> <status.json>  → 0 when the stored sample is an HTTP 200
sample_ok() { [ -f "$1" ] && [ -f "$2" ] && [ "$(jq -r '.http_status // 0' "$2" 2>/dev/null)" = 200 ]; }
has_sc() { grep -q 'still connecting' "$1" 2>/dev/null; }
slug() { printf '%s' "$1" | sed 's/\[1m\]/-1m/; s/[^A-Za-z0-9._-]/-/g'; }

# run_capture <capture.sh options…>  → its exit status; prints the lines worth having in the log
run_capture() {
  local rc
  # output to a file, not a pipe: an install that outlives a cut-off run would hold the pipe open
  timeout -k 30 "$LIMIT" bash "$HERE/capture.sh" "$@" --registry "$REG" --skip-preflight < /dev/null > "$OUT" 2>&1; rc=$?
  grep -E '✓ ok|✗|variant stored|error:|ERROR:' "$OUT" | head -2 | cut -c1-160
  case "$rc" in
    3) DIRTY=1 ;;
    124|137) say "cut off after ${LIMIT}s: $*" ;;
  esac
  return "$rc"
}
# switch_to <version>  → a throwaway run of that build when another one ran last (see above); three tries
switch_to() {
  local n w="$TMP/throwaway"
  [ "$LAST" != "$1" ] || return 0
  for n in 1 2 3; do
    rm -rf "$w"
    if run_capture --only "$1" --root "$w" --no-sanitize --fresh-model-list && sample_ok "$w/versions/$1/full.json" "$w/versions/$1/status.json"; then
      rm -rf "$w"; LAST="$1"; sleep "$PAUSE"; return 0
    fi
    [ "$n" -lt 3 ] || break
    say "retry throwaway run of $1 ($n)"; sleep 45
  done
  say "throwaway run of $1: FAILED"; return 1
}
# attempt <label> <sample.json> <status.json> <capture.sh options…>  → 0 once a 200 sample is stored; three tries
attempt() {
  local label=$1 sample=$2 status=$3 n; shift 3
  switch_to "$V" || { say "$label: FAILED"; return 1; }
  for n in 1 2 3; do
    rm -f "$D/claude-wrapper.sh"      # a rewritten wrapper can keep a poisoned inode
    run_capture "$@" && sample_ok "$sample" "$status" && return 0
    [ "$DIRTY" = 0 ] && [ "$n" -lt 3 ] || break
    say "retry $label ($n)"; sleep 45
  done
  say "$label: FAILED"; return 1
}
# take <the same>  → attempt, and once more after an idle pause when the sample lost the MCP connect race
take() {
  attempt "$@" || return 1
  if has_sc "$2"; then say "$1: still-connecting — one idle re-capture"; sleep 30; attempt "$@" || return 1; fi
  sleep "$PAUSE"
}
# probe <root> <version> [<model>]  → a sanitized 200 sample at <root>/versions/<version>/full.json
probe() {
  local root=$1 V=$2 M=${3:-}
  switch_to "$V" || return 1
  run_capture --only "$V" --root "$root" --no-sanitize ${M:+--model "$M"} || return 1
  sample_ok "$root/versions/$V/full.json" "$root/versions/$V/status.json" || return 1
  node "$PROJ/sanitize/sanitize.js" --corpus "$root" > "$OUT" 2>&1 || { tail -3 "$OUT"; return 1; }
}
plan() { printf '%s' "$PLAN" | jq -r --arg a "$AXIS" ".axes[\$a].$1 // empty"; }
count() { printf '%s' "$RESULT" | jq -r ".counts.$1"; }

# cycle_version <version>  → 0 when everything it needs is captured and attributed
cycle_version() {
  local V=$1 D="$CORPUS/versions/$1" missing=0 MODELS M S PLAN AXIS PREV RESULT KIND BUILD P todo
  # ---- 1. default request ----
  if sample_ok "$D/full.json" "$D/status.json"; then say "$V default: have a 200 sample"
  # --force: without it the engine skips a version once an error response (401, 429, 529) is stored
  else take "$V default" "$D/full.json" "$D/status.json" --only "$V" --refresh-versions --force || return 1; fi

  # ---- 2. pinned-model variants ----
  MODELS="$(node "$ATTRIBUTE" "$V" --variants)" || { say "$V: no list of variants"; return 1; }
  while IFS= read -r M; do
    [ -n "$M" ] || continue
    S="$D/variants/$(slug "$M")"
    if sample_ok "$S.json" "$S.status.json"; then say "$V $M: have a 200 sample"; continue; fi
    take "$V $M" "$S.json" "$S.status.json" --only "$V" --variant --model "$M" || missing=1
    [ "$DIRTY" = 0 ] || return 1
  done <<< "$MODELS"

  # ---- 3. attribution: repeat + control on every axis that changed ----
  if [ "$CONTROLS" = none ]; then say "$V: attribution skipped (--controls none)"; return "$missing"; fi
  PLAN="$(node "$ATTRIBUTE" "$V" --plan --json)" || { say "$V: no plan"; return 1; }
  AXIS=canonical
  [ -n "$(plan sample)" ] || { say "$V: not in the manifest — capture/capture.sh --reclassify rebuilds it"; return 1; }
  node "$ATTRIBUTE" "$V" --prune || return 1   # an attribution against another predecessor is redone below
  todo=()
  for AXIS in $(printf '%s' "$PLAN" | jq -r '.axes | keys_unsorted[]'); do
    [ "$CONTROLS" = canonical ] && [ "$AXIS" != canonical ] && continue
    PREV="$(plan prev)"
    if [ -z "$PREV" ] || [ -n "$(plan same_as)" ]; then continue; fi
    if [ "$(plan handover)" = true ]; then say "$V $AXIS: model handover — not attributed"; continue; fi
    if [ "$(plan changed)" = 0 ]; then say "$V $AXIS: no change vs $PREV"; continue; fi
    if [ "$FORCE_ATTR" = 0 ] && jq -e --arg a "$AXIS" '.axes[$a] | .control and .repeat' "$D/attribution.json" > /dev/null 2>&1; then say "$V $AXIS: already attributed"; continue; fi
    todo+=("$AXIS")
  done
  [ "${#todo[@]}" -gt 0 ] || return "$missing"
  P="$TMP/$V"
  for KIND in repeat control; do
    for AXIS in "${todo[@]}"; do
      if [ "$KIND" = repeat ]; then BUILD="$V"; else BUILD="$(plan prev)"; [ -f "$P/$AXIS/repeat.at" ] || continue; fi
      sleep "$PAUSE"
      if probe "$P/$AXIS/$KIND" "$BUILD" "$(plan pin)"; then echo $(( $(date +%s) - START )) > "$P/$AXIS/$KIND.at"
      else say "$V $AXIS: $KIND capture of $BUILD failed"; missing=1; fi
    done
  done
  for AXIS in "${todo[@]}"; do
    if [ ! -f "$P/$AXIS/repeat.at" ] || [ ! -f "$P/$AXIS/control.at" ]; then continue; fi
    PREV="$(plan prev)"
    RESULT="$(node "$ATTRIBUTE" "$V" --axis "$AXIS" --write --json \
      --repeat "$P/$AXIS/repeat/versions/$V/full.json" --offset-repeat "$(cat "$P/$AXIS/repeat.at")" \
      --control "$P/$AXIS/control/versions/$PREV/full.json" --offset-control "$(cat "$P/$AXIS/control.at")")" \
      || { say "$V $AXIS: attribution failed"; missing=1; continue; }
    say "$V $AXIS vs $PREV: version $(count version) · server $(count server) · unstable $(count unstable) · unverified $(count unverified)"
    # keep the evidence only where it shows something
    rm -f "$D/controls/$AXIS.json" "$D/repeats/$AXIS.json"
    if [ "$(count server)" != 0 ]; then mkdir -p "$D/controls"; cp "$P/$AXIS/control/versions/$PREV/full.json" "$D/controls/$AXIS.json"; fi
    if [ "$(count unstable)" != 0 ]; then mkdir -p "$D/repeats"; cp "$P/$AXIS/repeat/versions/$V/full.json" "$D/repeats/$AXIS.json"; fi
  done
  rm -rf "$P"
  return "$missing"
}

fail=0
for V in "${VERSIONS[@]}"; do
  say "######## $V"
  cycle_version "$V"; done_rc=$?
  # capture.sh sanitizes after every run, but one that was cut off never got that far
  if [ "$DIRTY" = 0 ] && ! node "$PROJ/sanitize/sanitize.js" > "$OUT" 2>&1; then DIRTY=1; tail -5 "$OUT"; fi
  [ "$DIRTY" = 0 ] || break
  if [ "$done_rc" != 0 ]; then fail=1
  elif [ "$CONTROLS" != none ]; then mkdir -p "$CORPUS/_cache/cycle-done" && : > "$CORPUS/_cache/cycle-done/$V"; fi
done

if [ "$DIRTY" = 1 ]; then say "sanitize FAILED — corpus/ holds raw identifiers, do NOT commit; node sanitize/sanitize.js --check lists them"; exit 3; fi
say "done — fail=$fail · window $(( $(date +%s) - START ))s"
exit "$fail"
