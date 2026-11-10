/* Lineage — fine-grained request items (shared by build-data, audit-corpus, attribute).

   A request is flattened into a Map(itemId -> signature):
     beta:<name>            one per anthropic-beta value
     param:<key>            every top-level body key except system / tools / messages /
                            metadata; signature = its JSON
     param:~shape           message roles + content shapes + cache breakpoints
     sys:<line>             every non-empty line of the system prompt (the billing-header
                            block is skipped — it carries the version and a per-request nonce)
     ctx:<line>             every non-empty line of every message block
     tool:<name>            the tool's structure (everything but its texts)
     tl:<name>:<line>       every line of the tool's description, and every schema
                            property description as "<path>: <line>"

   Line granularity is the point: a row that reads "system prompt +467 chars" can then be
   split into the 426 chars one cause explains and the 41 another does.

   diffItems(a, b) -> [{ id, change: "added" | "removed" | "changed" }]
   Matchers (annotations.json / attribution) are plain objects:
     { beta: "name" } · { param: "key" } · { sys: "substring" } · { ctx: "substring" }
     { tool: "Name" }                    the tool itself: its presence, structure and every text line
     { tool: "Name", text: "substring" } only that tool's text lines containing the substring
     { tool: "Name", structure: true }   only the tool's presence and structure, not its texts
     optional  change: "added" | "removed" | "changed"  */
"use strict";

const lines = (s) => String(s == null ? "" : s).split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim() !== "");

function schemaTexts(node, pathStr, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) { node.forEach((n, i) => schemaTexts(n, pathStr + "[" + i + "]", out)); return; }
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (k === "description" && typeof v === "string") { for (const l of lines(v)) out.push((pathStr || "schema") + ": " + l); continue; }
    schemaTexts(v, pathStr ? pathStr + "." + k : k, out);
  }
}
function stripTexts(node) {
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map(stripTexts);
  const o = {};
  for (const k of Object.keys(node)) { if (k === "description" && typeof node[k] === "string") continue; o[k] = stripTexts(node[k]); }
  return o;
}

/* body: parsed request body; betas: array; clean: string sanitizer (identity for an
   already-sanitized corpus). */
function itemsOf(body, betas, clean) {
  const c = clean || ((s) => s);
  const cj = (o) => JSON.parse(c(JSON.stringify(o === undefined ? null : o)));
  const m = new Map();
  for (const b of betas || []) m.set("beta:" + b, "1");
  for (const k of Object.keys(body || {})) {
    if (k === "system" || k === "tools" || k === "messages" || k === "metadata") continue;
    m.set("param:" + k, JSON.stringify(cj(body[k])));
  }
  const sysArr = Array.isArray(body.system) ? body.system : (body.system ? [body.system] : []);
  sysArr.forEach((b) => {
    const text = c(typeof b === "string" ? b : (b && b.text) || "");
    if (/^x-anthropic-billing-header:/.test(text)) return;
    for (const l of lines(text)) m.set("sys:" + l, "1");
  });
  const shape = [];
  for (const msg of body.messages || []) {
    const content = Array.isArray(msg.content) ? msg.content : [{ type: "text", text: String(msg.content) }];
    shape.push(msg.role + ":" + (Array.isArray(msg.content) ? "arr" : "str") + content.length + (content.some((x) => x && x.cache_control) ? "*" : ""));
    for (const blk of content) {
      const text = c(blk && blk.text != null ? blk.text : JSON.stringify(blk));
      for (const l of lines(text)) m.set("ctx:" + l, "1");
    }
  }
  m.set("param:~shape", shape.join(" "));
  for (const t of body.tools || []) {
    const name = t.name || t.type || "?";
    const tt = cj(t);
    m.set("tool:" + name, JSON.stringify(stripTexts(tt)));
    for (const l of lines(tt.description)) m.set("tl:" + name + ":" + l, "1");
    const st = []; schemaTexts(tt.input_schema, "", st);
    for (const l of st) m.set("tl:" + name + ":" + l, "1");
  }
  return m;
}

function diffItems(a, b) {
  const out = [];
  for (const [id, sig] of b) {
    if (!a.has(id)) out.push({ id, change: "added" });
    else if (a.get(id) !== sig) out.push({ id, change: "changed" });
  }
  for (const id of a.keys()) if (!b.has(id)) out.push({ id, change: "removed" });
  return out;
}

const kindOf = (id) => id.slice(0, id.indexOf(":"));
const toolOf = (id) => { const r = id.slice(id.indexOf(":") + 1); return kindOf(id) === "tl" ? r.slice(0, r.indexOf(":")) : r; };

function matchItem(matcher, item) {
  if (matcher.change && matcher.change !== item.change) return false;
  const k = kindOf(item.id), rest = item.id.slice(k.length + 1);
  if (matcher.beta !== undefined) return k === "beta" && rest === matcher.beta;
  if (matcher.param !== undefined) return k === "param" && rest === matcher.param;
  if (matcher.sys !== undefined) return k === "sys" && rest.includes(matcher.sys);
  if (matcher.ctx !== undefined) return k === "ctx" && rest.includes(matcher.ctx);
  if (matcher.tool !== undefined) {
    if (k !== "tool" && k !== "tl") return false;
    if (toolOf(item.id) !== matcher.tool) return false;
    if (matcher.structure) return k === "tool";
    if (matcher.text === undefined) return true;
    return k === "tl" && rest.slice(matcher.tool.length + 1).includes(matcher.text);
  }
  return false;
}

/* Short human label for an item (attribution files, tooltips, audit output). */
function labelOf(id, max) {
  const k = kindOf(id), rest = id.slice(k.length + 1), n = max || 90;
  const cut = (s) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  if (k === "beta" || k === "param") return k + " " + rest;
  if (k === "tool") return "tool " + rest;
  if (k === "tl") return "tool " + toolOf(id) + ": " + cut(rest.slice(toolOf(id).length + 1));
  return (k === "sys" ? "system: " : "context: ") + cut(rest);
}

module.exports = { itemsOf, diffItems, matchItem, labelOf, kindOf, toolOf };
