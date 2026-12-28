#!/usr/bin/env node
/* Lineage — corpus stability audit.

   usage:
     node site/scripts/audit-corpus.js [corpusDir] [--json] [--strict] [--since <version>]

   A version timeline shows every difference between two samples as that version's
   change. Some differences are not: the server rolls features out by flag, a few request
   fields vary from one capture of the same build to the next, and the account's own state
   leaks into the injected context. This tool finds the differences that LOOK like that from
   the corpus alone, and checks them against corpus/annotations.json:

   1. revert blips — on one axis an item changes, holds for 1–3 versions, then returns
      exactly to what it was, while no other axis (with its own sample) shows the same blip;
   2. staggered arrivals — after the baseline, the same item flips on two axes at adjacent
      versions (the later-captured samples of version N have what the default request only
      gets at N+1, or the reverse);
   3. annotation scope — every row an annotation names must really carry a matching change;
   4. findings — every annotation is named in the last column of a table row in
      findings.md and findings.zh-CN.md, and every id named there exists;
   5. attribution — where capture/cycle.sh left versions/<v>/attribution.json, an item it
      found to be a version change must not be claimed by a non-version annotation.
      (Items it found server-side or unstable are marked on the site automatically; the
      report lists them so they can be written up in findings.)
   6. release dates — releases.json has one for every version.

   A candidate is "explained" when an annotation whose scope covers that row accounts for
   the item, or when the version's own attribution settled it — as the server's, as varying
   from capture to capture, or as the build's. --strict exits 1 on any unexplained candidate
   or failed check (the CI gate); without it the exit code is always 0. --json prints
   the full report. */
"use strict";
const fs = require("fs");
const path = require("path");
const { AXES, cmpV, axisChains, readJSON } = require("./lib/corpus.js");
const { diffItems, labelOf, matchItem } = require("./lib/items.js");
const { VERDICTS, NON_VERSION, loadAnnotations, notesFor } = require("./lib/annotations.js");
const { attributionOf } = require("./lib/attribution.js");

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("usage: node site/scripts/audit-corpus.js [corpusDir] [--json] [--strict] [--since <version>]");
  process.exit(0);
}
const flag = (n) => args.includes(n);
const optIdx = args.indexOf("--since");
const since = optIdx >= 0 ? args[optIdx + 1] : null;
const positional = args.filter((a, i) => !a.startsWith("--") && !(optIdx >= 0 && i === optIdx + 1));
const corpusDir = positional[0] || path.join(__dirname, "..", "..", "corpus");
const BASELINE_END = "2.1.201";   // the one-day baseline pass ends here
const MAX_BLIP = 3;

const { versions, chains } = axisChains(corpusDir);
const annotations = loadAnnotations(corpusDir);
const vIndex = new Map(versions.map((v, i) => [v, i]));

/* per axis: rows with the diff from the previous row on that axis */
const rows = {};   // axis -> [{ version, prev, sample, model, diff, handover }]
for (const axis of AXES) {
  const chain = chains[axis]; rows[axis] = [];
  for (let i = 0; i < chain.length; i++) {
    const cur = chain[i], prev = i ? chain[i - 1] : null;
    rows[axis].push({
      version: cur.version, prev: prev ? prev.version : null, sample: cur.sample, model: cur.model, captured_at: cur.captured_at,
      diff: prev ? diffItems(prev.items, cur.items) : [],
      handover: !!prev && String(prev.model).replace(/-\d{8}$/, "") !== String(cur.model).replace(/-\d{8}$/, ""),
    });
  }
}
const rowAt = (axis, version) => rows[axis].find((r) => r.version === version);

