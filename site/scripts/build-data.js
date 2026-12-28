/* ============================================================
   Lineage — corpus ingest pipeline (Node script — run with `node`)
   Rebuilds ../public/data.js from a capture corpus.

   Usage:
     node scripts/build-data.js <corpusDir> [outFile]

   <corpusDir> layout (the version-matrix output):
     manifest.json
     versions/<v>/full.json
     versions/<v>/status.json
     versions/<v>/variants/<id>.json          (optional, pinned-model captures)
     versions/<v>/variants/<id>.status.json

   What it does (mirrors the rules used to build the shipped data.js):
   1. SANITIZE  — home paths → <homedir>, emails → <email>, sk-ant → <token>;
                  metadata.user_id fields → <name>(N chars).
   2. HEADERS   — denylist+mask, not whitelist: drop volatile/infra headers,
                  mask auth to <masked>(N chars), ship everything else verbatim.
   3. EXTRACT   — system blocks / tools / messages (deduped into shared pools),
                  message shape (system-reminder kinds, the parts of the injected
                  context, probe, cache breaks), tool fields besides name /
                  description / schema,
                  params (max_tokens, temperature, stream, effort, thinking,
                  context_management, diagnostics, fallbacks), betas, the full
                  top-level body_keys set (catch-all so a NEW request field surfaces),
                  response usage / reply / stop_reason / model echo,
                  regime from status.json.
   4. DELTAS    — vs previous MAIN version (aux versions never become baseline):
                  tools and their fields, betas, reminders, the parts of the injected
                  context and the sections of the system prompt whose text changed,
                  the layout of the messages, billing-header fields, probe, effort,
                  system chars, max_tokens, model, thinking, regime, temperature, stream,
                  fallbacks, context_management, diagnostics, body_keys add/remove
                  (sentinel — fires only for an UNTRACKED new field), system block count. A row whose delta stays
                  empty although the line-level comparison finds a difference names
                  that difference (other_changed), so "no change" is never said of a
                  changed request. released (corpus/releases.json) dates the rows.
   5. VARIANTS  — pinned-model captures attach under VERSIONS[v].variants with
                  the curated model_axis_diff from their status.json.
   6. NOTES     — corpus/annotations.json marks the deltas that are not version
                  changes (server-side rollouts, per-capture toggles, account state,
                  capture artifacts). Each row whose line-level diff an annotation
                  matches carries the annotation ids; NOTES holds their verdict + title.
                  versions/<v>/attribution.json (written by capture/cycle.sh from a
                  same-window control + repeat capture) adds the items found to be
                  server-side or unstable at capture time, as "auto:" notes.
   7. PII GATE  — after serialization, scan for raw home paths / emails /
                  sk-ant tokens; exit(1) loudly if anything survived.

   The UI is fully data-driven: regenerate data.js and every view (timeline,
   explorer, compare, search, counts) picks the new versions up automatically.
   ============================================================ */

const fs = require("fs");
const path = require("path");
const { FAMILIES } = require("./lib/corpus.js");
const { itemsOf, diffItems, kindOf, toolOf, labelOf } = require("./lib/items.js");
const { contextParts, promptParts, billingFields, isBilling } = require("./lib/parts.js");
const { loadAnnotations, notesFor, NON_VERSION } = require("./lib/annotations.js");
const { attributionOf, itemHash } = require("./lib/attribution.js");

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(`usage: node site/scripts/build-data.js <corpusDir> [outFile] [--emit-json <dir>]

  Builds site/public/data.js (window.LINEAGE_DATA) from the corpus, then
  re-scans its own output for PII and exits 1 on any hit (built-in gate).
  --emit-json <dir>  also emit the static JSON API (v/<version>[-<variant>].json
                     + index.json + latest.json)`);
  process.exit(0);
}
let emitDir = null;
const emitIdx = args.indexOf("--emit-json");
if (emitIdx >= 0) { emitDir = args[emitIdx + 1]; args.splice(emitIdx, 2); }
const [corpusDir, outArg] = args;
if (!corpusDir) { console.error("usage: node site/scripts/build-data.js <corpusDir> [outFile] [--emit-json <dir>]  (--help for details)"); process.exit(1); }
const OUT = outArg || path.join(__dirname, "..", "public", "data.js");

/* ---------- sanitize ----------
   Shape-identical to the corpus-level scrubber (../../sanitize/sanitize.js).
   Change either side and you MUST sync the other; the guarded invariant is
   that data.js built before and after corpus sanitization is byte-identical.
   - home paths: the operator's real home and the home the repo sits in, no
     other (corpus-authored examples like
     "/Users/name/My Documents" in the Bash quoting demo stay verbatim);
     only the identifying prefix is replaced with `~` — the tail is kept
   - emails: operator only; @anthropic.com is corpus content
   - dates: "Today's date …" masked only when the value equals the version's
     capture day (CAP_DAY) — constant corpus examples like 2025-07-01 stay */
const os = require("os");
const crypto = require("crypto");
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const HOMES = [os.homedir(), (/^\/(?:Users|home)\/[^/]+/.exec(__dirname) || [])[0]].filter(Boolean);
const RE_OP_HOME = new RegExp("(?:" + HOMES.map(reEsc).join("|") + ")(?=/|\\b)", "g");
let CAP_DAY = null; // capture day of the version being parsed; set by the walk
/* capDay ±1 day: the injected local "today" can differ from the UTC capture
   stamp by a calendar day when a capture straddles midnight (shape-identical to
   captureDays() in ../../sanitize/sanitize.js — keep both in sync). */
