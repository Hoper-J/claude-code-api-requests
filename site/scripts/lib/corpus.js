/* Lineage — corpus access shared by the build and audit tools.

   FAMILIES is the single table of model-family axes: per family, the pinned variants that
   represent it (newest generation first), the version each of them starts at, and the pattern
   that says "the default request itself belongs to this family". Adding a generation = one
   entry at the head of `variants` plus its first version in `since`.

   DEFAULT_ONLY lists the versions that stay in the corpus with the default request alone: a
   cycle pins nothing there, and the family axes step over them.

   pinnedModels(version) lists the models a capture cycle pins at a version: per family, the
   generation that was current then. A newer one must not be captured on an older version —
   the timeline would show its handover there.

   outgoingModels(chains, version) lists the ones a cycle pins once more at a handover: a
   generation, or a default model, that the previous version still had and this one replaces.
   On the same build, old model against new separates the model's part of that step from the
   build's.

   axisChains(corpusDir) resolves, for the default axis ("canonical") and each family axis,
   the sample that stands for the axis at every version — the same resolution the site's
   timeline uses — and attaches each sample's fine-grained items (see ./items.js), read when
   first used. */
"use strict";
const fs = require("fs");
const path = require("path");
const { itemsOf } = require("./items.js");

const FAMILIES = {
  sonnet: { variants: ["claude-sonnet-5-6", "claude-sonnet-5-5", "claude-sonnet-5", "claude-sonnet-4-5"], canonical: /^claude-sonnet/,
            since: { "claude-sonnet-5-6": "2.1.354", "claude-sonnet-5-5": "2.1.284", "claude-sonnet-5": "2.1.197", "claude-sonnet-4-5": "2.0.51" } },
  haiku:  { variants: ["claude-haiku-5-5", "claude-haiku-4-5"], canonical: /^claude-haiku/,
            since: { "claude-haiku-5-5": "2.1.293", "claude-haiku-4-5": "2.0.0" } },
  fable:  { variants: ["claude-fable-5-2", "claude-fable-5-1", "claude-fable-5-1m"], canonical: /^claude-fable/,
            since: { "claude-fable-5-2": "2.1.321", "claude-fable-5-1": "2.1.257", "claude-fable-5-1m": "2.1.170" } },
};
// 2.1.323–2.1.327 were captured from 2026-11-13 to 11-18 without the pinned models. A sample taken
// later would show the server's state of that later day as theirs.
const DEFAULT_ONLY = new Set(["2.1.323", "2.1.324", "2.1.325", "2.1.326", "2.1.327"]);
const MODEL_OF = { "claude-fable-5-1m": "claude-fable-5[1m]" };   // where the variant id is not the model name
const AXES = ["canonical", ...Object.keys(FAMILIES)];

const skey = (v) => v.split(".").map(Number);
const cmpV = (a, b) => { const x = skey(a), y = skey(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };
const modelOf = (variantId) => MODEL_OF[variantId] || variantId;
const generationsAt = (version) => Object.values(FAMILIES)
  .map((f) => f.variants.find((id) => cmpV(version, f.since[id]) >= 0)).filter(Boolean).map(modelOf);
const pinnedModels = (version) => (DEFAULT_ONLY.has(version) ? [] : generationsAt(version));
const outgoingModels = ({ canonical }, version) => {
  if (DEFAULT_ONLY.has(version)) return [];
  const i = canonical.findIndex((s) => s.version === version);
  // not captured yet: the newest version before it
  const prev = i >= 0 ? canonical[i - 1] : canonical.filter((s) => cmpV(s.version, version) < 0).pop();
  if (!prev) return [];
  const now = [...generationsAt(version), ...(i >= 0 ? [canonical[i].model] : [])];
  return [...generationsAt(prev.version), ...(i >= 0 ? [prev.model] : [])].filter((m) => !now.some((n) => shortM(n) === shortM(m)));
};
const shortM = (m) => String(m || "").replace(/^claude-/, "").replace(/-\d{8}$/, "");

function betasOf(headers) {
  const h = headers || {};
  const k = Object.keys(h).find((x) => x.toLowerCase() === "anthropic-beta");
  let b = k ? h[k] : "";
  if (Array.isArray(b)) b = b.join(",");
  return String(b || "").split(",").map((s) => s.trim()).filter(Boolean);
}

/* One sample file -> { body, betas, items, model }. `clean` sanitizes strings (identity for
   a sanitized corpus). */
function readSample(file, clean) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const req = raw.request || {};
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const betas = betasOf(req.headers);
  return { body, betas, model: body.model, items: itemsOf(body, betas, clean), http: (raw.response && raw.response.status) || null };
}
/* The same, but read from disk only when one of its contents is first used; `model` comes from
   the status file. The attribution compares two neighbours and need not load the corpus. */
function lazySample(file, clean, status, rest) {
  let s = null;
  const get = () => (s = s || readSample(file, clean));
  const o = Object.assign({ file }, rest, { model: status.model_in_request || get().model });
  for (const k of ["body", "betas", "items", "http"]) Object.defineProperty(o, k, { enumerable: true, get: () => get()[k] });
  return o;
}
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return {}; } };

function axisChains(corpusDir, opts) {
  const o = opts || {};
  const manifest = readJSON(path.join(corpusDir, "manifest.json"));
  const failed = new Set((manifest.failed || []).map((f) => f.version));
  const aux = new Set((manifest.auxiliary_captures || []).map((a) => a.version));
  const versions = [...new Set(manifest.versions || [])].filter((v) => !failed.has(v) && !aux.has(v)).sort(cmpV);
  const chains = {}; for (const a of AXES) chains[a] = [];
  for (const v of versions) {
    const dir = path.join(corpusDir, "versions", v);
    const full = path.join(dir, "full.json");
    if (!fs.existsSync(full)) continue;
    const status = readJSON(path.join(dir, "status.json"));
    const canon = lazySample(full, o.clean, status, { version: v, sample: "canonical", captured_at: status.captured_at || null, group: status.capture_group || null });
    chains.canonical.push(canon);
    const vdir = path.join(dir, "variants");
    const have = fs.existsSync(vdir) ? new Set(fs.readdirSync(vdir).filter((n) => n.endsWith(".json") && !n.endsWith(".status.json")).map((n) => n.replace(/\.json$/, ""))) : new Set();
    for (const [fam, def] of Object.entries(FAMILIES)) {
      const vid = def.variants.find((id) => have.has(id));
      if (vid) {
        const f = path.join(vdir, vid + ".json");
        const vs = readJSON(path.join(vdir, vid + ".status.json"));
        chains[fam].push(lazySample(f, o.clean, vs, { version: v, sample: vid, captured_at: vs.captured_at || status.captured_at || null, group: vs.capture_group || null }));
      } else if (def.canonical.test(canon.model || "")) chains[fam].push(canon);
    }
  }
  return { versions, chains };
}

module.exports = { FAMILIES, AXES, cmpV, modelOf, pinnedModels, outgoingModels, shortM, betasOf, readSample, readJSON, axisChains };
