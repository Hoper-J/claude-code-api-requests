# The scenarios, sourced by run.sh. One function each, "<name>() { # <what it is about>"; run.sh finds
# them by that line. The corpus starts with 2.1.329, 2.1.331 and 2.1.332, all complete.

# ==== cycle.sh: a version from start to finish ====

complete_cycle() { # one new version, nothing goes wrong
  new_repo; export HTTPS_PROXY=http://proxy.example:3128
  cycle 2.1.333; rc=$?
  check "exit 0, the version is marked complete" '[ $rc = 0 ] && complete 2.1.333'
  check "a throwaway run at each change of build, all repeats before the first control" \
    '[ "$(steps)" = "throwaway 2.1.333 default 2.1.333 variant 2.1.333 probe 2.1.333 throwaway 2.1.332 probe 2.1.332" ]'
  check "one repeat and one control for each of the four axes" '[ "$(captured "^probe 2.1.333")" = 4 ] && [ "$(captured "^probe 2.1.332")" = 4 ]'
  check "every throwaway run drops the cached model list, no other run does" '[ "$(captured fresh-list)" = 2 ] && [ "$(captured "^throwaway .*fresh-list")" = 2 ]'
  check "every axis is compared with the version before" '[ "$(attribution 2.1.333 "[.axes[] | .prev, .control, .repeat] | unique")" = "[true,\"2.1.332\"]" ]'
  check "the new line counts as a change of the build" '[ "$(attribution 2.1.333 "[.axes[].counts.version] | unique")" = "[1]" ]'
  check "the lock is released" '[ ! -e "$LOCK" ]'
  check "the proxy set in the shell reaches the captures" 'grep -qx "$HTTPS_PROXY" "$STUB/proxy"'
  forget; cycle 2.1.333; rc=$?
  check "a second run captures nothing, not even a throwaway" '[ $rc = 0 ] && nothing_captured'
}

out_of_order() { # versions named newest first
  new_repo
  cycle 2.1.334 2.1.333; rc=$?
  check "they are taken oldest first, each compared with the one before" \
    '[ $rc = 0 ] && [ "$(attribution 2.1.334 .axes.canonical.prev)" = "\"2.1.333\"" ] && [ -z "$(unfinished)" ]'
}

model_handover() { # the default model changes with a build
  new_repo
  echo claude-opus-5-6 > "$STUB/model-2.1.333"; echo claude-opus-5-6 > "$STUB/model-2.1.334"
  cycle 2.1.333 2.1.334; rc=$?
  check "the old default model is pinned once more on the new build" \
    '[ $rc = 0 ] && complete 2.1.333 && [ -f "$E/corpus/versions/2.1.333/variants/claude-opus-5-5.json" ] && [ "$(captured "^variant 2.1.333")" = 4 ]'
  check "the default request is not attributed at that step, the other axes are" \
    'logged "2.1.333 canonical: model handover" && [ "$(attribution 2.1.333 ".axes | keys")" = "[\"fable\",\"haiku\",\"sonnet\"]" ]'
  check "the version after it is an ordinary one again" \
    '[ "$(captured "^variant 2.1.334")" = 3 ] && [ "$(attribution 2.1.334 ".axes | length")" = 4 ] && [ -z "$(unfinished)" ]'
}

default_only() { # a version that stays without the pinned models (DEFAULT_ONLY in lib/corpus.js)
  new_repo
  cp "$STUB/samples/2.1.332.json" "$STUB/samples/2.1.323.json"
  cycle 2.1.323; rc=$?
  check "the default request is all it takes to complete it" '[ $rc = 0 ] && complete 2.1.323 && [ "$(captured "^default 2.1.323")" = 1 ] && [ "$(captured "^variant")" = 0 ]'
}

# ==== cycle.sh: a capture goes wrong ====

