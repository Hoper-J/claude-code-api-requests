#!/usr/bin/env node
/* Lineage — attribute a version's delta at capture time.

   A timeline delta is the difference between the stored sample of version N-1 and the
   new sample of version N. Whether it is the build or the day is decided by two more
   captures taken in the same window, on the same axis:
     control — the PREVIOUS build, captured now
     repeat  — the NEW build, captured once more
   and every changed line-level item (see lib/items.js) is classified:
     version   the control still has the old state            → the build changed it
     server    the control already has the new state          → the day changed it, not the build
     unstable  the repeat disagrees with the new sample       → varies from capture to capture
     unverified  one of the two captures is missing, or the control is in a third state

   Each of these has to run on its own build's feature flags. The first run of a build in a config
   dir goes out with the flags the build before it left there, so capture/cycle.sh starts every
   change of build with a throwaway run.

   usage:
     node site/scripts/attribute.js <version> --variants
         the models a cycle pins at <version>, one per line: per family, the generation current then,
         and at a handover the outgoing model once more; none at a DEFAULT_ONLY version (lib/corpus.js)
     node site/scripts/attribute.js --unfinished <dir>
         versions that still need capture/cycle.sh, oldest first: no completion stamp in <dir>, or an
         attribution made against another predecessor (a version in between was captured later).
         Versions before the first cycle (2.1.322) are never listed.
     node site/scripts/attribute.js <version> --prune
         drop the axes of its attribution.json (and their evidence) that were attributed against
         another predecessor than the one they have now
     node site/scripts/attribute.js <version> --plan [--json]
         per axis: its sample at <version> and the model that sample pins, the previous version
         on that axis, how many items changed, and whether the step is a model handover
         (attribution is skipped there — the model, not the build, accounts for the step)
     node site/scripts/attribute.js <version> --axis <axis> [--control <full.json>] [--repeat <full.json>]
                                    [--offset-control <s>] [--offset-repeat <s>] [--write] [--json]
         classify; --write merges the axis into corpus/versions/<version>/attribution.json.
         Control and repeat files must already be sanitized (node sanitize/sanitize.js --corpus <root>).

   Exit code 0 on success, 2 on bad input. */
"use strict";
const fs = require("fs");
const path = require("path");
const { AXES, cmpV, modelOf, pinnedModels, outgoingModels, axisChains, readSample, readJSON, shortM } = require("./lib/corpus.js");
const { diffItems, labelOf, kindOf } = require("./lib/items.js");
const { itemHash } = require("./lib/attribution.js");

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const VALUED = new Set(["--axis", "--control", "--repeat", "--corpus", "--offset-control", "--offset-repeat", "--unfinished"]);
const FIRST_CYCLE = "2.1.322";
const positional = args.filter((a, i) => !a.startsWith("--") && !VALUED.has(args[i - 1]));
const die = (m) => { console.error("attribute: " + m); process.exit(2); };
if (flag("--help") || flag("-h")) { console.log("usage: node site/scripts/attribute.js <version> --variants | --unfinished <dir> | <version> --prune | <version> --plan [--json] | <version> --axis <axis> [--control f] [--repeat f] [--write] [--json]"); process.exit(0); }

const corpusDir = opt("--corpus") || path.join(__dirname, "..", "..", "corpus");
const attributionFile = (v) => path.join(corpusDir, "versions", v, "attribution.json");
// the axes of a version's attribution that were made against another predecessor than the current one
function movedAxes(chains, v) {
  return Object.entries(readJSON(attributionFile(v)).axes || {}).filter(([axis, a]) => {
    const chain = chains[axis] || [], i = chain.findIndex((s) => s.version === v);
    return i < 1 || chain[i - 1].version !== a.prev;
  }).map(([axis]) => axis);
}

if (flag("--unfinished")) {
  const dir = opt("--unfinished"); if (!dir) die("--unfinished needs the stamp directory");
  const { chains } = axisChains(corpusDir);
  const all = [...new Set(readJSON(path.join(corpusDir, "manifest.json")).versions || [])];
  for (const v of all.filter((x) => cmpV(x, FIRST_CYCLE) >= 0).sort(cmpV)) if (!fs.existsSync(path.join(dir, v)) || movedAxes(chains, v).length) console.log(v);
  process.exit(0);
}

const version = positional[0];
if (!version) die("missing <version>");

const { chains } = axisChains(corpusDir);
if (flag("--variants")) { for (const m of new Set([...pinnedModels(version), ...outgoingModels(chains, version)])) console.log(m); process.exit(0); }
function step(axis) {
  const chain = chains[axis] || [];
  const i = chain.findIndex((s) => s.version === version);
  if (i < 0) return null;
  const cur = chain[i], prev = i ? chain[i - 1] : null;
  return { cur, prev, diff: prev ? diffItems(prev.items, cur.items) : [], handover: !!prev && shortM(prev.model) !== shortM(cur.model) };
}

