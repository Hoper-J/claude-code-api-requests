/* Lineage — annotations: machine-readable verdicts on timeline deltas.

   corpus/annotations.json lists the differences that are NOT what they look like on a
   version timeline — server-side rollouts, per-capture toggles, account state, capture
   artifacts — and the caveats on real boundaries. Each entry:

     id        stable slug; the same id tags the matching row of findings.md
     verdict   server | unstable | account | capture | caveat | unverified, or "version" to
               acknowledge a real client change that only looks like one of the above
     title     { en, zh } one line
     scope     [{ axes: [...], versions: [...] }  — every listed row must be hit
                { axes: [...], from, to }         — at least one row in the range must be hit]
     match     [matcher, ...] any-of, see ./items.js
     claims    optional item kinds (sys ctx tool beta param): on a row the entry hits, it
               also accounts for every changed item of these kinds

   notesFor(annotations, axis, version, diff) -> {
     notes:   [{ id, verdict, n, on: Set(itemId) }]   the entries that apply to the row, "version" ones included
     covered: Set(itemId)   accounted for by an entry other than "version"
     real:    Set(itemId)   acknowledged by a "version" entry: the build's own change. These come first —
                            no other entry matches or claims them, so a note never sits on a change it
                            is not about } */
"use strict";
const fs = require("fs");
const path = require("path");
const { matchItem, kindOf } = require("./items.js");
const { cmpV } = require("./corpus.js");

const VERDICTS = ["server", "unstable", "account", "capture", "caveat", "unverified", "version"];
const NON_VERSION = new Set(["server", "unstable", "account", "capture"]);

function loadAnnotations(corpusDir) {
  const f = path.join(corpusDir, "annotations.json");
  if (!fs.existsSync(f)) return [];
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  return j.annotations || [];
}
function inScope(a, axis, version) {
  for (const s of a.scope || []) {
    if (!(s.axes || []).includes(axis)) continue;
    if (s.versions) { if (s.versions.includes(version)) return true; continue; }
    if ((!s.from || cmpV(version, s.from) >= 0) && (!s.to || cmpV(version, s.to) <= 0)) return true;
  }
  return false;
}
function notesFor(annotations, axis, version, diff) {
  const notes = [], covered = new Set(), real = new Set();
  const here = annotations.filter((a) => inScope(a, axis, version));
  const matched = (a, items) => items.filter((it) => (a.match || []).some((m) => matchItem(m, it)));
  for (const a of here) if (a.verdict === "version") matched(a, diff).forEach((it) => real.add(it.id));
  const rest = diff.filter((it) => !real.has(it.id));
  for (const a of here) {
    const hit = matched(a, a.verdict === "version" ? diff : rest);
    if (!hit.length) continue;
    const on = new Set(hit.map((it) => it.id));
    if (a.verdict !== "version") {
      const kinds = new Set((a.claims || []).map((k) => (k === "tool" ? ["tool", "tl"] : [k])).flat());
      rest.forEach((it) => { if (kinds.has(kindOf(it.id))) on.add(it.id); });
      on.forEach((id) => covered.add(id));
    }
    notes.push({ id: a.id, verdict: a.verdict, n: hit.length, on });
  }
  return { notes, covered, real };
}

module.exports = { VERDICTS, NON_VERSION, loadAnnotations, inScope, notesFor };