control_fails() { # one control keeps failing
  new_repo
  touch "$STUB/fail-2.1.332-probe-$SONNET"
  cycle 2.1.333; rc=$?
  check "exit 1, the version stays unfinished" '[ $rc = 1 ] && ! complete 2.1.333'
  check "nothing is stored for that axis, the other three are" '[ "$(attribution 2.1.333 ".axes | keys")" = "[\"canonical\",\"fable\",\"haiku\"]" ]'
  rm "$STUB/fail-2.1.332-probe-$SONNET"; forget; cycle 2.1.333; rc=$?
  check "the next run takes just the missing pair and completes" '[ $rc = 0 ] && complete 2.1.333 && [ "$(captured "^probe")" = 2 ] && [ "$(captured .)" = 4 ]'
}

repeat_fails() { # one repeat keeps failing
  new_repo
  touch "$STUB/fail-2.1.333-probe"
  cycle 2.1.333; rc=$?
  check "exit 1, unfinished, nothing stored for that axis" '[ $rc = 1 ] && ! complete 2.1.333 && [ "$(attribution 2.1.333 .axes.canonical)" = null ]'
  check "its control is not taken for nothing" '[ "$(captured "^probe 2.1.332$")" = 0 ] && [ "$(captured "^probe 2.1.332 claude")" = 3 ]'
}

error_answer() { # the first answers are errors (429, 529)
  new_repo
  echo 429 > "$STUB/http-2.1.333-throwaway"; echo 429 > "$STUB/http-2.1.333-default"; echo 529 > "$STUB/http-2.1.333-variant-$HAIKU"
  cycle 2.1.333; rc=$?
  check "each is tried again, and the cycle completes" \
    '[ $rc = 0 ] && complete 2.1.333 && [ "$(captured "^throwaway 2.1.333")" = 2 ] && [ "$(captured "^default 2.1.333")" = 2 ] && [ "$(captured "^variant 2.1.333 $HAIKU")" = 2 ]'
  check "the default request with --force, or the stored error would stay" '[ "$(captured "^default 2.1.333 force")" = 2 ]'
}

hanging_capture() { # a capture that never ends
  new_repo
  printf '#!/bin/bash\n[ "$1" != --check ] || exit 0\nwhile :; do /bin/sleep 1; done\n' > "$E/capture/capture.sh"
  sed 's/^LIMIT=[0-9]*/LIMIT=1/' "$REPO/capture/cycle.sh" > "$E/capture/cycle.sh"
  cycle 2.1.333; rc=$?
  check "it is cut off and logged, three times, then exit 1" '[ $rc = 1 ] && [ "$(grep -c "cut off after 1s" "$E/log")" = 3 ]'
}

throwaway_fails() { # the throwaway run keeps failing
  new_repo
  touch "$STUB/fail-2.1.333-throwaway"
  cycle 2.1.333; rc=$?
  check "three tries, then no sample is taken on the flags of another build" '[ $rc = 1 ] && [ "$(captured "^throwaway")" = 3 ] && [ "$(captured .)" = 3 ] && ! complete 2.1.333'
  rm "$STUB/fail-2.1.333-throwaway"; touch "$STUB/fail-2.1.332-throwaway"
  cycle 2.1.333; rc=$?
  check "before the controls: the samples are kept, nothing is attributed, unfinished" \
    '[ $rc = 1 ] && [ -f "$E/corpus/versions/2.1.333/full.json" ] && [ ! -e "$E/corpus/versions/2.1.333/attribution.json" ] && ! complete 2.1.333'
}

sanitize_fails() { # sanitize fails after a capture
  new_repo
  touch "$STUB/dirty-2.1.333"
  cycle 2.1.333 2.1.334; rc=$?
  check "exit 3 at once, nothing is captured on top" '[ $rc = 3 ] && ! complete 2.1.333 && [ "$(steps)" = "throwaway 2.1.333 default 2.1.333" ]'
  check "the log says not to commit" 'logged "do NOT commit"'
}

signed_out() { # the capture folder is signed out
  new_repo
  touch "$STUB/signed-out"
  cycle 2.1.333; rc=$?
  check "it stops before the first capture and releases the lock" '[ $rc = 1 ] && nothing_captured && [ ! -e "$LOCK" ]'
}

# ==== a version is captured later than the one after it ====