if (flag("--prune")) {
  if (!step("canonical")) die(`no default sample for ${version} in the manifest`);
  const axes = movedAxes(chains, version);
  if (axes.length) {
    const doc = readJSON(attributionFile(version));
    for (const a of axes) { delete doc.axes[a]; for (const d of ["controls", "repeats"]) fs.rmSync(path.join(corpusDir, "versions", version, d, a + ".json"), { force: true }); }
    if (Object.keys(doc.axes).length) fs.writeFileSync(attributionFile(version), JSON.stringify(doc, null, 1) + "\n");
    else fs.rmSync(attributionFile(version));
    console.log(`attribute ${version}: dropped ${axes.join(", ")} — attributed against another predecessor`);
  }
  process.exit(0);
}

if (flag("--plan")) {
  const plan = { version, axes: {} };
  const seen = new Set();
  for (const axis of AXES) {
    const st = step(axis); if (!st) continue;
    plan.axes[axis] = {
      sample: st.cur.sample, model: st.cur.model, pin: st.cur.sample === "canonical" ? null : modelOf(st.cur.sample), prev: st.prev ? st.prev.version : null, prev_sample: st.prev ? st.prev.sample : null,
      changed: st.diff.length, handover: st.handover,
      // a family axis whose sample IS the default request repeats the canonical axis
      same_as: seen.has(st.cur.file) ? "canonical" : null,
    };
    seen.add(st.cur.file);
  }
  if (flag("--json")) console.log(JSON.stringify(plan));
  else for (const [a, p] of Object.entries(plan.axes)) console.log(`${a}\t${p.sample}\t${p.model}\t${p.prev || "-"}\t${p.changed}\t${p.handover ? "handover" : p.same_as ? "same-as-" + p.same_as : "-"}`);
  process.exit(0);
}

const axis = opt("--axis");
if (!axis || !AXES.includes(axis)) die("--axis must be one of " + AXES.join(", "));
const st = step(axis);
if (!st) die(`no sample for ${version} on the ${axis} axis`);
if (!st.prev) die(`${version} is the first sample on the ${axis} axis — nothing to attribute`);
const load = (f) => { if (!f) return null; if (!fs.existsSync(f)) die("file not found: " + f); return readSample(f); };
const control = load(opt("--control")), repeat = load(opt("--repeat"));
const sig = (s, id) => (s.items.has(id) ? s.items.get(id) : null);

const counts = { version: 0, server: 0, unstable: 0, unverified: 0 };
const items = [];
for (const it of st.diff) {
  const cur = sig(st.cur, it.id), old = sig(st.prev, it.id);
  let v = "unverified";
  if (repeat && sig(repeat, it.id) !== cur) v = "unstable";
  else if (control && repeat) { const c = sig(control, it.id); v = c === cur ? "server" : c === old ? "version" : "unverified"; }
  counts[v]++;
  if (v !== "version") items.push({ h: itemHash(it.id), k: kindOf(it.id), c: it.change, v, t: labelOf(it.id, 110) });
}
const result = {
  sample: st.cur.sample, prev: st.prev.version, prev_sample: st.prev.sample, handover: st.handover || undefined,
  control: !!control, repeat: !!repeat,
  offset_s: (opt("--offset-control") || opt("--offset-repeat")) ? { control: opt("--offset-control") != null ? Number(opt("--offset-control")) : undefined, repeat: opt("--offset-repeat") != null ? Number(opt("--offset-repeat")) : undefined } : undefined,
  // the control build no longer matches its stored sample / the repeat differs from the new sample
  control_drift: control ? diffItems(st.prev.items, control.items).length : undefined,
  repeat_drift: repeat ? diffItems(st.cur.items, repeat.items).length : undefined,
  counts, items,
};

if (flag("--write")) {
  const file = attributionFile(version);
  const doc = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { schema_version: 1, version, axes: {} };
  doc.axes[axis] = result;
  fs.writeFileSync(file, JSON.stringify(doc, null, 1) + "\n");
}
if (flag("--json")) console.log(JSON.stringify(result));
else {
  console.log(`attribute ${version} ${axis}: ${st.diff.length} changed item(s) vs ${st.prev.version} — version ${counts.version} · server ${counts.server} · unstable ${counts.unstable} · unverified ${counts.unverified}` + (flag("--write") ? " · written" : ""));
  for (const it of items.slice(0, 12)) console.log(`  ${it.v.padEnd(10)} ${it.c.padEnd(7)} ${it.t}`);
  if (items.length > 12) console.log(`  … ${items.length - 12} more`);
}
