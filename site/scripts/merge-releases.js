#!/usr/bin/env node
/* Lineage — merge npm's publish times into corpus/releases.json.

   usage:
     npm view @anthropic-ai/claude-code time --json > /tmp/npm-time.json
     node site/scripts/merge-releases.js /tmp/npm-time.json [corpusDir] [--dry-run] [--json]

   releases.json holds one time per version of the corpus, as npm gives it (UTC); the site
   groups its timeline by them. Versions the corpus does not have are left out, and a version
   that npm no longer lists keeps the time it had. A version without one is reported —
   `audit-corpus.js --strict` fails on it.
   The merge is idempotent; the exit code is 0 on success, 2 on a bad input. */
"use strict";
const fs = require("fs");
const path = require("path");
const { cmpV, readJSON } = require("./lib/corpus.js");

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const files = args.filter((a) => !a.startsWith("--"));
if (!files[0] || flags.has("--help")) {
  console.log("usage: node site/scripts/merge-releases.js <npm-time.json> [corpusDir] [--dry-run] [--json]");
  process.exit(files[0] ? 0 : 2);
}
const corpusDir = files[1] || path.join(__dirname, "..", "..", "corpus");
const target = path.join(corpusDir, "releases.json");
const isTime = (t) => typeof t === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(t);

const npm = readJSON(files[0]);
if (!Object.entries(npm).some(([v, t]) => /^\d+\.\d+\.\d+$/.test(v) && isTime(t))) {
  console.error(`merge-releases: ${files[0]} does not map versions to times — refusing`);
  process.exit(2);
}
const versions = [...new Set(readJSON(path.join(corpusDir, "manifest.json")).versions || [])].sort(cmpV);
const old = readJSON(target).released || {};

const report = { versions: versions.length, added: [], updated: [], missing: [] };
const released = {};
for (const v of versions) {
  const time = isTime(npm[v]) ? npm[v] : old[v];
  if (!time) { report.missing.push(v); continue; }
  if (!old[v]) report.added.push(v); else if (old[v] !== time) report.updated.push(v);
  released[v] = time;
}
const text = JSON.stringify({ schema_version: 1, package: "@anthropic-ai/claude-code", released }, null, 1) + "\n";
report.changed = !fs.existsSync(target) || fs.readFileSync(target, "utf8") !== text;

if (!flags.has("--dry-run") && report.changed) fs.writeFileSync(target, text);
if (flags.has("--json")) console.log(JSON.stringify(report));
else {
  const some = (a) => (a.length > 6 ? `${a.length} versions` : a.join(", ") || "none");
  console.log(`merge-releases: ${versions.length - report.missing.length} of ${versions.length} versions dated · added ${some(report.added)} · updated ${some(report.updated)}${report.missing.length ? ` · no date: ${report.missing.join(", ")}` : ""}${flags.has("--dry-run") ? " · dry run" : report.changed ? ` · wrote ${path.relative(process.cwd(), target)}` : " · unchanged"}`);
}