late_version() { # a version in between is captured later
  new_repo
  touch "$STUB/fail-2.1.333-default"
  cycle 2.1.333 2.1.334
  check "2.1.334 is first compared with 2.1.332" '[ "$(attribution 2.1.334 .axes.canonical.prev)" = "\"2.1.332\"" ] && complete 2.1.334 && [ "$(unfinished)" = 2.1.333 ]'
  rm "$STUB/fail-2.1.333-default"; cycle 2.1.333
  check "once 2.1.333 is there, 2.1.334 counts as unfinished again" '[ "$(unfinished)" = 2.1.334 ]'
  check "and its outdated verdicts are ignored" \
    '[ "$(cd "$E" && node -p "require(\"./site/scripts/lib/attribution.js\").attributionOf(\"corpus\", \"2.1.334\", \"canonical\", \"2.1.333\")")" = null ]'
  cycle 2.1.334
  check "until it has been compared with 2.1.333" '[ "$(attribution 2.1.334 "[.axes[].prev] | unique")" = "[\"2.1.333\"]" ] && [ -z "$(unfinished)" ]'
}

late_version_equal() { # that late version leaves no change in the step after it
  new_repo
  touch "$STUB/fail-2.1.333-default"
  cycle 2.1.333 2.1.334
  rm "$STUB/fail-2.1.333-default"
  for m in "" "-$SONNET" "-$HAIKU" "-$FABLE"; do cp "$STUB/samples/2.1.334$m.json" "$STUB/samples/2.1.333$m.json"; done
  cycle 2.1.333; cycle 2.1.334; rc=$?
  check "the outdated attribution goes, and the version is complete" '[ $rc = 0 ] && [ ! -e "$E/corpus/versions/2.1.334/attribution.json" ] && [ -z "$(unfinished)" ]'
}

# ==== one run at a time ====

locks() { # another run holds the lock, or once did
  new_repo; on_npm 2.1.332
  mkdir "$LOCK"; cycle 2.1.333; rc=$?
  check "a lock directory from before the PID locks: refused, saying what to do" '[ $rc = 1 ] && logged "older version of this script" && [ -d "$LOCK" ]'
  watcher; rc=$?
  check "by the watcher as well" '[ $rc = 1 ] && nothing_captured'
  rmdir "$LOCK"
  echo 999999 > "$LOCK"; cycle 2.1.333; rc=$?
  check "its owner is gone: taken over" '[ $rc = 0 ] && complete 2.1.333 && [ ! -e "$LOCK" ]'
  printf 'while [ ! -f "$1" ]; do /bin/sleep 0.1; done\n' > "$E/cycle.sh"   # any process of that name will do
  sh "$E/cycle.sh" "$E/stop" & owner=$!
  echo "$owner" > "$LOCK"
  cycle 2.1.334; rc=$?; watcher; rc2=$?
  check "its owner is alive: cycle.sh exits 1, the watcher 0, the lock stays" '[ $rc = 1 ] && [ $rc2 = 0 ] && [ "$(cat "$LOCK")" = "$owner" ]'
  touch "$E/stop"; wait "$owner"
}

watcher_killed() { # the watcher is killed while its cycle goes on
  new_repo; on_npm 2.1.332 2.1.333
  mv "$E/capture/capture.sh" "$E/capture/stand-in.sh"
  cat > "$E/capture/capture.sh" <<'WAIT'
#!/bin/bash
touch "$STUB/busy"
while [ ! -f "$STUB/go" ]; do /bin/sleep 0.1; done
exec bash "$(dirname "$0")/stand-in.sh" "$@"
WAIT
  ( cd "$E" && exec bash capture/watch-versions.sh ) >> "$E/log" 2>&1 & watcher_pid=$!
  wait_for '[ -f "$STUB/busy" ]'
  cycle_pid="$(cat "$LOCK")"
  kill -9 "$watcher_pid"; wait "$watcher_pid" 2> /dev/null
  check "the lock names the cycle, not the watcher" '[ "$cycle_pid" != "$watcher_pid" ] && [[ "$(ps -p "$cycle_pid" -o command=)" == *cycle.sh* ]]'
  watcher; rc=$?
  check "a new run stays out while that cycle is capturing" '[ $rc = 0 ] && logged "in progress (pid $cycle_pid)" && [ "$(cat "$LOCK")" = "$cycle_pid" ]'
  touch "$STUB/go"; wait_for '! ps -p "$cycle_pid" > /dev/null'
  check "the cycle still completes" 'complete 2.1.333'
  watcher; rc=$?
  check "and the next run takes over" '[ $rc = 0 ] && [ ! -e "$LOCK" ]'
}

