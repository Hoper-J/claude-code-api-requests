# Corpus data structure

**English** | [中文](SCHEMA.zh-CN.md)

One directory per version, `versions/<v>/`, holding `full.json` (capture output) + `status.json` (derived index); the top-level `manifest.json` aggregates.

## `full.json` — one request/response/TLS

```jsonc
{
  "tls": {                      // TLS stack fingerprint — pseudonymized to group labels (see ../sanitize/)
    "ja3": "<ja3#1>", "ja4": "<ja4#1>", "peetprint": "<peetprint#1>",
    "clienthello_hex": "<clienthello_hex>(1034 chars)"   // raw bytes hold per-connection-unique values; length only is kept
  },
  "request": {
    "method": "POST",
    "host": "api.anthropic.com",
    "path": "/v1/messages?beta=true",
    "headers": { … },           // credentials redacted (Authorization → Bearer sk-ant-‹redacted›)
    "body": { … },              // ★ the actual API request body, see below
    "body_encoding": "json"
  },
  "response": {
    "status": 200,
    "headers": { … },
    "body": "event: message_start…",   // SSE string / JSON / raw
    "body_encoding": "sse" | "json" | "raw" | "absent"
  },
  "meta": { "schema_version": 1, "claude_bin": "…", "unmasked": false, "notes": [] }   // captured_at is in status.json, not meta
}
```

