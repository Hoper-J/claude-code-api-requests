#!/bin/bash
# Offline tests for the capture scripts: the control flow of cycle.sh and watch-versions.sh, and the
# few things capture.sh decides itself.
#
#   capture/test/run.sh                       every scenario, side by side
#   capture/test/run.sh locks outage          only these
#   capture/test/run.sh --list                their names
#   TEST_BASH=/bin/bash capture/test/run.sh   run everything under another bash (macOS ships 3.2)
#
# Every scenario in scenarios.sh gets a small repo of its own: the scripts of this working tree, a
# made-up corpus (fixture.js) and a stand-in for capture.sh (stub-capture.sh). npm, curl and sleep are
# replaced as well, so nothing is downloaded, sent or waited for, and no account is needed. Not covered:
# real captures (sign-in, network, ccwrap, the engine), what a request says, the masking rules.
#
# Needs what the scripts need: node, jq and timeout (macOS: brew install coreutils).
# Exit codes: 0 = everything passed; 1 = something failed, its folder is kept and named; 2 = bad usage.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
LIMIT=300   # seconds per scenario, so that a hanging one fails instead of holding up the rest

ALL="$(sed -nE 's/^([a-z_]+)\(\) \{ *# .*/\1/p' "$HERE/scenarios.sh")"
describe() { sed -nE "s/^$1\(\) \{ *# (.*)/\1/p" "$HERE/scenarios.sh"; }

# ---- one scenario, in a process of its own: run.sh --one <name> <folder> ----
if [ "${1:-}" = --one ]; then
  E="$3/repo"; export STUB="$3/stub"; FAILED=0
  . "$HERE/helpers.sh"; . "$HERE/scenarios.sh"
  "$2"
  if [ "$FAILED" = 1 ] && [ -s "$E/log" ]; then
    echo "        the scripts' own output ended with:"; tail -n 25 "$E/log" | sed 's/^/        | /'
  fi
  exit "$FAILED"
fi

# ---- which ones ----
case "${1:-}" in
  --list) for name in $ALL; do printf '%-24s %s\n' "$name" "$(describe "$name")"; done; exit 0 ;;
  --help|-h) awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$0"; exit 0 ;;
esac
RUN="${*:-$ALL}"
for name in $RUN; do
  case " $(echo $ALL) " in   # not "printf | grep -q": a closed pipe would count as a failure (pipefail)
    *" $name "*) ;;
    *) echo "no scenario \"$name\" — run.sh --list names them" >&2; exit 2 ;;
  esac
done
for tool in node jq timeout; do
  command -v $tool > /dev/null || { echo "$tool is missing" >&2; exit 2; }
done
SH="${TEST_BASH:-$(command -v bash)}"
[ -x "$SH" ] || { echo "no such bash: $SH" >&2; exit 2; }

# ---- commands the scripts must not really run ----
W="$(mktemp -d "${TMPDIR:-/tmp}/capture-test.XXXXXX")" || exit 2
mkdir "$W/bin"
ln -s "$SH" "$W/bin/bash"
printf '#!/bin/sh\nexit 0\n' > "$W/bin/sleep"
printf '#!/bin/sh\nexit 22\n' > "$W/bin/curl"
printf '#!/bin/sh\n[ ! -f "$STUB/npm-down" ] || exit 1\ncase " $* " in *" time "*) cat "$STUB/npm-time.json" ;; *) cat "$STUB/npm.json" ;; esac\n' > "$W/bin/npm"
chmod +x "$W/bin/sleep" "$W/bin/curl" "$W/bin/npm"
export PATH="$W/bin:$PATH"

# ---- run, then report in order ----
for name in $RUN; do
  mkdir "$W/$name"
  { timeout -k 10 "$LIMIT" bash "$0" --one "$name" "$W/$name" > "$W/$name.out" 2>&1; echo $? > "$W/$name.rc"; } &
done
wait
failed=""
for name in $RUN; do
  echo "$name — $(describe "$name")"
  cat "$W/$name.out"
  rc="$(cat "$W/$name.rc")"
  [ "$rc" != 124 ] && [ "$rc" != 137 ] || echo "  FAIL  cut off after $LIMIT s"
  [ "$rc" = 0 ] || failed="$failed $name"
done
echo
checks="$(cat "$W"/*.out | grep -cE '^  (ok|FAIL) ')"
echo "bash $("$SH" -c 'echo $BASH_VERSION') · $(echo $RUN | wc -w | tr -d ' ') scenarios · $checks checks"
if [ -n "$failed" ]; then echo "FAILED:$failed   (kept in $W)"; exit 1; fi
rm -rf "$W"
echo "all passed"
