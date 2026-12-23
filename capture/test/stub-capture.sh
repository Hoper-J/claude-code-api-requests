#!/bin/bash
# Stand-in for capture/capture.sh in the repos that run.sh sets up: it takes the same options, stores
# a prepared sample and logs the call. Files in $STUB decide how it behaves:
#
#   calls                              the log, in order: <kind> <version> [<model>] [force] [fresh-list]
#   samples/<version>[-<model>].json   what a capture stores
#   fail-<version>-<kind>[-<model>]    that capture stores nothing
#   http-<version>-<kind>[-<model>]    its first answer has the status in the file, later ones 200
#   dirty-<version>                    sanitize fails after the default capture (exit 3)
#   model-<version>                    model of the default request, claude-opus-5-5 without the file
#   signed-out                         the check of the sign-in fails (exit 4)
#   proxy                              (written here) the HTTPS_PROXY of the last capture
#
# Kinds: default, variant, probe (a repeat or a control), throwaway.
if [ "${1:-}" = --check ]; then
  [ ! -f "$STUB/signed-out" ] || { echo "error: signed out" >&2; exit 4; }
  exit 0
fi

KIND=default V="" M="" ROOT="" FORCE="" LIST=""
while [ $# -gt 0 ]; do
  case "$1" in
    --only) V=$2; shift ;;
    --model) M=$2; shift ;;
    --root) ROOT=$2; shift; KIND=probe; case "$ROOT" in */throwaway) KIND=throwaway ;; esac ;;
    --registry) shift ;;
    --variant) KIND=variant ;;
    --force) FORCE=force ;;
    --fresh-model-list) LIST=fresh-list ;;
  esac
  shift
done
CORPUS="$(cd "$(dirname "$0")/.." && pwd)/corpus"
WHICH="$V-$KIND${M:+-$M}"
echo "${HTTPS_PROXY:-}" > "$STUB/proxy"
echo "$KIND $V${M:+ $M}${FORCE:+ $FORCE}${LIST:+ $LIST}" >> "$STUB/calls"

status() { # <result> <http status> <model>
  printf '{"version":"%s","result":"%s","regime":"native","http_status":%s,"is_main_inference":true,"captured_at":"2026-01-02","model_in_request":"%s","pinned_model":"%s"}\n' \
    "$V" "$1" "$2" "$3" "$3"
}

if [ -f "$STUB/fail-$WHICH" ]; then
  echo "[  1/1] $V → ✗ fail  timeout-no-request  2s"
  [ $KIND != variant ] || exit 1
  if [ $KIND = default ]; then   # the engine lists a failed version too
    mkdir -p "$CORPUS/versions/$V"; status fail 0 "" > "$CORPUS/versions/$V/status.json"
    node "$STUB/fixture.js" manifest "$CORPUS"
  fi
  exit 0
fi

HTTP=200
if [ -f "$STUB/http-$WHICH" ]; then HTTP="$(cat "$STUB/http-$WHICH")"; rm "$STUB/http-$WHICH"; fi
SAMPLE="$STUB/samples/$V${M:+-$M}.json"
[ -f "$SAMPLE" ] || SAMPLE="$STUB/samples/$V.json"   # a model pinned once more at a handover

case $KIND in
  probe|throwaway)
    mkdir -p "$ROOT/versions/$V"
    cp "$SAMPLE" "$ROOT/versions/$V/full.json"; status ok "$HTTP" "$M" > "$ROOT/versions/$V/status.json"
    echo "{\"versions\":[\"$V\"]}" > "$ROOT/manifest.json" ;;
  variant)
    mkdir -p "$CORPUS/versions/$V/variants"
    cp "$SAMPLE" "$CORPUS/versions/$V/variants/$M.json"; status ok "$HTTP" "$M" > "$CORPUS/versions/$V/variants/$M.status.json"
    echo "variant stored — $M" ;;
  default)
    D="$CORPUS/versions/$V"
    if [ -f "$D/full.json" ] && [ -z "$FORCE" ]; then echo "[  1/1] $V  skip"; exit 0; fi
    mkdir -p "$D"
    cp "$SAMPLE" "$D/full.json"; status ok "$HTTP" "$(cat "$STUB/model-$V" 2>/dev/null || echo claude-opus-5-5)" > "$D/status.json"
    node "$STUB/fixture.js" manifest "$CORPUS"
    echo "[  1/1] $V → ✓ ok   HTTP $HTTP"
    if [ -f "$STUB/dirty-$V" ]; then echo "ERROR: sanitize failed — corpus may still contain raw PII; do NOT git add." >&2; exit 3; fi ;;
esac
exit 0