### `request.body` (the core object being compared)
The real payload Claude Code sends to `/v1/messages`:
- `model` — that version's default model (`claude-sonnet-4-5` → … → `claude-opus-4-8`).
- `system` — the system prompt (a string or a block array; Anthropic's agent instructions, **not** custom files like CLAUDE.md/skill — those are in `messages[]`/`tools[]`).
- `tools[]` — tool definitions. **2.1.x defers MCP tools**: `tools[]` holds only built-ins + `ToolSearch`, and the real MCP names are in the "deferred tools" note in system/messages (early versions inline the full schema into `tools[]`) — a key cross-version evolution axis.
- `messages[]` — the conversation; **hook injection and CLAUDE.md content** often appear here.
- `max_tokens` — `1` = quota probe (an auxiliary call); a large value = main inference.

## `status.json` — per-version index

```jsonc
{
  "version": "2.1.100", "result": "ok",
  "regime": "js" | "native",
  "model_in_request": "claude-opus-4-6",
  "http_status": 200,
  "ja3": "<ja3#1>", "ja4": "<ja4#1>",      // pseudonymized group labels (same mapping as full.json / manifest)
  "system_blocks": 4, "tools_count": 10,
  "is_quota_probe": false,        // ★ true = this version only captured a quota probe (main inference was aborted)
  "is_main_inference": true,      // ★ = (not is_quota_probe); true = a real main inference
  "captured_at": "…", "duration_seconds": 50, "error": ""
}
```

Filtering: `is_main_inference==true` is a real request; `is_quota_probe==true` is an auxiliary quota probe (a placeholder when main inference didn't land: a single content of `"quota"`, `max_tokens==1`). Counts change with each capture — go by `manifest.json`'s `.counts` (the current corpus is **entirely main inference, 0 probes**).

## `manifest.json` — aggregate

```jsonc
{
  "counts": { "total":N, "ok":N, "fail":0, "main_inference":N, "auxiliary":0 },   // shape illustration; real numbers are in the file
  "auxiliary_captures": [ {version, model, http} ],   // currently empty; entries only when probes exist
  "tls_groups": { "<ja3#1>": ["2.0.0","2.0.1",…] },   // ★ which versions share the same TLS stack (key = pseudonymized group label)
  "versions": ["2.0.0", "2.0.1", … ]   // ascending semver; the last entry is the newest captured version
}
```

## `releases.json` — release dates
npm's publish time of every version in the corpus (UTC). It says when a version came out; when it was captured is `captured_at` in its `status.json`. The site groups its timeline by it.

```jsonc
{ "schema_version": 1, "package": "@anthropic-ai/claude-code",
  "released": { "2.0.0": "2025-09-29T14:41:14.895Z", … } }
```
`capture/watch-versions.sh` keeps it up to date. After capturing a version by hand: `npm view @anthropic-ai/claude-code time --json > /tmp/npm-time.json && node site/scripts/merge-releases.js /tmp/npm-time.json`.

## Model variants (overlay, not a new version)

A version can have a non-default-model "variant" sample, attached under that version and **not on the version axis**:

```
versions/2.1.170/
├── full.json / status.json                    # canonical: default opus-4-8[1m]
└── variants/
    ├── claude-fable-5-1m.json                  # variant full.json (pinned to claude-fable-5[1m])
    └── claude-fable-5-1m.status.json           # variant metadata + model_axis_diff
```
- the canonical `status.json` has a `"variants": ["claude-fable-5-1m"]` index;
- the variant status has `base_version` / `pinned_model` / `is_default:false` / **`model_axis_diff`** (a pre-computed "swapping the model only touches these few places" list — the UI uses it to **highlight model differences and gray out timing noise**, so don't use the raw diff);
- purpose: a "model toggle" on the version page (default ⇄ variant), showing the **model-axis diff**, orthogonal to the timeline's **version-axis diff**.

## `annotations.json` — deltas that are not version changes
A version timeline shows every difference between two adjacent samples as that version's change. Some are not: the server rolls features out by flag, a few request fields vary from one capture of a build to the next, and the capture account's own state reaches the injected context. `annotations.json` is the machine-readable list of those cases — the site reads it to mark the affected rows, and the last column of the non-version table in `findings.md` names the entry each row describes.

```jsonc
{ "schema_version": 1, "annotations": [ {
  "id": "tool-provenance-beta",             // stable slug, named in findings.md
  "verdict": "unstable",                    // server | unstable | account | capture | caveat | unverified | version
  "title": { "en": "…", "zh": "…" },        // one line, shown on the site
  "scope": [ { "axes": ["canonical"], "versions": ["2.1.318", "2.1.319"] },   // every listed row must carry a matching change
             { "axes": ["sonnet"], "from": "2.1.21", "to": "2.1.78" } ],      // at least one row in the range must
  "match": [ { "beta": "tool-provenance-2026-10-26" } ],                      // any-of; see site/scripts/lib/items.js
  "claims": ["sys"]                         // optional: on a row it hits, the entry also accounts for every change of these kinds
} ] }
```
- **axes** are the timeline axes: `canonical` (the default request) and the model-family lenses `sonnet` / `haiku` / `fable`.
- **verdict**: `server` — a server-side rollout or flag (the same build sends it, or stops sending it, on another day); `unstable` — differs between captures of one build taken close together; `account` — state of the capture account; `capture` — a property of that capture, not of the version; `caveat` — a real boundary that needs a note; `unverified` — has the shape of one of the above, not re-captured yet; `version` — acknowledges a real client change that only looks like one of the above (not shown on the site); what it matches on a row belongs to no other entry.
- **match** works on line-level items — a beta, a body parameter, one line of the system prompt (`sys`) or of the injected context (`ctx`), a tool or one line of its text — so one row's delta can be split between causes.
- `node site/scripts/audit-corpus.js` looks for the tell-tale shapes in the corpus (a change that reverts within three versions on one axis only; the same change arriving on two axes one version apart) and reports the ones that neither an entry nor the version's own attribution explains; it also checks every entry's scope against the samples and the ids against `findings.md`. `--strict` makes that the exit code (the CI gate).

## `attribution.json` — what a version's delta is made of, decided at capture time
Written by `capture/cycle.sh` (from 2.1.322) next to a version's samples. On each axis whose step from the previous version shows a change, two more captures are taken in the same window — a **control** (the previous build) and a **repeat** (this build again) — and every changed line-level item is classified.

```jsonc
{ "schema_version": 1, "version": "2.1.322", "axes": { "canonical": {
  "sample": "canonical", "prev": "2.1.321", "prev_sample": "canonical",
  "control": true, "repeat": true,
  "offset_s": { "control": 412, "repeat": 455 },   // seconds since the cycle started — the window, without a clock time
  "control_drift": 3, "repeat_drift": 0,           // items by which the control / repeat differ from the stored sample
  "counts": { "version": 15, "server": 3, "unstable": 0, "unverified": 0 },
  "items": [ { "h": "…", "k": "sys", "c": "added", "v": "server", "t": "system: …" } ]   // the non-version items only
} } }
```
- *version* — the control still has the old state; *server* — the control already has the new one, so the day changed it, not the build; *unstable* — the repeat disagrees with the new sample; *unverified* — one of the two captures is missing, or the control is in a third state.
- The verdicts hold for the step from `prev`. Once a version captured late sits in between, readers ignore that axis until the cycle has redone it.
- `controls/<axis>.json` / `repeats/<axis>.json` hold the control or repeat sample (sanitized) when it showed something; nothing is kept otherwise.
- The site turns the server / unstable items into automatic notes on the row; `annotations.json` is for what needs a name and a findings row.

## PII fields
The PII in the corpus (`metadata.user_id`, the `# userEmail` block, local paths, session headers, experiment assignment, capture date, TLS fingerprints) is placeholder-masked by `../sanitize/sanitize.js`: `<user_id>(159 chars)`, `<email>`, `<ja3#N>`, `<atis#…>` (header `X-Cc-Atis`; the same label = the same experiment group). For the exact rules see [../sanitize/README.md](../sanitize/README.md).

**A freshly captured version re-introduces the raw values, so you must re-run sanitize before committing.**