/* ---------- 1. revert blips ---------- */
const candidates = new Map();   // "axis|version|itemId" -> { axis, version, id, change, why: Set }
const addCand = (axis, version, id, change, why) => {
  const k = axis + "|" + version + "|" + id;
  if (!candidates.has(k)) candidates.set(k, { axis, version, id, change, why: new Set() });
  candidates.get(k).why.add(why);
};
const blipsByAxis = {};
for (const axis of AXES) {
  const chain = chains[axis], out = [];
  const ids = new Set(); chain.forEach((s) => { for (const id of s.items.keys()) ids.add(id); });
  for (const id of ids) {
    const val = chain.map((s) => (s.items.has(id) ? s.items.get(id) : null));
    let i = 1;
    while (i < val.length - 1) {
      if (val[i] !== val[i - 1]) {
        let j = i; while (j < val.length && val[j] === val[i]) j++;
        if (j < val.length && val[j] === val[i - 1] && j - i <= MAX_BLIP) out.push({ id, inV: chain[i].version, outV: chain[j].version, sample: chain[i].sample, len: j - i });
        i = j;
      } else i++;
    }
  }
  blipsByAxis[axis] = out;
}
for (const axis of AXES) {
  for (const b of blipsByAxis[axis]) {
    // the same blip on another axis that uses a DIFFERENT sample reads as a real one-release change
    const echoed = AXES.some((other) => other !== axis && blipsByAxis[other].some((o) => o.id === b.id && o.inV === b.inV && o.outV === b.outV && o.sample !== b.sample));
    if (echoed) continue;
    // a model handover inside the window changes most of the request by itself — not a blip
    const span = rows[axis].filter((r) => cmpV(r.version, b.inV) >= 0 && cmpV(r.version, b.outV) <= 0);
    if (span.some((r) => r.handover)) continue;
    for (const v of [b.inV, b.outV]) {
      const r = rowAt(axis, v); const it = r && r.diff.find((d) => d.id === b.id);
      if (it) addCand(axis, v, b.id, it.change, "blip");
    }
  }
}

/* ---------- 2. staggered arrivals (post-baseline) ---------- */
const trans = {};   // itemId -> axis -> [{ gi, version, change }]
for (const axis of AXES) for (const r of rows[axis]) {
  if (cmpV(r.version, BASELINE_END) <= 0 || r.handover) continue;
  for (const it of r.diff) {
    if (it.change === "changed") continue;
    ((trans[it.id] = trans[it.id] || {})[axis] = trans[it.id][axis] || []).push({ gi: vIndex.get(r.version), version: r.version, change: it.change, sample: r.sample });
  }
}
for (const [id, byAxis] of Object.entries(trans)) {
  const axes = Object.keys(byAxis);
  for (const a of axes) for (const b of axes) {
    if (a >= b) continue;
    for (const ta of byAxis[a]) for (const tb of byAxis[b]) {
      if (ta.change !== tb.change || Math.abs(ta.gi - tb.gi) !== 1 || ta.sample === tb.sample) continue;
      if (byAxis[a].some((x) => x.gi === tb.gi && x.change === tb.change) || byAxis[b].some((x) => x.gi === ta.gi && x.change === ta.change)) continue;
      addCand(a, ta.version, id, ta.change, "staggered"); addCand(b, tb.version, id, tb.change, "staggered");
    }
  }
}

/* ---------- explain candidates with annotations ---------- */
const noteCache = new Map();
const notesAt = (axis, version) => {
  const k = axis + "|" + version;
  if (!noteCache.has(k)) { const r = rowAt(axis, version); noteCache.set(k, notesFor(annotations, axis, version, r ? r.diff : [])); }
  return noteCache.get(k);
};
// what capture/cycle.sh found for an item of the row, null when it says nothing
const attributedAs = (axis, version, id) => { const r = rowAt(axis, version), at = r && attributionOf(corpusDir, version, axis, r.prev); return at ? at.of(id) : null; };
const unexplained = [], explained = [];
for (const c of candidates.values()) {
  if (since && cmpV(c.version, since) < 0) continue;
  const n = notesAt(c.axis, c.version);
  const settled = n.covered.has(c.id) || n.real.has(c.id) || ["server", "unstable", "version"].includes(attributedAs(c.axis, c.version, c.id));
  (settled ? explained : unexplained).push(c);
}

/* ---------- 3. annotation checks ---------- */
const problems = [];
const seen = new Set();
for (const a of annotations) {
  if (!a.id || seen.has(a.id)) problems.push(`annotation id missing or duplicated: ${a.id}`);
  seen.add(a.id);
  if (!VERDICTS.includes(a.verdict)) problems.push(`${a.id}: unknown verdict "${a.verdict}"`);
  if (!a.title || !a.title.en || !a.title.zh) problems.push(`${a.id}: title needs en and zh`);
  for (const s of a.scope || []) {
    for (const axis of s.axes || []) {
      if (!AXES.includes(axis)) { problems.push(`${a.id}: unknown axis "${axis}"`); continue; }
      const hitAt = (v) => notesAt(axis, v).notes.some((n) => n.id === a.id);
      if (s.versions) { for (const v of s.versions) if (!hitAt(v)) problems.push(`${a.id}: no matching change on ${axis} at ${v}`); }
      else {
        const inRange = rows[axis].filter((r) => (!s.from || cmpV(r.version, s.from) >= 0) && (!s.to || cmpV(r.version, s.to) <= 0));
        if (!inRange.some((r) => hitAt(r.version))) problems.push(`${a.id}: no matching change on ${axis} in ${s.from || "…"}–${s.to || "…"}`);
      }
    }
  }
}