# ==== watch-versions.sh ====

variant_keeps_failing() { # everything but one pinned model can be captured
  new_repo; on_npm 2.1.332 2.1.333
  touch "$STUB/fail-2.1.333-variant-$FABLE"
  watcher; rc=$?
  check "exit 1, but what was captured is in the rebuilt site data" \
    '[ $rc = 1 ] && logged "data.js rebuilt: 2.1.333" && grep -q "2.1.333" "$E/site/public/data.js" && [ "$(captured "^build-offline")" = 1 ]'
  check "the release dates of the versions in the corpus are stored, and of no other" \
    '[ "$(jq -c ".released | keys" "$E/corpus/releases.json")" = "[\"2.1.332\",\"2.1.333\"]" ]'
  forget; : > "$E/log"; watcher; rc=$?
  check "the next run tries that one only and rebuilds nothing" '[ $rc = 1 ] && [ "$(captured "^variant 2.1.333 $FABLE")" = 3 ] && [ "$(captured "^throwaway")" = 1 ] && [ "$(captured .)" = 4 ]'
  rm "$STUB/fail-2.1.333-variant-$FABLE"; watcher; rc=$?
  check "it completes once that works" '[ $rc = 0 ] && complete 2.1.333'
  : > "$E/log"; watcher; rc=$?
  check "and then there is nothing to do" '[ $rc = 0 ] && logged "up to date" && [ ! -e "$LOCK" ]'
}

outage() { # nothing can be captured for a while, seven versions pile up
  new_repo; on_npm 2.1.332 2.1.333 2.1.334 2.1.335 2.1.336 2.1.337 2.1.338 2.1.339
  touch "$STUB/npm-down"; watcher; rc=$?
  check "npm cannot be reached: exit 0, tried again next time" '[ $rc = 0 ] && nothing_captured && [ ! -e "$LOCK" ]'
  rm "$STUB/npm-down"
  for n in 3 4 5 6 7 8 9; do touch "$STUB/fail-2.1.33$n-default"; done
  watcher; rc=$?
  check "captures fail: a run costs the newest five versions, not all" '[ $rc = 1 ] && [ "$(captured "^default")" = 15 ] && logged "in later runs: 2.1.333 2.1.334"'
  rm "$STUB"/fail-* "$STUB/npm-time.json"; watcher; watcher; watcher; rc=$?
  check "afterwards the backlog drains, every version compared with the one before; missing release dates don't stop it" \
    '[ $rc = 0 ] && logged "release dates not refreshed" && [ -z "$(unfinished)" ] && complete 2.1.333 && [ "$(attribution 2.1.335 .axes.sonnet.prev)" = "\"2.1.334\"" ]'
}

sanitize_fails_in_watcher() { # sanitize fails while the watcher runs
  new_repo; on_npm 2.1.332 2.1.333
  touch "$STUB/dirty-2.1.333"
  watcher --push; rc=$?
  check "exit 1, nothing is rebuilt" '[ $rc = 1 ] && [ "$(captured "^build")" = 0 ] && [ ! -e "$E/site/public/data.js" ]'
}

launchd_job() { # the schedule that --install-launchd writes
  new_repo; export HOME="$E/home"
  job="$HOME/Library/LaunchAgents/com.lineage.watch-versions.plist"
  watcher --install-launchd; rc=$?
  check "an hourly job that does not push" '[ $rc = 0 ] && grep -q "<integer>3600</integer>" "$job" && grep -q "watch-versions.sh</string>" "$job" && ! grep -q -- --push "$job"'
  watcher --install-launchd 900 --push; rc=$?
  check "it does when asked to, and the interval can be set" '[ $rc = 0 ] && grep -q "<integer>900</integer>" "$job" && grep -q "<string>--push</string>" "$job"'
  watcher --install-launchd hourly; rc=$?
  check "exit 2 for anything else; nothing is captured" '[ $rc = 2 ] && nothing_captured'
}

