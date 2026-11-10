/* Lineage — reading versions/<v>/attribution.json (written by ../attribute.js).

   itemHash(itemId)   the key an item is stored under
   attributionOf(corpusDir, version, axis, prev) -> null or { items, of(itemId) }
     items            Map(hash -> { h, k, c, v, t }): the items the cycle did not find to be the build's own
     of(itemId)       "server" | "unstable" | "unverified" for one of those; "version" for any other
                      changed item of the step when both captures were taken; else null

   The verdicts hold for the step from the predecessor they were made against. A version captured
   late moves in between two others, so null is also the answer when `prev` is not that predecessor. */
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const itemHash = (id) => crypto.createHash("sha1").update(id).digest("hex").slice(0, 10);

const cache = new Map();
function load(corpusDir, version) {
  const file = path.join(corpusDir, "versions", version, "attribution.json");
  if (!cache.has(file)) {
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw new Error(`${file}: ${e.message}`); }
    cache.set(file, doc);
  }
  return cache.get(file);
}

function attributionOf(corpusDir, version, axis, prev) {
  const a = (((load(corpusDir, version) || {}).axes) || {})[axis];
  if (!a || a.prev !== prev) return null;
  const items = new Map((a.items || []).map((it) => [it.h, it]));
  const rest = a.control && a.repeat ? "version" : null;
  return { items, of: (id) => { const it = items.get(itemHash(id)); return it ? it.v : rest; } };
}

module.exports = { itemHash, attributionOf };