/* ---------- 4. findings rows name their annotations ---------- */
for (const name of ["findings.md", "findings.zh-CN.md"]) {
  const file = path.join(corpusDir, name);
  if (!fs.existsSync(file)) continue;
  const named = new Set();
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.startsWith("| **")) continue;
    const cells = line.split(" | ");
    if (cells.length < 3) continue;
    for (const m of cells[cells.length - 1].matchAll(/`([a-z0-9][a-z0-9.-]*)`/g)) named.add(m[1]);
  }
  for (const a of annotations) if (a.verdict !== "version" && !named.has(a.id)) problems.push(`${name}: no table row names ${a.id}`);
  for (const id of named) if (!seen.has(id)) problems.push(`${name}: names an unknown annotation ${id}`);
}

/* ---------- 5. capture-time attribution vs annotations ---------- */
const attributed = [];
for (const axis of AXES) for (const r of rows[axis]) {
  const at = attributionOf(corpusDir, r.version, axis, r.prev); if (!at) continue;
  const n = notesAt(axis, r.version);
  const nonVersion = annotations.filter((an) => n.notes.some((x) => x.id === an.id && NON_VERSION.has(x.verdict)));
  for (const it of r.diff) {
    const v = at.of(it.id);
    if ((v === "server" || v === "unstable") && !n.covered.has(it.id)) attributed.push({ row: axis + " " + r.version, verdict: v, item: labelOf(it.id, 110) });
    // the control still lacks it, so the build did it: a non-version annotation must not match it
    if (v === "version" && !n.real.has(it.id)) for (const an of nonVersion) {
      if ((an.match || []).some((m) => matchItem(m, it))) problems.push(`${r.version} ${axis}: attribution found a version change where annotation ${an.id} matches — ${labelOf(it.id, 70)}`);
    }
  }
}

/* ---------- 6. release dates ---------- */
const released = readJSON(path.join(corpusDir, "releases.json")).released || {};
const undated = versions.filter((v) => !/^\d{4}-\d\d-\d\dT/.test(released[v] || ""));
if (undated.length) problems.push(`releases.json: no release date for ${undated.length > 6 ? undated.length + " versions" : undated.join(", ")} — site/scripts/merge-releases.js adds it from npm`);

/* ---------- report ---------- */
const group = (list) => {
  const g = new Map();
  for (const c of list) { const k = c.axis + " " + c.version; if (!g.has(k)) g.set(k, []); g.get(k).push(c); }
  return [...g.entries()].sort((x, y) => { const [ax, vx] = x[0].split(" "), [ay, vy] = y[0].split(" "); return cmpV(vx, vy) || ax.localeCompare(ay); });
};
const report = {
  versions: versions.length, annotations: annotations.length,
  candidates: explained.length + unexplained.length, explained: explained.length, unexplained: unexplained.length,
  unexplained_rows: group(unexplained).map(([k, cs]) => ({ row: k, items: cs.map((c) => ({ change: c.change, why: [...c.why].join("+"), item: labelOf(c.id, 110) })) })),
  attributed,   // found server-side / unstable at capture time, with no annotation yet (informational)
  problems,
};
if (flag("--json")) console.log(JSON.stringify(report, null, 1));
else {
  console.log(`audit-corpus: ${report.versions} versions · ${report.annotations} annotations · ${report.candidates} candidate items (${report.explained} explained, ${report.unexplained} unexplained) · ${problems.length} problem(s)`);
  for (const r of report.unexplained_rows) {
    console.log(`  ${r.row}`);
    for (const it of r.items.slice(0, 8)) console.log(`      ${it.change.padEnd(7)} [${it.why}] ${it.item}`);
    if (r.items.length > 8) console.log(`      … ${r.items.length - 8} more`);
  }
  if (attributed.length) {
    console.log(`  attributed at capture time, no annotation yet (${attributed.length} item(s)):`);
    for (const a of attributed.slice(0, 10)) console.log(`      ${a.row}  ${a.verdict.padEnd(8)} ${a.item}`);
    if (attributed.length > 10) console.log(`      … ${attributed.length - 10} more`);
  }
  for (const p of problems) console.log(`  ! ${p}`);
}
process.exit(flag("--strict") && (report.unexplained || problems.length) ? 1 : 0);