function captureDays(capDay) {
  const base = Date.parse(capDay + "T00:00:00Z");
  return new Set([-1, 0, 1].map((n) => new Date(base + n * 86400000).toISOString().slice(0, 10)));
}
function sanitize(s) {
  if (s == null) return s;
  let out = String(s)
    .replace(RE_OP_HOME, "~")
    .replace(/[A-Za-z0-9._%+-]+@(?!anthropic\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>")
    .replace(/sk-ant-[A-Za-z0-9_\-]+/g, "<token>");
  if (CAP_DAY) { const days = captureDays(CAP_DAY); out = out.replace(/(Today's date(?: is|:)) (20\d\d-\d\d-\d\d)/g, (m, p1, d) => days.has(d) ? `${p1} <date>` : m); }
  return out;
}
function sanitizeJSON(obj) { return obj == null ? null : JSON.parse(sanitize(JSON.stringify(obj))); }
function maskIdNamed(name, v) { const s = String(v); if (/^<[^>]+>(\(\d+ chars\))?$/.test(s)) return s; /* already masked by corpus-level sanitize — pass through */ const m = s.length; return m > 10 ? `<${name}>(${m} chars)` : `<${name}>`; }
function sanitizeMetadata(md) {
  if (!md) return null;
  let uid = md.user_id;
  if (typeof uid === "string") {
    try { const o = JSON.parse(uid); const out = {}; for (const k of Object.keys(o)) out[k] = maskIdNamed(k, o[k]); return { user_id: out }; }
    catch (e) { return { user_id: maskIdNamed("user_id", uid) }; }
  }
  if (uid && typeof uid === "object") { const out = {}; for (const k of Object.keys(uid)) out[k] = maskIdNamed(k, uid[k]); return { user_id: out }; }
  return sanitizeJSON(md);
}

/* data_flow (from 2.1.330): the random ids of the one request, UUID version 4 */
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function maskFlow(x, key) {
  if (typeof x === "string") return UUID4.test(x) ? maskIdNamed(key, x) : x;
  if (Array.isArray(x)) return x.map((y) => maskFlow(y, key));
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, maskFlow(v, k)]));
  return x;
}

/* X-Cc-Atis (some requests of 2.1.238–2.1.316): the group part of an experiment assignment, as a short digest */
function atisLabel(v) {
  const s = String(v);
  if (/^<[^>]+>(\(\d+ chars\))?$/.test(s)) return s;
  const p = s.split("."), group = p[0] === "v1" && p[1] ? p[1] : s;
  return `<atis#${crypto.createHash("sha256").update(group).digest("hex").slice(0, 6)}>(${s.length} chars)`;
}

/* ---------- headers: denylist + mask ---------- */
const HDR_DROP = /^(request-id|date|x-request-id|anthropic-ratelimit-|cf-ray|x-client-request-id|x-claude-code-session-id|content-length|host|connection|accept-encoding)/i;
const HDR_MASK = /^(authorization|x-api-key|cookie|proxy-authorization)$/i;
const HDR_ATIS = /^x-cc-atis$/i;
function cleanHeaders(hsrc) {
  const out = {};
  for (const k of Object.keys(hsrc || {})) {
    if (HDR_DROP.test(k)) continue;
    const v = Array.isArray(hsrc[k]) ? hsrc[k][0] : hsrc[k];
    if (HDR_MASK.test(k)) { const s = String(v); out[k] = /</.test(s) ? s : `<masked>(${s.length} chars)`; continue; }
    if (HDR_ATIS.test(k)) { out[k] = atisLabel(v); continue; }
    out[k] = sanitize(v);
  }
  return out;
}

/* ---------- message shape ---------- */
function blockKinds(text) {
  const k = []; const has = re => re.test(text);
  if (has(/# claudeMd|Codebase and user instructions are shown below|Contents of \S+CLAUDE\.md/)) k.push("claude-md");
  if (has(/auto-memory|MEMORY\.md/)) k.push("auto-memory");
  if (has(/# userEmail/)) k.push("user-email");
  if (has(/# currentDate|Today's date is/)) k.push("current-date");
  if (has(/# gitStatus|This is the git status/)) k.push("git-status");
  if (has(/# directoryStructure/)) k.push("directory-structure");
  if (has(/SessionStart|Session note:/)) k.push("session-start-hook");
  if (has(/skills are available|user-invocable skills|<available-skills>|following skills are available/i)) k.push("available-skills");
  if (has(/deferred tools|available-deferred-tools|via ToolSearch/i)) k.push("deferred-tools");
  if (has(/important-instruction-reminders/)) k.push("instruction-reminders");
  if (has(/ultracode|ultrareview/i)) k.push("ultracode-status");
  if (has(/Attribution for git commits/)) k.push("attribution");
  if (has(/You have been invoked in the following environment/)) k.push("environment");
  if (has(/Available agent types for the Agent tool/)) k.push("agent-types");
  if (has(/<total_tokens>/)) k.push("token-budget");
  return k;
}
function classifyProbe(text) {
  if (/Reply with the single word:\s*ping/i.test(text)) return "ping";
  if (/\bWarmup\b/i.test(text)) return "warmup";
  return "other";
}
/* Block-grade signatures for the cached system prompt. blockKinds() is deliberately loose for
   message blocks, but the system prompt mentions MEMORY.md, skills and ultrareview in prose,
   and prose is not a location — only the injected block itself is (e.g. the runtime
   Environment block, which lived in the system prompt until 2.1.266). */
function systemBlockKinds(text) {
  const k = []; const has = re => re.test(text);
  if (has(/Contents of \S+CLAUDE\.md/)) k.push("claude-md");
  if (has(/Contents of \S+MEMORY\.md/)) k.push("auto-memory");
  if (has(/# userEmail/)) k.push("user-email");
  if (has(/Today's date is/)) k.push("current-date");
  if (has(/This is the git status/)) k.push("git-status");
  if (has(/<session-start-hook>|SessionStart:\w+ hook/)) k.push("session-start-hook");
  if (has(/<available-skills>|following skills are available/i)) k.push("available-skills");
  if (has(/<available-deferred-tools>|The following deferred tools/)) k.push("deferred-tools");
  if (has(/# important-instruction-reminders/)) k.push("instruction-reminders");
  if (has(/Attribution for git commits/)) k.push("attribution");
  if (has(/You have been invoked in the following environment/)) k.push("environment");
  if (has(/<total_tokens>/)) k.push("token-budget");
  return k;
}
function messageShape(msgs, system) {
  const blocks = []; const allKinds = new Set(); let probe = null, cacheBreaks = 0;
  /* Where each reminder kind first appears (`role@messageIndex`): a kind that survives
     a version but moves — e.g. the date leaving the first user turn for the mid-turn
     Environment block in 2.1.266 — is a change in its own right, not a no-op. */
  const kindLocations = {}; let reminderBlocks = 0;
  msgs.forEach((m, mi) => (m.content || []).forEach(c => {
    const text = c.text || "";
    const wrapped = /<system-reminder>/.test(text);
    // Count reminders, not content blocks: the sonnet axis concatenates several complete
    // <system-reminder>…</system-reminder> pairs into one mid-turn content block (2.1.203+).
    reminderBlocks += (text.match(/<system-reminder>/g) || []).length;
    const kinds = blockKinds(text); kinds.forEach(k => { allKinds.add(k); if (!(k in kindLocations)) kindLocations[k] = `${m.role}@${mi}`; });
    if (kinds.length === 0 && !wrapped) { const p = classifyProbe(text); if (p && !probe) probe = p; }
    if (c.cache) cacheBreaks++;
    blocks.push({ role: m.role, wrapper: wrapped ? "system-reminder" : null, kinds, cache: c.cache || null });
  }));
  /* The cached system prompt is a location too (`system[]`), for kinds no message carries —
     matched with block-grade signatures only (see systemBlockKinds). */
  (system || []).forEach(b => systemBlockKinds(b.text || "").forEach(k => { if (!(k in kindLocations)) kindLocations[k] = "system[]"; }));
  /* The parts of the injected context, each as the id of its text: two captures differ in a part
     when the ids do. */
  const parts = Object.fromEntries([...contextParts(msgs)].map(([k, text]) => [k, partId(text)]));
  return { message_count: msgs.length, block_count: blocks.length, blocks, reminder_kinds: [...allKinds], kind_locations: kindLocations, reminder_blocks: reminderBlocks, parts, probe: probe || "none", cache_breaks: cacheBreaks };
}

/* ---------- response parsing (sse or json body) ---------- */
function respText(resp) { if (!resp) return ""; return typeof resp.body === "string" ? resp.body : JSON.stringify(resp.body || ""); }
function parseUsage(resp) {
  const text = respText(resp); if (!text) return null;
  const num = re => { const m = text.match(re); return m ? Number(m[1]) : null; };
  const str = re => { const m = text.match(re); return m ? m[1] : null; };
  const u = {
    input_tokens: num(/"input_tokens":(\d+)/), output_tokens: num(/"output_tokens":(\d+)/),
    cache_read_input_tokens: num(/"cache_read_input_tokens":(\d+)/), cache_creation_input_tokens: num(/"cache_creation_input_tokens":(\d+)/),
    "cache_creation.ephemeral_5m_input_tokens": num(/"ephemeral_5m_input_tokens":(\d+)/),
    "cache_creation.ephemeral_1h_input_tokens": num(/"ephemeral_1h_input_tokens":(\d+)/),
    thinking_tokens: num(/"thinking_tokens":(\d+)/),
    service_tier: str(/"service_tier":"([^"]*)"/), inference_geo: str(/"inference_geo":"([^"]*)"/),
  };
  Object.keys(u).forEach(k => { if (u[k] == null) delete u[k]; });
  const ae = text.match(/"applied_edits":\[([^\]]*)\]/);
  if (ae) u["context_management.applied_edits"] = ae[1].trim() ? (ae[1].match(/\{/g) || []).length : 0;
  return Object.keys(u).length ? u : null;
}
function parseReply(resp) {
  const text = respText(resp); if (!text) return { reply: null, stop_reason: null };
  const deltas = [...text.matchAll(/"type":"text_delta","text":"((?:[^"\\]|\\.)*)"/g)].map(m => m[1]);
  let reply = deltas.join("");
  if (reply) { try { reply = JSON.parse('"' + reply + '"'); } catch (e) {} }
  const stop = (text.match(/"stop_reason":"([^"]+)"/) || [])[1] || null;
  return { reply: sanitize(reply) || null, stop_reason: stop };
}
function parseRespModel(resp) {
  const text = respText(resp); if (!text) return null;
  const ri = text.indexOf('"response"'); // body may itself be the response payload
  const seg = ri >= 0 ? text.slice(ri) : text;
  const m = seg.match(/\\?"model\\?"\s*:\s*\\?"([A-Za-z0-9.\-\[\]]+)\\?"/);
  return m ? m[1] : null;
}

/* ---------- dedupe pools ---------- */
const BLOCKS = {}, blockMap = new Map(); let bId = 0;
const TOOLDEFS = {}, toolMap = new Map(); let dId = 0;
const MESSAGES = {}, msgMap = new Map(); let mId = 0;
const TOOLFIELDS = {}, fieldMap = new Map(); let fId = 0;
const partMap = new Map();
const blockId = t => { let id = blockMap.get(t); if (!id) { id = "b" + bId++; blockMap.set(t, id); BLOCKS[id] = t; } return id; };
const toolId = o => { const k = JSON.stringify(o); let id = toolMap.get(k); if (!id) { id = "d" + dId++; toolMap.set(k, id); TOOLDEFS[id] = o; } return id; };
const fieldsId = o => { const k = JSON.stringify(o); let id = fieldMap.get(k); if (!id) { id = "f" + fId++; fieldMap.set(k, id); TOOLFIELDS[id] = o; } return id; };
const partId = t => { if (!partMap.has(t)) partMap.set(t, partMap.size); return partMap.get(t); };
const msgId = a => { const k = JSON.stringify(a); let id = msgMap.get(k); if (!id) { id = "m" + mId++; msgMap.set(k, id); MESSAGES[id] = a; } return id; };

/* ---------- per-capture parse ---------- */
// The character deltas leave the billing header out (App.jsx does the same for the model axis): its values
// belong to the single request. A new field in it is a change of its own, see billingFields.
const deltaChars = texts => texts.reduce((n, t) => n + (isBilling(t) ? 0 : t.length), 0);
function parseCapture(j, regime) {
  const body = (j.request && j.request.body) || {};
  if (body.data_flow) body.data_flow = maskFlow(body.data_flow, "id");
  const sysArr = (body.system || []).map(b => sanitize(b.text || ""));
  const blocks = sysArr.map(blockId);
  const system_chars = sysArr.reduce((a, t) => a + t.length, 0);
  const toolsArr = (body.tools || []).map(tl => ({ name: tl.name, description: sanitize(tl.description || ""), schema: sanitizeJSON(tl.input_schema || null) }));
  const toolIds = toolsArr.map(toolId);
  // what a tool carries besides those three, e.g. cache_control, eager_input_streaming, or the model of the advisor
  const toolFields = {};
  for (const { name, description, input_schema, ...rest } of body.tools || []) if (Object.keys(rest).length) toolFields[name] = sanitizeJSON(rest);
  const toolNames = {}; toolsArr.forEach((t, i) => { toolNames[t.name] = toolIds[i]; });
  const msgs = (body.messages || []).map(m => ({
    role: m.role,
    content: (Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content) }]).map(c => {
      const cc = c.cache_control ? { type: c.cache_control.type || "ephemeral", ...(c.cache_control.ttl ? { ttl: c.cache_control.ttl } : {}) } : null;
      return { text: sanitize(c.text != null ? c.text : JSON.stringify(c)), cache: cc };
    }),
  }));
  const shape = messageShape(msgs, sysArr.map(t => ({ text: t })));
  // Sections of the system prompt (`# …`, the same grammar as the site's compare view): one that
  // appears, vanishes (e.g. "# Reporting outcomes" in 2.1.257) or is reworded is named, not just
  // counted in chars. Build-time only: consumed by computeDelta, then stripped like the other `_` fields.
  const _prompt = promptParts(sysArr);
  // MCP async-connect race (2.1.153+): when the server hadn't finished connecting
  // at first-request build, mcp__* is replaced by a "still connecting" notice. This
  // is a capture-time state, not a version property — flag it so the UI can mark it.
  const mcp_connecting = msgs.some(m => m.content.some(c => /still connecting/i.test(c.text || "")));
  const hsrc = (j.request && j.request.headers) || {};
  const headers = cleanHeaders(hsrc);
  const betas = (headers["Anthropic-Beta"] || "").split(",").map(s => s.trim()).filter(Boolean);
  const rep = parseReply(j.response);
  return {
    result: "ok", model: body.model, http_status: (j.response && j.response.status) || null, regime, aux: false,
    system_chars, _delta_chars: deltaChars(sysArr), _prompt, _billing: billingFields(sysArr), tools_count: toolIds.length, blocks, tools: toolIds,
    ...(Object.keys(toolFields).length ? { tool_fields: fieldsId(toolFields) } : {}), headers, betas,
    body_keys: Object.keys(body).sort(),
    max_tokens: body.max_tokens != null ? body.max_tokens : null,
    temperature: body.temperature != null ? body.temperature : null,
    stream: body.stream != null ? body.stream : null,
    effort: (body.output_config && body.output_config.effort) || null,
    thinking: body.thinking ? sanitizeJSON(body.thinking) : null,
    diagnostics: body.diagnostics ? sanitizeJSON(body.diagnostics) : null,
    metadata: sanitizeMetadata(body.metadata),
    context_management: body.context_management ? sanitizeJSON(body.context_management) : null,
    fallbacks: body.fallbacks ? sanitizeJSON(body.fallbacks) : null,
    usage: parseUsage(j.response),
    messagesId: msgs.length ? msgId(msgs) : null,
    msg_shape: shape,
    ...(mcp_connecting ? { mcp_connecting: true } : {}),
    reply: rep.reply, stop_reason: rep.stop_reason,
    response_model: parseRespModel(j.response),
    _toolNames: toolNames, _toolFields: toolFields,
    _items: itemsOf(body, betas, sanitize),
  };
}

/* ---------- read corpus ---------- */
const manifest = JSON.parse(fs.readFileSync(path.join(corpusDir, "manifest.json"), "utf8"));
const failSet = new Set((manifest.failed || []).map(f => f.version));
const AUX = new Set((manifest.auxiliary_captures || []).map(a => a.version));
const skey = v => v.split(".").map(Number);
const cmpV = (a, b) => { const x = skey(a), y = skey(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };
const versions = [...new Set(manifest.versions || [])].sort(cmpV);

const VERSIONS = {}, parsed = {};
for (const v of versions) {
  if (failSet.has(v)) { VERSIONS[v] = { result: "fail", error: "no-capture" }; continue; }
  const dir = path.join(corpusDir, "versions", v);
  let full, status = {};
  try { full = JSON.parse(fs.readFileSync(path.join(dir, "full.json"), "utf8")); }
  catch (e) { VERSIONS[v] = { result: "fail", error: "missing-capture" }; continue; }
  try { status = JSON.parse(fs.readFileSync(path.join(dir, "status.json"), "utf8")); } catch (e) {}
  CAP_DAY = (String(status.captured_at || "").match(/^20\d\d-\d\d-\d\d/) || [null])[0];
  const rec = parseCapture(full, status.regime || "js");
  rec.aux = AUX.has(v);
  rec.captured_at = CAP_DAY;   // capture day — lets the UI flag diffs that span a capture-date seam (server-side drift, not a version change)
  /* variants (pinned-model captures) */
  const vdir = path.join(dir, "variants");
  if (fs.existsSync(vdir)) {
    rec.variants = [];
    for (const f of fs.readdirSync(vdir).filter(n => n.endsWith(".json") && !n.endsWith(".status.json")).sort()) {
      const id = f.replace(/\.json$/, "");
      let vfull, vstatus = {};
      try { vfull = JSON.parse(fs.readFileSync(path.join(vdir, f), "utf8")); } catch (e) { continue; }
      try { vstatus = JSON.parse(fs.readFileSync(path.join(vdir, id + ".status.json"), "utf8")); } catch (e) {}
      CAP_DAY = (String(vstatus.captured_at || status.captured_at || "").match(/^20\d\d-\d\d-\d\d/) || [null])[0];
      const det = parseCapture(vfull, status.regime || "js");
      det.captured_at = CAP_DAY;
      /* The `_` fields stay until the lens chains are computed; the cleanup loop below the
         INDEX strips them from variants too. */
      const ax = vstatus.model_axis_diff || {};
      rec.variants.push({
        id, pinned_model: vstatus.pinned_model || null, model_in_request: vstatus.model_in_request || det.model,
        axis: { vs: ax.vs || null, changed: ax.changed || [], identical: ax.identical || [], note: ax.note || null },
        detail: det,
      });
    }
    /* Informative-first order: variants pinned to a DIFFERENT model before ones
       pinned to the default model itself — anything reading variants[0] (e.g.
       the timeline badge) gets a real alternate model, not a duplicate.
       Families sort alphabetically; INSIDE a family the newest generation
       comes first (sonnet-5-5 before sonnet-5 at a handover version). */
    const famBase = m => String(m || "").replace(/^claude-/, "").replace(/-\d{8}$/, "");
    const famName = m => famBase(m).replace(/[-\d].*$/, "");
    const famNums = m => (famBase(m).match(/\d+/g) || []).map(Number);
    const genDesc = (a, b) => { const x = famNums(a), y = famNums(b);
      for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] || 0) - (x[i] || 0); if (d) return d; } return 0; };
    rec.variants.sort((a, b) =>
      ((a.model_in_request === rec.model) - (b.model_in_request === rec.model)) ||
      famName(a.model_in_request).localeCompare(famName(b.model_in_request)) ||
      genDesc(a.model_in_request, b.model_in_request) ||
      a.id.localeCompare(b.id));
    if (!rec.variants.length) delete rec.variants;
  }
  parsed[v] = rec;
  VERSIONS[v] = rec;
}

/* ---------- deltas vs previous main ---------- */
// body_keys is a SENTINEL for genuinely new/untracked request fields: each key
// below is already surfaced by its own extraction + specific delta, so exclude
// them — body_keys_added/removed fires ONLY for a field we don't otherwise handle
// (today that's nothing; it lights up the day an unnamed param appears).
const KNOWN_BODY_KEYS = new Set(["model","system","tools","messages","max_tokens","temperature","stream","thinking","diagnostics","metadata","context_management","output_config","fallbacks"]);
const j = x => JSON.stringify(x ?? null);
const without = (a, b) => a.filter(x => !b.includes(x));
// Delta between two parsed captures (canonical chain and lens chains share it). It has a key only
// for what changed, and the timeline shows every one of them (deltaBadges in kit-lib.jsx).
function computeDelta(prevMain, cur) {
    const d = {};
    const pN = Object.keys(prevMain._toolNames), cN = Object.keys(cur._toolNames);
    const pSet = new Set(pN), cSet = new Set(cN);
    const ta = cN.filter(n => !pSet.has(n)); if (ta.length) d.tools_added = ta;
    const tr = pN.filter(n => !cSet.has(n)); if (tr.length) d.tools_removed = tr;
    const tm = cN.filter(n => pSet.has(n) && prevMain._toolNames[n] !== cur._toolNames[n]); if (tm.length) d.tools_modified = tm;
    const tf = new Map();   // field -> tools that both sides have and that carry it differently
    for (const n of cN) if (pSet.has(n)) {
      const x = prevMain._toolFields[n] || {}, y = cur._toolFields[n] || {};
      for (const f of new Set([...Object.keys(x), ...Object.keys(y)])) if (j(x[f]) !== j(y[f])) tf.set(f, [...(tf.get(f) || []), n]);
    }
    if (tf.size) d.tool_fields_changed = [...tf].map(([field, tools]) => ({ field, tools }));
    const pB = new Set(prevMain.betas), cB = new Set(cur.betas);
    const ba = cur.betas.filter(x => !pB.has(x)); if (ba.length) d.betas_added = ba;
    const br = prevMain.betas.filter(x => !cB.has(x)); if (br.length) d.betas_removed = br;
    const pR = new Set(prevMain.msg_shape.reminder_kinds), cR = new Set(cur.msg_shape.reminder_kinds);
    const pL = prevMain.msg_shape.kind_locations || {}, cL = cur.msg_shape.kind_locations || {};
    // A kind that merely relocated (e.g. the Environment block crossing from the cached system
    // prompt into a per-turn message) is reported once, as a move — not also as added/removed.
    const mv = Object.keys(cL).filter(x => pL[x] && pL[x] !== cL[x]).map(x => ({ kind: x, from: pL[x], to: cL[x] }));
    const moved = new Set(mv.map(m => m.kind));
    const ra = cur.msg_shape.reminder_kinds.filter(x => !pR.has(x) && !moved.has(x)); if (ra.length) d.reminders_added = ra;
    const rr = prevMain.msg_shape.reminder_kinds.filter(x => !cR.has(x) && !moved.has(x)); if (rr.length) d.reminders_removed = rr;
    if (mv.length) d.reminders_moved = mv;
    const pRB = prevMain.msg_shape.reminder_blocks, cRB = cur.msg_shape.reminder_blocks;
    if (pRB != null && cRB != null && pRB !== cRB) d.reminder_blocks_changed = { from: pRB, to: cRB };
    // parts of the context that both sides have, with another text; one that neither side lists as a kind counts as well
    const pP = prevMain.msg_shape.parts, cP = cur.msg_shape.parts, told = new Set([...ra, ...rr]);
    const cx = [...new Set([...Object.keys(cP), ...Object.keys(pP)])].filter(k => cP[k] !== pP[k] && !told.has(k) && !(moved.has(k) && !(k in cP && k in pP)));
    if (cx.length) d.context_changed = cx;
    // how the messages are laid out: "user[2]* system" = two blocks, one with a cache breakpoint, then a plain text
    const layout = p => p._items.get("param:~shape").replace(/:arr(\d+)/g, "[$1]").replace(/:str1/g, "");
    if (layout(prevMain) !== layout(cur)) d.messages_changed = { from: layout(prevMain), to: layout(cur) };
    if (prevMain.msg_shape.probe !== cur.msg_shape.probe) d.probe_changed = { from: prevMain.msg_shape.probe, to: cur.msg_shape.probe };
    if ((prevMain.effort || null) !== (cur.effort || null)) d.effort_changed = { from: prevMain.effort || null, to: cur.effort || null };
    if (j(prevMain.thinking) !== j(cur.thinking)) d.thinking_changed = { from: prevMain.thinking ? prevMain.thinking.type : null, to: cur.thinking ? cur.thinking.type : null };
    if (prevMain.regime !== cur.regime) d.regime_changed = { from: prevMain.regime, to: cur.regime };
    if (j(prevMain.temperature) !== j(cur.temperature)) d.temperature_changed = { from: prevMain.temperature ?? null, to: cur.temperature ?? null };
    if (j(prevMain.stream) !== j(cur.stream)) d.stream_changed = { from: prevMain.stream ?? null, to: cur.stream ?? null };
    if (j(prevMain.context_management) !== j(cur.context_management)) d.context_management_changed = { from: prevMain.context_management, to: cur.context_management };
    if (j(prevMain.diagnostics) !== j(cur.diagnostics)) d.diagnostics_changed = { from: prevMain.diagnostics, to: cur.diagnostics };
    if (j(prevMain.fallbacks) !== j(cur.fallbacks)) d.fallbacks_changed = { from: prevMain.fallbacks, to: cur.fallbacks };
    const scd = cur._delta_chars - prevMain._delta_chars; if (scd) d.system_chars_delta = scd;
    const pS = prevMain._prompt, cS = cur._prompt, named = m => [...m.keys()].filter(Boolean);
    const sa = without(named(cS), named(pS)); if (sa.length) d.system_sections_added = sa;
    const sr = without(named(pS), named(cS)); if (sr.length) d.system_sections_removed = sr;
    const sc = [...cS.keys()].filter(h => pS.has(h) && pS.get(h) !== cS.get(h)); if (sc.length) d.system_sections_changed = sc;
    const bfa = without(cur._billing, prevMain._billing); if (bfa.length) d.billing_fields_added = bfa;
    const bfr = without(prevMain._billing, cur._billing); if (bfr.length) d.billing_fields_removed = bfr;
    if (prevMain.blocks.length !== cur.blocks.length) d.system_blocks_changed = { from: prevMain.blocks.length, to: cur.blocks.length };
    const pBK = new Set(prevMain.body_keys || []), cBK = new Set(cur.body_keys || []);
    const bka = (cur.body_keys || []).filter(x => !pBK.has(x) && !KNOWN_BODY_KEYS.has(x)); if (bka.length) d.body_keys_added = bka;
    const bkr = (prevMain.body_keys || []).filter(x => !cBK.has(x) && !KNOWN_BODY_KEYS.has(x)); if (bkr.length) d.body_keys_removed = bkr;
    if (prevMain.max_tokens !== cur.max_tokens) d.max_tokens_changed = { from: prevMain.max_tokens, to: cur.max_tokens };
    if (prevMain.model !== cur.model) d.model_changed = { from: prevMain.model, to: cur.model };
    if (!Object.keys(d).length) { const o = diffItems(prevMain._items, cur._items).map(it => labelOf(it.id, 60)); if (o.length) d.other_changed = o.slice(0, 4); }
    return d;
}
/* ---------- notes: annotations matched against each row's line-level diff ---------- */
const annotations = loadAnnotations(corpusDir);
const usedNotes = new Set();
// the part of a row's delta an item belongs to: sys, ctx, tool:<name>, beta:<name>, param:<key>
const partOf = id => { const k = kindOf(id); return k === "sys" || k === "ctx" ? k : k === "tl" ? "tool:" + toolOf(id) : id; };
// Automatic notes: what the capture-time attribution found (see lib/attribution.js).
const AUTO_NOTES = {
  "auto:server":   { verdict: "server", auto: true, title: { en: "The previous build, captured again in the same window, sends these too — the day changed them, not the build", zh: "同一时段重采的上一个构建同样发送这些内容——变化来自日期，不是构建" } },
  "auto:unstable": { verdict: "unstable", auto: true, title: { en: "A second capture of this build in the same window differs on these", zh: "同一时段对这个构建的再次采集在这些项上不一致" } },
};
// Notes on the step from (prevVersion, prev) to (version, cur) along an axis -> null, or
//   ids    the notes to show; a "version" entry acknowledges a real change and is not one of them
//   all    every changed item is accounted for by a non-version note
//   on     { id: [part…] }  what each note is about
//   whole  [part…]          the parts that non-version notes account for completely; "fields:<tool>" is
//                           a tool's structure (schema types, cache_control, …) as against its texts
//   auto   { "auto:…": { n, items } }  the items behind an automatic note, the first few
function rowNotes(axis, version, prevVersion, prev, cur) {
  if (!prev || !cur) return null;
  const diff = diffItems(prev._items, cur._items);
  if (!diff.length) return null;
  const { notes } = notesFor(annotations, axis, version, diff);
  const shown = notes.filter(x => x.verdict !== "version");
  // attribution speaks where no entry does
  const attr = attributionOf(corpusDir, version, axis, prevVersion);
  const auto = {};
  if (attr) for (const it of diff) {
    const v = attr.of(it.id);
    if ((v !== "server" && v !== "unstable") || notes.some(x => x.on.has(it.id))) continue;
    const id = "auto:" + v;
    (auto[id] = auto[id] || { on: new Set(), items: [] }).on.add(it.id);
    auto[id].items.push(attr.items.get(itemHash(it.id)).t);
  }
  for (const [id, x] of Object.entries(auto)) shown.push({ id, verdict: AUTO_NOTES[id].verdict, on: x.on });
  if (!shown.length) return null;
  shown.forEach(x => usedNotes.add(x.id));
  const nonVersion = new Set(shown.filter(x => NON_VERSION.has(x.verdict)).flatMap(x => [...x.on]));
  const open = new Set(diff.filter(it => !nonVersion.has(it.id)).map(it => partOf(it.id)));   // parts with a change left over
  const parts = ids => [...new Set([...ids].map(partOf))];
  return { ids: shown.map(x => x.id), all: open.size === 0 && shown.every(x => NON_VERSION.has(x.verdict)),
    on: Object.fromEntries(shown.map(x => [x.id, parts(x.on)])),
    whole: [...parts(diff.map(it => it.id)).filter(p => !open.has(p)),
      ...diff.filter(it => kindOf(it.id) === "tool" && it.change === "changed" && nonVersion.has(it.id)).map(it => "fields:" + toolOf(it.id))],
    auto: Object.keys(auto).length ? Object.fromEntries(Object.entries(auto).map(([id, x]) => [id, { n: x.items.length, items: x.items.slice(0, 6) }])) : null };
}
const attachNotes = (row, nr) => { if (!nr) return; row.notes = nr.ids; row.notes_on = nr.on; if (nr.whole.length) row.notes_whole = nr.whole; if (nr.all) row.notes_all = true; if (nr.auto) row.notes_auto = nr.auto; };

const deltas = {}, canonNotes = {};
let prevMain = null, prevMainV = null;
for (const v of versions) {
  const cur = parsed[v]; if (!cur) continue;
  deltas[v] = prevMain ? computeDelta(prevMain, cur) : null;
  if (prevMain && !cur.aux) canonNotes[v] = rowNotes("canonical", v, prevMainV, prevMain, cur);
  if (!cur.aux) { prevMain = cur; prevMainV = v; }
}

/* ---------- index (newest first) ---------- */
let released = {};
try { released = JSON.parse(fs.readFileSync(path.join(corpusDir, "releases.json"), "utf8")).released || {}; } catch (e) { /* undated rows */ }
const INDEX = [...versions].sort((a, b) => cmpV(b, a)).map(v => {
  const rec = parsed[v];
  if (!rec) return { version: v, result: "fail" };
  const row = { version: v, result: "ok", model: rec.model, tools_count: rec.tools_count, system_chars: rec.system_chars, aux: rec.aux, delta: deltas[v] };
  if (released[v]) row.released = released[v].slice(0, 10);
  if (rec.variants) row.variants = rec.variants.map(x => x.id);
  attachNotes(row, canonNotes[v]);
  return row;
});
/* ---------- model-family lenses (timeline axes) ---------- */
// Per family, resolve the sample that represents it at each version — the
// newest-generation pinned variant present, else the canonical request when
// the default model itself belongs to the family — and chain deltas along the
// axis. The family table lives in ./lib/corpus.js (shared with the audit tools);
// adding a future generation = one entry at the head of its `variants`.
const shortM = m => String(m || "").replace(/^claude-/, "").replace(/-\d{8}$/, "");
const LENSES = {};
for (const [fam, def] of Object.entries(FAMILIES)) {
  const chain = [];
  let prevDet = null, prevSample = null;
  for (const v of versions) {
    const rec = parsed[v]; if (!rec || rec.aux) continue;
    let sample = null, det = null;
    for (const vid of def.variants) {
      const hit = (rec.variants || []).find(x => x.id === vid);
      if (hit) { sample = vid; det = hit.detail; break; }
    }
    if (!sample && def.canonical.test(rec.model || "")) { sample = "canonical"; det = rec; }
    if (!sample) continue;
    const row = { version: v, sample, model: det.model, tools_count: det.tools_count };
    if (prevDet) {
      const d = computeDelta(prevDet, det);
      if (prevSample !== sample && (prevSample === "canonical" || sample === "canonical")) {
        row.sourceSwitch = true;
        // canonical resolves the dated model id, a pin passes the alias through —
        // same model, different spelling; not a model change.
        if (d.model_changed && shortM(d.model_changed.from) === shortM(d.model_changed.to)) delete d.model_changed;
      }
      if (shortM(prevDet.model) !== shortM(det.model)) row.handover = { from: shortM(prevDet.model), to: shortM(det.model) };
      row.delta = d;
      attachNotes(row, rowNotes(fam, v, chain[chain.length - 1].version, prevDet, det));
    } else row.delta = null;
    chain.push(row);
    prevDet = det; prevSample = sample;
  }
  chain.sort((a, b) => cmpV(b.version, a.version));  // newest-first, like INDEX
  LENSES[fam] = chain;
}

const strip = det => { for (const k of Object.keys(det)) if (k.startsWith("_")) delete det[k]; };
for (const v of versions) { const r = parsed[v]; if (r) { strip(r); (r.variants || []).forEach(x => strip(x.detail)); } }
const mains = versions.filter(v => parsed[v] && !parsed[v].aux).length;
const COUNTS = { total: versions.length, ok: mains, aux: AUX.size, fail: failSet.size };

/* ---------- serialize + PII gate ---------- */
const NOTES = {};
for (const a of annotations) if (usedNotes.has(a.id)) NOTES[a.id] = { verdict: a.verdict, title: a.title };
for (const [id, n] of Object.entries(AUTO_NOTES)) if (usedNotes.has(id)) NOTES[id] = n;
const out = { COUNTS, BLOCKS, TOOLDEFS, TOOLFIELDS, MESSAGES, VERSIONS, INDEX, LENSES, NOTES };
const json = JSON.stringify(out);
const leaks = [];
for (const [name, re] of [
  ["home path", new RegExp(HOMES.map(reEsc).join("|"))], // operator homes only; /Users/name examples are corpus content
  ["raw email", /[A-Za-z0-9._%+-]+@(?!anthropic\.com\b)[A-Za-z0-9-]+\.[A-Za-z]{2,}/], // @anthropic.com is corpus content
  ["sk-ant token", /sk-ant-[A-Za-z0-9_-]+/],
  ["raw X-Cc-Atis", /"x-cc-atis":"(?!<)/i],
]) {
  const m = json.match(re);
  if (m && m[0] !== "<email>") leaks.push(`${name}: …${json.slice(Math.max(0, m.index - 40), m.index + 60)}…`);
}
if (leaks.length) { console.error("PII GATE FAILED:\n" + leaks.join("\n")); process.exit(1); }

fs.writeFileSync(OUT, "/* Lineage — generated by scripts/build-data.js. Verbatim corpus, light sanitize, newest-first. */\nwindow.LINEAGE_DATA = " + json + ";\n");
console.log(`wrote ${OUT}`);
console.log(`versions=${COUNTS.total} main=${COUNTS.ok} aux=${COUNTS.aux} fail=${COUNTS.fail} blocks=${bId} tooldefs=${dId} messages=${mId} bytes=${json.length}`);

/* ---------- --emit-json: stable per-version JSON for curl/jq users ----------
   dist layout:
     <dir>/v/<version>.json                 immutable (version == content hash)
     <dir>/v/<version>-<variantId>.json     immutable
     <dir>/index.json                       short-cache alias (version list)
     <dir>/latest.json                      short-cache alias (newest main capture)
   Pair with _headers:
     /data/v/*        Cache-Control: public, max-age=31536000, immutable
     /data/index.json Cache-Control: public, max-age=300
     /data/latest.json Cache-Control: public, max-age=300                  */
if (emitDir) {
  const vDir = path.join(emitDir, "v");
  fs.mkdirSync(vDir, { recursive: true });
  const captureJSON = (rec, version, variantId) => {
    const det = variantId ? rec.variants.find(x => x.id === variantId).detail : rec;
    const body = {
      model: det.model,
      ...(det.max_tokens != null ? { max_tokens: det.max_tokens } : {}),
      ...(det.temperature != null ? { temperature: det.temperature } : {}),
      ...(det.stream != null ? { stream: det.stream } : {}),
      ...(det.thinking ? { thinking: det.thinking } : {}),
      ...(det.effort != null ? { output_config: { effort: det.effort } } : {}),
      ...(det.context_management ? { context_management: det.context_management } : {}),
      ...(det.diagnostics ? { diagnostics: det.diagnostics } : {}),
      ...(det.metadata ? { metadata: det.metadata } : {}),
      ...(det.fallbacks ? { fallbacks: det.fallbacks } : {}),
      system: (det.blocks || []).map(id => ({ type: "text", text: BLOCKS[id] })),
      tools: (det.tools || []).map(id => ({ name: TOOLDEFS[id].name, description: TOOLDEFS[id].description, input_schema: TOOLDEFS[id].schema, ...((TOOLFIELDS[det.tool_fields] || {})[TOOLDEFS[id].name] || {}) })),
      messages: det.messagesId != null ? MESSAGES[det.messagesId].map(m => ({ role: m.role, content: m.content.map(c => ({ type: "text", text: c.text, ...(c.cache ? { cache_control: c.cache } : {}) })) })) : [],
    };
    return JSON.stringify({
      version, capture: variantId || "default", sanitized: true,
      request: { method: "POST", host: "api.anthropic.com", path: "/v1/messages?beta=true", headers: det.headers || {}, body },
      response: {
        status: det.http_status,
        body: {
          ...(det.response_model ? { model: det.response_model } : {}),
          ...(det.stop_reason ? { stop_reason: det.stop_reason } : {}),
          ...(det.usage ? { usage: det.usage } : {}),
          ...(det.reply != null ? { reply_text: det.reply } : {}),
        },
      },
      meta: { regime: det.regime, source: "claude-code-api-requests" },
    }, null, 2);
  };
  let emitted = 0;
  for (const v of versions) {
    const rec = parsed[v]; if (!rec) continue;
    fs.writeFileSync(path.join(vDir, `${v}.json`), captureJSON(rec, v, null)); emitted++;
    for (const va of rec.variants || []) {
      fs.writeFileSync(path.join(vDir, `${v}-${va.id}.json`), captureJSON(rec, v, va.id)); emitted++;
    }
  }
  const newestMain = INDEX.find(r => r.result === "ok" && !r.aux);
  fs.writeFileSync(path.join(emitDir, "index.json"), JSON.stringify({
    counts: COUNTS,
    latest: newestMain ? newestMain.version : null,
    versions: INDEX.map(r => ({ version: r.version, result: r.result, ...(r.aux ? { aux: true } : {}), ...(r.variants ? { variants: r.variants } : {}) })),
  }, null, 2));
  if (newestMain) fs.copyFileSync(path.join(vDir, `${newestMain.version}.json`), path.join(emitDir, "latest.json"));
  console.log(`emitted ${emitted} capture files + index.json + latest.json -> ${emitDir}`);
}
