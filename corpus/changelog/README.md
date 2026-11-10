# changelog — official release-notes snapshot

**English** | [中文](README.zh-CN.md)

`CHANGELOG.md` is a **snapshot** of the official [anthropics/claude-code](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md) changelog (content © Anthropic, quoted for teaching only, with a source link built into the site UI). It's the build source for the site's Changelog tab. The upstream file has at times come back cut at about 1 MB — sections before 2.1.8 gone, 2.1.7 truncated mid-line — while the snapshot has to keep every section a corpus version needs. So a fetch is **merged** into it rather than copied over it: per `## x.y.z` section, upstream wins unless its copy has fewer bullets than the snapshot's, and sections missing from the fetch are kept:

```bash
# Refresh the snapshot (watch-versions does this automatically when it finds a new version)
curl -sfL https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md -o /tmp/CHANGELOG.upstream.md
node site/scripts/merge-changelog.js /tmp/CHANGELOG.upstream.md    # --dry-run / --json; idempotent

# snapshot + corpus/manifest.json → site/public/changelog-data.js (build output, not committed)
node site/scripts/build-changelog.js
```

Chinese translations live under `site/i18n/` and are decoupled from this snapshot; they are done by Fable.
