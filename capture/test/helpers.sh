# Helpers for scenarios.sh, sourced by run.sh.
#   $E      the scenario's repo; $E/log collects what the scripts print
#   $STUB   what its stand-in for capture.sh reads and writes (see stub-capture.sh)
SONNET=claude-sonnet-5-5 HAIKU=claude-haiku-5-5 FABLE=claude-fable-5-2   # what a cycle pins at 2.1.333–2.1.339

# new_repo   the scripts of this working tree, a stand-in for the captures and for the slow builds
new_repo() {
  local f
  mkdir -p "$E/capture" "$E/site/public" "$STUB"
  cp "$REPO/capture/cycle.sh" "$REPO/capture/lock.sh" "$REPO/capture/watch-versions.sh" "$E/capture/"
  cp "$HERE/stub-capture.sh" "$E/capture/capture.sh"
  cp "$HERE/fixture.js" "$STUB/"
  cp -R "$REPO/site/scripts" "$E/site/"
  cp -R "$REPO/sanitize" "$E/"
  for f in build-offline build-changelog build-changelog-zh; do
    echo "require('fs').appendFileSync(process.env.STUB + '/calls', '$f\n')" > "$E/site/scripts/$f.js"
  done
  node "$HERE/fixture.js" corpus "$E" "$STUB"
  LOCK="$E/corpus/_cache/watch.lock"
  forget
}
on_npm() { # <version…>   what npm lists, every version released on the same day
  printf '%s\n' "$@" | jq -R . | jq -s . > "$STUB/npm.json"
  jq 'map({ (.): "2026-01-02T03:04:05.678Z" }) | add' "$STUB/npm.json" > "$STUB/npm-time.json"
}

cycle()   { ( cd "$E" && bash capture/cycle.sh "$@" ) >> "$E/log" 2>&1; }
watcher() { ( cd "$E" && bash capture/watch-versions.sh "$@" ) >> "$E/log" 2>&1; }

# The log of the stand-in: forget it, count its lines that match, or show the order of its steps.
forget()   { : > "$STUB/calls"; }
captured() { grep -cE "$1" "$STUB/calls"; }
nothing_captured() { [ ! -s "$STUB/calls" ]; }
steps()    { cut -d' ' -f1,2 "$STUB/calls" | uniq | tr '\n' ' ' | sed 's/ $//'; }

complete()    { [ -f "$E/corpus/_cache/cycle-done/$1" ]; }
unfinished()  { ( cd "$E" && node site/scripts/attribute.js --unfinished corpus/_cache/cycle-done | xargs ); }
attribution() { jq -c "$2" "$E/corpus/versions/$1/attribution.json" 2> /dev/null; }   # <version> <jq filter>
logged()      { grep -q -- "$1" "$E/log"; }

wait_for() { # <condition>   up to a minute
  local i
  for i in $(seq 1 600); do ! eval "$1" || return 0; /bin/sleep 0.1; done
  return 1
}

check() { # <what should be the case> <condition>
  if eval "$2"; then echo "  ok    $1"; else echo "  FAIL  $1"; echo "        $2"; FAILED=1; fi
}
