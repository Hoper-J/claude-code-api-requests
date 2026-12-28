# capture — corpus capture CLI

**English** | [中文](README.zh-CN.md)

Captures the `--full` request/response/TLS that each Claude Code version sends, across versions, into this project's `../corpus`.

```
cycle.sh                    ← one capture cycle per version: default request + variants + control/repeat attribution
   └─ capture.sh               ← self-contained wrapper: isolated config + sample-file env + writes into ../corpus
      └─ capture-version-matrix.sh   ← engine: list versions → install → ccwrap capture → classify → aggregate manifest → resume
test/                       ← offline tests for the control flow of the scripts above
```

## External dependencies

- **[ccwrap](https://github.com/Hoper-J/ccwrap)** (a MITM capture tool; capture method in the [Headless capture](https://github.com/Hoper-J/ccwrap#headless-capture-ccwrap-capture) section): install with `npm i -g @hoper-j/ccwrap`.
  - Once installed, the script auto-discovers it (`CCWRAP_BIN` → PATH → `~/ccwrap/ccwrap` → sibling `../ccwrap/ccwrap` → `--ccwrap`); if none is found it prints the install command and exits.
  - The npm package covers darwin/linux × arm64/amd64; for other platforms, `go build` from source.
- `npm` / `node` (early versions packaged as `cli.js` need node 18–22) / `jq` / `curl` / `timeout` (macOS: `brew install coreutils`).

## One-time setup

Capture points at an **isolated config dir** (doesn't touch your local `~/.claude`); log in there once:

```bash
mkdir -p ~/.claude-demo-capture
CLAUDE_CONFIG_DIR=~/.claude-demo-capture claude login
```

## Capturing versions

```bash
# Add one version (both the list and the data update automatically)
./capture/capture.sh --only "2.1.170" --refresh-versions --force --skip-preflight

# Full
./capture/capture.sh --force --skip-preflight

# Classification logic changed — recompute status only (no re-capture; don't keep --force re-running)
./capture/capture.sh --reclassify

# Capture a non-default-model "variant" of a version (an overlay, not on the version axis)
./capture/capture.sh --only "2.1.170" --model "claude-fable-5[1m]" --variant --skip-preflight
#   → versions/2.1.170/variants/<model-slug>.{json,status.json}
#   → the variant status auto-computes model_axis_diff (model/fallbacks/beta/body-keys differences)
#   → the canonical status gets the variant indexed in variants[] (deduped)
```

`capture.sh` is a wrapper: the arguments you put after it are passed straight through to the engine `capture-version-matrix.sh` that does the real work — any argument the engine accepts (`--only/--force/--registry/--npm-cache/--skip-preflight/--reclassify/--install-timeout` etc., full list via `capture-version-matrix.sh --help`) works directly. Two belong to `capture.sh` itself and are not passed on: `--no-sanitize` (see "Auto-sanitize" below) and `--fresh-model-list` (see "Feature flags and model list" below).

## One cycle per version (cycle.sh)

```bash
capture/cycle.sh 2.1.322                 # everything a new version needs, in one window
capture/cycle.sh 2.1.322 --controls canonical   # attribution captures on the default request only
capture/cycle.sh 2.1.322 --controls none        # samples only
```

A single capture cannot tell a version change from a server-side one: the same build sends a different request on another day, and a few fields vary from one capture to the next. So a cycle captures, back to back:

1. the default request and the pinned-model variants (per family, the generation that is current at that version, and at a handover the outgoing model once more), with one idle re-capture for any sample that lost the MCP connect race;
2. on every axis whose step from the previous version shows a change, a **repeat** (this build, once more) and a **control** (the previous build, same model, captured now) — the repeats of all axes first.

`node site/scripts/attribute.js` then classifies each changed line-level item — *version* (the control still has the old state), *server* (the control already has the new one), *unstable* (the repeat disagrees) — into `versions/<v>/attribution.json`, which the site reads to mark those deltas. It takes both captures: with one of them missing nothing is stored and the version stays unfinished. A control or repeat that shows something is kept, sanitized, under `versions/<v>/controls/` or `repeats/`; the rest is discarded. Versions with no change cost no extra capture, model-handover steps are skipped, and the script is idempotent — a run cut short resumes where it stopped, and when a version is captured late, the attribution of the one after it is redone against the new predecessor.

**New model generations**: which models are pinned comes from the `FAMILIES` table in `site/scripts/lib/corpus.js`. When a release brings a new generation, add it there with its first version before capturing that version. The outgoing model needs nothing: at the handover the cycle pins it once more on the new build, which separates the model's part of that step from the build's. Versions that stay with the default request alone are listed next to that table, in `DEFAULT_ONLY`; a cycle pins nothing there.

**Feature flags and model list**: every run shares one client config directory, where the client caches two things the server sends it. The first run of a build after another one goes out with the *feature flags* that one left there, and only then fetches its own (the 2.1.322 default sample shows the effect, see [findings](../corpus/findings.md#differences-that-arent-about-the-version)). The *model list*, which names the default model, is kept for up to an hour whichever build it was meant for: 2.1.354 on the list of 2.1.353 still defaults to Opus 5.5. So the cycle starts each change of build with a throwaway run that also drops the list — before the default request and again before the controls. A plain `capture.sh` run does not: when the previous run was another version, run it twice, the first time with `--fresh-model-list`. After a much older version that may not be enough — `cachedFeatureFlagsAt` in that directory's `.claude.json` says when the flags were last fetched.

## Watching for new versions (watch-versions)

```bash
capture/watch-versions.sh                      # single poll: run cycle.sh on the versions npm has and the corpus lacks, and on those whose cycle is unfinished → sanitize → refresh release dates + official changelog snapshot → rebuild data.js + changelog data
capture/watch-versions.sh --push               # also git commit + push (incl. release dates and changelog snapshot; auto-skips if no remote is configured)
capture/watch-versions.sh --install-launchd    # generate a ~/Library/LaunchAgents plist (hourly by default; captures only — add --push to have it commit and push too)
launchctl load ~/Library/LaunchAgents/com.lineage.watch-versions.plist    # enable the schedule
```

With nothing to do it exits in seconds (an unreachable npm is treated as transient, retried next round); logs go to `corpus/_cache/watch.log` (gitignored). A version stays on the list until its cycle is complete, whatever its age — the newest five per run, so a backlog drains over several runs. Completed ones are marked in `corpus/_cache/cycle-done/`, on this machine only; in a fresh clone the cycle finds the samples in place and just marks them again. What a run did capture is rebuilt even when something else is still missing; only a failed sanitize stops everything. One capture run at a time: `corpus/_cache/watch.lock` holds the owner's PID, and the lock of a run that was killed is taken over by the next one. A failed changelog-snapshot fetch doesn't affect the main flow (the committed snapshot is kept; a new version temporarily shows the "no entry" state, self-healing next round); Chinese translations are a separate step, see [../site/i18n/README.md](../site/i18n/README.md).

## Tests

```bash
capture/test/run.sh                       # every scenario
capture/test/run.sh locks outage          # only these; --list prints their names
TEST_BASH=/bin/bash capture/test/run.sh   # under another bash (macOS ships 3.2)
```

They cover the control flow of `cycle.sh` and `watch-versions.sh` and what `capture.sh` decides itself: which captures are taken and in what order, retries, what is stored when one fails, resuming, versions captured late, a backlog, locks, a failed sanitize, the check of the sign-in. Each scenario runs in a small repo of its own, with made-up samples and a stand-in for the captures, so nothing is downloaded or sent and no account is needed. CI runs all of them on every push. Not covered: real captures (sign-in, network, ccwrap, the engine), what a request says, the masking rules.

## Auto-sanitize

**Every `capture.sh` run (including a mid-run engine failure) automatically runs `../sanitize/sanitize.js` in place over `../corpus`** (idempotent) — freshly captured full/status/manifest carry operator PII and are scrubbed the moment they land. `--no-sanitize` skips it (debugging raw captures only; the corpus then contains PII — **don't `add`**). Backstop gate: the repo's pre-commit hook runs `sanitize.js --check` when corpus data is staged and rejects the commit on any residue. **Enable once on a fresh clone**: `git config core.hooksPath .githooks`.

## Sample-file environment

`../corpus/example-artifacts/` is the example loaded at capture time (CLAUDE.md + a SessionStart hook + a greeter skill + the `.mcp.json` echo + `memory-snapshot/`). `capture.sh` lays it into `/tmp/example` each run and puts memory in the isolated config dir, so a re-capture's environment matches the existing corpus.

## What isolation does / doesn't do

`CLAUDE_CONFIG_DIR` **removes** the operator's local skills/plugins/MCP/settings, but **can't remove** account-level `account_uuid`/`device_id`/email — those are shape-masked by `../sanitize/`, which `capture.sh` calls automatically on finish.

## Gotchas

- **npm install timeout**: newer versions package a ~200MB native binary (Bun); on a slow link the first install can take many minutes. The engine's default `--install-timeout` is therefore 1800 seconds (npm's own fetch-timeout still guards a truly stuck connection), and it reuses the global cache by default (`~/.npm`, so a reinstall is near-instant).
- **Networks where the official registry is slow (e.g. mainland China)**: you can add `--registry <your mirror>` (e.g. `https://registry.npmmirror.com`) to speed up the install; this is optional and doesn't affect the captured corpus. `cycle.sh` and the watcher always take the official registry, because a mirror can lag behind it.
- **Networks with a proxy**: the scripts leave your settings alone. npm follows its own (`.npmrc`, `HTTPS_PROXY`), the captures follow the egress of ccwrap's `official` profile, which by default is the proxy of the environment. If every capture should take the same route, set it there.
- **EACCES within 1s of install**: `~/.npm` has root-owned files → `sudo chown -R "$(id -u):$(id -g)" ~/.npm`.
- **Preflight failure ("could not record /v1/messages")**: a single trial capture is sometimes flaky; once setup is verified, use `--skip-preflight` to skip it.
- **Relative `--root`**: gets silently mkdir'd to the wrong place; `capture.sh` already uses an absolute path.