# ==== capture.sh itself, in front of a stand-in for the engine ====

# real_capture <options…>   the real capture.sh; $E/args and $E/env show what the engine was given
real_capture() {
  if [ ! -d "$E/capture" ]; then
    mkdir -p "$E/capture" "$E/corpus/_cache" "$E/config/cache/model-catalog" "$STUB"
    cp -R "$REPO/corpus/example-artifacts" "$E/corpus/"
    sed "s#^WORKDIR=.*#WORKDIR=$E/workdir#" "$REPO/capture/capture.sh" > "$E/capture/capture.sh"
    grep -qx "WORKDIR=$E/workdir" "$E/capture/capture.sh" || { echo "  FAIL  capture.sh would use the real /tmp/example"; exit 1; }
    printf '#!/bin/bash\necho "$*" > "$ENGINE/args"; env > "$ENGINE/env"\n' > "$E/capture/capture-version-matrix.sh"
    printf '#!/bin/sh\nexit 0\n' > "$STUB/ccwrap"; chmod +x "$STUB/ccwrap"
    echo '{"oauthAccount":{}}' > "$E/config/.claude.json"
  fi
  rm -f "$E/args" "$E/env"
  ( cd "$E" && ENGINE="$E" CCWRAP_BIN="$STUB/ccwrap" CCWRAP_DEMO_CONFIG_DIR="$E/config" bash capture/capture.sh --no-sanitize "$@" ) >> "$E/log" 2>&1
}
engine_ran() { [ -f "$E/args" ]; }

capture_signed_out() { # capture.sh looks at the sign-in first
  real_capture --only 2.1.333; rc=$?
  check "signed in: the engine runs" '[ $rc = 0 ] && engine_ran'
  echo '{}' > "$E/config/.claude.json"; real_capture --only 2.1.333; rc=$?
  check "signed out: exit 4, the engine never starts" '[ $rc = 4 ] && ! engine_ran && logged "is signed out"'
}

capture_environment() { # what surrounds capture.sh must not reach the request
  export CLAUDECODE=1 CLAUDE_CODE_SESSION_ID=x CLAUDE_EFFORT=low ANTHROPIC_API_KEY=x ANTHROPIC_MODEL=x CCWRAP_PROFILE=other HTTPS_PROXY=http://proxy.example:3128
  real_capture --only 2.1.333; rc=$?
  check "the variables of a Claude Code session around it are dropped" '[ $rc = 0 ] && engine_ran && ! grep -qE "^(CLAUDECODE|CLAUDE_CODE_SESSION_ID|CLAUDE_EFFORT|ANTHROPIC_[A-Z_]*)=" "$E/env"'
  check "it uses the capture folder and the official profile" 'grep -qx "CLAUDE_CONFIG_DIR=$E/config" "$E/env" && grep -qx "CCWRAP_PROFILE=official" "$E/env"'
  check "the network settings of the shell are left alone" 'grep -qx "HTTPS_PROXY=$HTTPS_PROXY" "$E/env"'
}

capture_model_list() { # the model list that the client cached for another build
  list="$E/config/cache/model-catalog/x-cc.json"
  real_capture --only 2.1.333; echo '{}' > "$list"
  real_capture --only 2.1.333; rc=$?
  check "it stays without the option" '[ $rc = 0 ] && [ -f "$list" ]'
  real_capture --only 2.1.333 --fresh-model-list; rc=$?
  check "--fresh-model-list drops it, and the engine doesn't see that option" '[ $rc = 0 ] && [ ! -e "$list" ] && grep -q "only 2.1.333" "$E/args" && ! grep -q fresh "$E/args"'
  echo '{}' > "$list"; real_capture --fresh-model-list --reclassify; rc=$?
  check "a run that sends nothing leaves it alone" '[ $rc = 0 ] && [ -f "$list" ]'
}
