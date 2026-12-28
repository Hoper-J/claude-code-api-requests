<div align="center">

# claude-code-api-requests

**English** | [中文](README.zh-CN.md)

[![gates](https://github.com/Hoper-J/claude-code-api-requests/actions/workflows/gates.yml/badge.svg)](https://github.com/Hoper-J/claude-code-api-requests/actions/workflows/gates.yml) [![license](https://img.shields.io/github/license/Hoper-J/claude-code-api-requests)](LICENSE)

**Live site: [api-requests.cc](https://api-requests.cc)** · [Atom feed](https://api-requests.cc/feed.xml)

![Timeline view](assets/lineage-timeline.png)

</div>

I'd always been curious how an industry-bellwether product like Claude Code handles and organizes context. After some digging, this project is what came out of it — here you can see how Claude Code's default request evolved across the 2.x line. The changes are genuinely interesting, for example:

- How are CLAUDE.md, memory, hook output, and the skill list organized into the request body? ([anatomy →](https://api-requests.cc/#/en/anatomy))
- The official advice to use `ToolSearch` to cut MCP's context footprint — which version actually introduced it, and how does it behave? ([full walkthrough →](corpus/findings.md))
- Fable-5 vs Opus-4-8: the changes to the Harness section of the System block, plus the new "Communicating with the user" part ([2.1.170 Opus-4-8 vs Fable-5 →](https://api-requests.cc/#/en/diff/2.1.170/2.1.170@claude-fable-5-1m))
- How the request evolved along a fixed model family — switch the timeline to a family axis ([sonnet lens →](https://api-requests.cc/#/en/lens/sonnet))

## Quick start

Visit the [live site](https://api-requests.cc), or clone and run `./serve.sh`:

```bash
git clone https://github.com/Hoper-J/claude-code-api-requests && cd claude-code-api-requests
./serve.sh        # → http://localhost:4173/ (data builds automatically, browser opens)
```

You can also just open `claude-code-api-requests-offline.html` at the repo root.

## Capturing / adding versions

`capture/` has a set of scripts that write corpus straight into `corpus/` (needs [ccwrap](https://github.com/Hoper-J/ccwrap), install with `npm i -g @hoper-j/ccwrap`, plus a one-time isolated login — see [capture/README.md](capture/README.md)):

```bash
./capture/capture.sh --force --skip-preflight                       # full re-capture
./capture/capture.sh --only "2.1.170" --refresh-versions --force --skip-preflight    # add one version
```

### Sanitization

The data files in `corpus/` are **masked in place** by `sanitize/sanitize.js`, preserving each value's shape (details in [sanitize/README.md](sanitize/README.md)): metadata.user_id (`account_uuid`/`device_id`/`session_id`), operator email, local paths, session-uuid headers, TLS fingerprints. Authorization is redacted by ccwrap at capture time.

## CLI overview

| Command | What it does | Docs |
|---|---|---|
| `./serve.sh [--no-open]` (`PORT=` to change port) | One-command local preview | [site/README.md](site/README.md) |
| `capture/capture.sh …` | Capture (**auto-sanitizes**); flags: `--only`/`--force`/`--reclassify`/`--variant --model`/`--help` | [capture/README.md](capture/README.md) |
| `capture/cycle.sh <version>… [--controls all\|canonical\|none]` | One capture cycle per version: default request + variants, plus a control and a repeat capture that classify each change as version / server-side / unstable | [capture/README.md](capture/README.md#one-cycle-per-version-cyclesh) |
| `capture/watch-versions.sh [--push\|--install-launchd]` | Poll npm for new versions: capture → sanitize → refresh release dates + changelog snapshot → rebuild data + offline product | [capture/README.md](capture/README.md) |
| `capture/test/run.sh [scenario…]` | Offline tests for the control flow of the capture scripts (no account, nothing is sent); CI runs them | [capture/README.md](capture/README.md#tests) |
| `node sanitize/sanitize.js [--check]` | Sanitize; `--check` verifies without writing | [sanitize/README.md](sanitize/README.md) |
| `node site/scripts/build-data.js corpus [--emit-json site/public/data]` | corpus → `data.js` + static JSON API, with built-in PII detection | [site/README.md](site/README.md) |
| `node site/scripts/audit-corpus.js [--strict\|--json]` | Find the differences that look like server-side rollouts or per-capture toggles rather than version changes, and check them against `corpus/annotations.json` | [corpus/SCHEMA.md](corpus/SCHEMA.md#annotationsjson--deltas-that-are-not-version-changes) |
| `node site/scripts/build-changelog.js` | Official changelog snapshot → `changelog-data.js` | [corpus/changelog/README.md](corpus/changelog/README.md) |
| `node site/scripts/merge-changelog.js <upstream.md> [--dry-run\|--json]` | Merge a fetched upstream CHANGELOG.md into the snapshot (a truncated or pruned fetch can't drop sections) | [corpus/changelog/README.md](corpus/changelog/README.md) |
| `node site/scripts/merge-releases.js <npm-time.json> [--dry-run\|--json]` | npm's publish times → release dates of the versions in the corpus, by which the timeline is grouped | [corpus/SCHEMA.md](corpus/SCHEMA.md#releasesjson--release-dates) |
| `node site/scripts/build-changelog-zh.js [--status\|--missing\|--check\|--apply\|--apply-list]` | Chinese-translation pipeline (agent interface) | [site/i18n/README.md](site/i18n/README.md) |
| `node site/scripts/build-offline.js` | Offline single-file reader `claude-code-api-requests-offline.html` | [site/vendor/README.md](site/vendor/README.md) |
| `node site/scripts/build-feed.js` | Atom feeds `feed.xml` / `feed.zh-CN.xml` from the built artifacts (run last) | [site/README.md](site/README.md) |

## Notes

- `corpus/` is an **archive** of the API requests the Claude Code CLI actually sends — the system prompts, tool definitions, and so on are authored by Anthropic and remain their property; they are shown here for **educational and research** use only.
- The corpus baseline (2.0.0–2.1.201, every version and pinned-model variant) was captured in one pass on a single day in one environment; newer versions are added as they ship. Within the baseline, cross-version differences carry no capture-date drift — though a few request fields vary from one capture to the next even there.
- Anthropic rolls server-side changes (prompt text, beta headers, output limits) out by flag, so a timeline delta after 2.1.201 can reflect the capture date rather than the build. From 2.1.322 each version's capture cycle includes a control and a repeat capture that tell the two apart at capture time; earlier versions are single captures taken as each build shipped. Each sample records its own `captured_at`; the cases classified by re-capturing older builds are listed in [findings.md → Differences that aren't about the version](corpus/findings.md#differences-that-arent-about-the-version), and the site marks those deltas on the timeline from [`corpus/annotations.json`](corpus/annotations.json).
- Since 2026-06-27 the routine work — captures, the changelog snapshot and its Chinese translation, findings updates, data and offline rebuilds — is done by Claude and committed as `Agent <noreply@api-requests.cc>`.
- `corpus/changelog/` is a snapshot of the official `anthropics/claude-code` CHANGELOG.md (new fetches are merged into the snapshot section by section, so an upstream file that comes back truncated cannot drop the older sections); the accompanying translations are build-time helper content, with the English original taking precedence.
- This repo's MIT license covers only this repo's code, build pipeline, site implementation, and documentation arrangement — it makes no claim over the corpus content.
- If a rights holder objects to any content, open an issue and it will be removed.
- The self-hosted fonts (Newsreader / Hanken Grotesk / JetBrains Mono) are SIL OFL 1.1; license text in [site/public/assets/fonts/LICENSE-OFL.md](site/public/assets/fonts/LICENSE-OFL.md).
