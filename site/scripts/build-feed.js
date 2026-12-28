/* ============================================================
   Lineage — Atom feeds from the built site artifacts
   ------------------------------------------------------------
   Usage:
     node site/scripts/build-feed.js
   Runs LAST in the build chain — consumes the already-built
   site/public/data.js, changelog-data.js and changelog-zh.js
   (never the corpus directly, so delta/changelog logic stays
   single-sourced), plus locales.jsx for the names of the context
   parts, and emits:
     site/public/feed.xml        (English)
     site/public/feed.zh-CN.xml  (Chinese)
   Contract:
   - Entries are post-baseline versions only (> FEED_EPOCH),
     newest CAP at most — the baseline was captured on a single
     day, so feeding it to readers would be a wall of same-date
     entries with zero notification value. The epoch is a VERSION
     boundary, not a date comparison, so re-capturing a baseline
     version can never leak it into the feed.
   - Entry ids are stable, language-scoped tag URIs; a sample
     replacement updates the entry in place (<updated> = new
     captured_at), never adds a new entry.
   - All timestamps are day-precision (sanitize policy).
   - Deterministic: no wall-clock reads; same inputs → same bytes.
   ============================================================ */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const FEED_EPOCH = "2.1.201";   // last baseline version — entries start after it
const CAP = 50;                  // newest entries kept per feed
const SITE = "https://api-requests.cc";
const PUB = path.join(__dirname, "..", "public");

/* ---- load built artifacts ---- */
function loadGlobals(files) {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for (const f of files) {
    const p = path.join(PUB, f);
    if (!fs.existsSync(p)) { console.error(`missing ${p} — run its builder first`); process.exit(1); }
    vm.runInContext(fs.readFileSync(p, "utf8"), sandbox, { filename: f });
  }
  return sandbox.window;
}
const W = loadGlobals(["data.js", "changelog-data.js", "changelog-zh.js"]);
const LOCALES = loadGlobals(["locales.jsx"]).LINEAGE_LOCALES;   // plain JS despite the name
const DATA = W.LINEAGE_DATA, CHANGELOG = W.LINEAGE_CHANGELOG, CHANGELOG_ZH = W.LINEAGE_CHANGELOG_ZH;

/* ---- helpers ---- */
const semver = (v) => v.split(".").map(Number);
const vcmp = (a, b) => { const A = semver(a), B = semver(b); for (let i = 0; i < 3; i++) if (A[i] !== B[i]) return A[i] - B[i]; return 0; };
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const displayModel = (id) => id.replace(/^claude-/, "").replace(/-1m$/, "[1m]");

const STR = {
  en: {
    feedTitle: "Claude Code API Requests",
    subtitle: "New Claude Code CLI versions as they land in the corpus — the request delta plus the official changelog.",
    captured: "captured", tools: "tools", variants: "variants",
    reqChanges: "Request changes", noChanges: "No request changes.",
    notesAll: "None of these are version changes", notesSome: "Not all of these are version changes", notesNote: "Notes", titleNotVersion: " (not version changes)",
    verdict: { server: "server-side", unstable: "varies per capture", account: "account state", capture: "capture artifact", caveat: "caveat", unverified: "unverified" },
    axis: (m) => `${m} axis`, changelog: "Changelog",
    noChangelog: "Changelog: not yet published upstream.",
    viewRequest: "View request", diffVs: (p) => `Diff vs ${p}`, timeline: "Timeline",
    colon: ": ", join: "; ",
    d: {
      toolsAdded: (a) => `new tool${a.length > 1 ? "s" : ""} ${a.join(", ")}`,
      toolsRemoved: (a) => `removed tool${a.length > 1 ? "s" : ""} ${a.join(", ")}`,
      toolsModified: (a) => `${a.join(", ")} description${a.length > 1 ? "s" : ""} updated`,
      betasAdded: (a) => `+beta ${a.join(", ")}`,
      betasRemoved: (a) => `−beta ${a.join(", ")}`,
      model: (c) => `default model ${c.from} → ${c.to}`,
      maxTokens: (c) => `max_tokens ${c.from} → ${c.to}`,
      effort: (c) => `effort ${c.from ?? "unset"} → ${c.to ?? "unset"}`,
      thinking: (c) => `thinking ${c.from} → ${c.to}`,
      systemChars: (n) => `system prompt ${n > 0 ? "+" : ""}${n} chars`,
      systemBlocks: (c) => `system blocks ${c.from} → ${c.to}`,
      sectionsAdded: (a) => `+section${a.length > 1 ? "s" : ""} ${a.join(", ")}`,
      sectionsRemoved: (a) => `−section${a.length > 1 ? "s" : ""} ${a.join(", ")}`,
      remindersAdded: (a) => `+context ${a.join(", ")}`,
      remindersRemoved: (a) => `−context ${a.join(", ")}`,
      remindersMoved: (a) => `context moved ${a.map((m) => `${m.kind} ${m.from} → ${m.to}`).join(", ")}`,
      reminderBlocks: (c) => `context blocks ${c.from} → ${c.to}`,
      contextChanged: (a) => `injected context changed: ${a.join(", ")}`,
      sectionsChanged: (a) => `system prompt reworded in ${a.join(", ")}`,
      toolFields: ({ field, tools }) => `${field} changed on ${tools.length > 3 ? `${tools.length} tools` : tools.join(", ")}`,
      bodyAdded: (a) => `new body field${a.length > 1 ? "s" : ""} ${a.join(", ")}`,
      bodyRemoved: (a) => `body field${a.length > 1 ? "s" : ""} ${a.join(", ")} gone`,
      billingAdded: (a) => `billing header +${a.join(", +")}`,
      billingRemoved: (a) => `billing header −${a.join(", −")}`,
      layout: (c) => `message layout ${c.from} → ${c.to}`,
      other: (k) => k.replace(/_/g, " "),
    },
  },
  zh: {
    feedTitle: "Claude Code API Requests",
    subtitle: "新版本入库即更新——请求变化加官方 changelog。",
    captured: "采集于", tools: "个工具", variants: "变体",
    reqChanges: "请求变化", noChanges: "请求无变化。",
    notesAll: "以上都不是版本变化", notesSome: "以上不全是版本变化", notesNote: "附注", titleNotVersion: "（非版本变化）",
    verdict: { server: "服务端", unstable: "逐次采集不定", account: "账号状态", capture: "采集产物", caveat: "附注", unverified: "未定性" },
    axis: (m) => `${m} 轴`, changelog: "Changelog",
    noChangelog: "Changelog：上游尚未发布。",
    viewRequest: "查看请求", diffVs: (p) => `对比 ${p}`, timeline: "时间线",
    colon: "：", join: "；",
    d: {
      toolsAdded: (a) => `新增工具 ${a.join("、")}`,
      toolsRemoved: (a) => `移除工具 ${a.join("、")}`,
      toolsModified: (a) => `${a.join("、")} 描述更新`,
      betasAdded: (a) => `新增 beta ${a.join("、")}`,
      betasRemoved: (a) => `移除 beta ${a.join("、")}`,
      model: (c) => `默认模型 ${c.from} → ${c.to}`,
      maxTokens: (c) => `max_tokens ${c.from} → ${c.to}`,
      effort: (c) => `effort ${c.from ?? "未设"} → ${c.to ?? "未设"}`,
      thinking: (c) => `thinking ${c.from} → ${c.to}`,
      systemChars: (n) => `系统提示 ${n > 0 ? "+" : ""}${n} 字符`,
      systemBlocks: (c) => `system 块 ${c.from} → ${c.to}`,
      sectionsAdded: (a) => `新增小节 ${a.join("、")}`,
      sectionsRemoved: (a) => `移除小节 ${a.join("、")}`,
      remindersAdded: (a) => `新增上下文 ${a.join("、")}`,
      remindersRemoved: (a) => `移除上下文 ${a.join("、")}`,
      remindersMoved: (a) => `上下文迁移 ${a.map((m) => `${m.kind} ${m.from} → ${m.to}`).join("、")}`,
      reminderBlocks: (c) => `上下文块 ${c.from} → ${c.to}`,
      contextChanged: (a) => `注入上下文变化：${a.join("、")}`,
      sectionsChanged: (a) => `系统提示改写：${a.join("、")}`,
      toolFields: ({ field, tools }) => `${tools.length > 3 ? `${tools.length} 个工具` : `${tools.join("、")} `}的 ${field} 变化`,
      bodyAdded: (a) => `请求体新增字段 ${a.join("、")}`,
      bodyRemoved: (a) => `请求体不再有字段 ${a.join("、")}`,
      billingAdded: (a) => `billing 头新增 ${a.join("、")}`,
      billingRemoved: (a) => `billing 头移除 ${a.join("、")}`,
      layout: (c) => `消息布局 ${c.from} → ${c.to}`,
      other: (k) => k.replace(/_/g, " "),
    },
  },
};

for (const lang of Object.keys(STR)) {
  const words = LOCALES[lang].delta;
  STR[lang].part = (kind) => words.reminderNames[kind] || kind;
  STR[lang].heading = (h) => h || words.preamble;
}

/* Turn a computeDelta() object into human phrases, details of structure last. Unknown
   keys fall through verbatim so future delta axes never vanish silently. */
function deltaPhrases(delta, S) {
  if (!delta) return [];
  const out = [], last = [];
  const d = S.d;
  for (const [k, v] of Object.entries(delta)) {
    if (k === "tools_added" && v.length) out.push(d.toolsAdded(v));
    else if (k === "tools_removed" && v.length) out.push(d.toolsRemoved(v));
    else if (k === "tools_modified" && v.length) out.push(d.toolsModified(v));
    else if (k === "betas_added" && v.length) out.push(d.betasAdded(v));
    else if (k === "betas_removed" && v.length) out.push(d.betasRemoved(v));
    /* from/to pairs are guarded inside the branch: computeDelta can emit
       equal-value pairs (seen live: thinking adaptive→adaptive at 2.1.198),
       and an unguarded predicate would fall through to the raw-key branch. */
    else if (k === "model_changed") { if (v.from !== v.to) out.push(d.model(v)); }
    else if (k === "max_tokens_changed") { if (v.from !== v.to) out.push(d.maxTokens(v)); }
    else if (k === "effort_changed") { if (v.from !== v.to) out.push(d.effort(v)); }
    else if (k === "thinking_changed") { if (v.from !== v.to) out.push(d.thinking(v)); }
    else if (k === "system_chars_delta" && v) out.push(d.systemChars(v));
    else if (k === "system_sections_changed" && v.length) out.push(d.sectionsChanged(v.map(S.heading)));
    else if (k === "system_blocks_changed") { if (v && v.from !== v.to) last.push(d.systemBlocks(v)); }
    else if (k === "system_sections_added" && v.length) out.push(d.sectionsAdded(v));
    else if (k === "system_sections_removed" && v.length) out.push(d.sectionsRemoved(v));
    else if (k === "reminders_added" && v.length) out.push(d.remindersAdded(v.map(S.part)));
    else if (k === "reminders_removed" && v.length) out.push(d.remindersRemoved(v.map(S.part)));
    else if (k === "reminders_moved" && v.length) out.push(d.remindersMoved(v.map((m) => ({ ...m, kind: S.part(m.kind) }))));
    else if (k === "reminder_blocks_changed") { if (v && v.from !== v.to) last.push(d.reminderBlocks(v)); }
    else if (k === "context_changed" && v.length) out.push(d.contextChanged(v.map(S.part)));
    else if (k === "tool_fields_changed") v.forEach((f) => last.push(d.toolFields(f)));
    else if (k === "body_keys_added" && v.length) out.push(d.bodyAdded(v));
    else if (k === "body_keys_removed" && v.length) out.push(d.bodyRemoved(v));
    else if (k === "billing_fields_added" && v.length) last.push(d.billingAdded(v));
    else if (k === "billing_fields_removed" && v.length) last.push(d.billingRemoved(v));
    else if (k === "messages_changed") last.push(d.layout(v));
    else if (k === "other_changed") last.push(...v);
    else if (!(Array.isArray(v) && !v.length) && v !== 0) out.push(d.other(k));
  }
  return [...out, ...last];
}

/* What the default axis changed after one version up to another. A family axis steps over the
   versions it has no sample of; its step has to be held against all the default ones in it. */
function defaultDelta(after, upTo) {
  const sum = {};
  for (const r of DATA.INDEX) {   // newest first
    if (vcmp(r.version, upTo) > 0 || vcmp(r.version, after) <= 0) continue;
    for (const [k, x] of Object.entries(r.delta || {})) {
      if (Array.isArray(x)) sum[k] = [...(sum[k] || []), ...x];
      else if (typeof x === "number") sum[k] = (sum[k] || 0) + x;
      else if (x && typeof x === "object") sum[k] = { from: x.from, to: sum[k] ? sum[k].to : x.to };
      else sum[k] = x;
    }
  }
  return sum;
}

/* Axis-unique delta: what a variant axis changed that the canonical didn't.
   Array keys are set-diffed; scalar/object keys count when values differ. */
function axisExtras(axisDelta, canonDelta) {
  const extra = {};
  const canon = canonDelta || {};
  for (const [k, v] of Object.entries(axisDelta || {})) {
    if (Array.isArray(v)) {
      /* reminders_moved carries objects — compare entries by value, not by reference. */
      const key = (x) => (typeof x === "string" ? x : JSON.stringify(x));
      const base = new Set((canon[k] || []).map(key));
      const diff = v.filter((x) => !base.has(key(x)));
      if (diff.length) extra[k] = diff;
    } else if (JSON.stringify(v) !== JSON.stringify(canon[k])) {
      extra[k] = v;
    }
  }
  return extra;
}

/* The parts of the request a delta talks about, named as build-data names them in a row's
   notes_on / notes_whole: sys, ctx, tool:<name>, fields:<name>, beta:<name>, param:<key>. */
const FIELD_PART = {
  model_changed: "param:model", max_tokens_changed: "param:max_tokens", effort_changed: "param:output_config",
  thinking_changed: "param:thinking", fallbacks_changed: "param:fallbacks", temperature_changed: "param:temperature",
  stream_changed: "param:stream", context_management_changed: "param:context_management", diagnostics_changed: "param:diagnostics",
};
function partsOf(delta) {
  const out = new Set();
  for (const [k, v] of Object.entries(delta || {})) {
    if (k.startsWith("tools_")) v.forEach((x) => out.add("tool:" + x));
    else if (k === "tool_fields_changed") v.forEach((x) => x.tools.forEach((n) => out.add("fields:" + n)));
    else if (k.startsWith("betas_")) v.forEach((x) => out.add("beta:" + x));
    else if (k.startsWith("body_keys_")) v.forEach((x) => out.add("param:" + x));
    else if (k.startsWith("system_")) out.add("sys");
    else if (k.startsWith("reminder") || k === "context_changed") out.add("ctx");
    else if (k === "messages_changed") out.add("param:~shape");
    else out.add(FIELD_PART[k] || k);
  }
  return out;
}

/* ---- collect entries (INDEX is newest-first) ---- */
const rows = DATA.INDEX.filter((r) => r.result === "ok" && vcmp(r.version, FEED_EPOCH) > 0).slice(0, CAP);

/* Annotations (DATA.NOTES, see corpus/annotations.json): the changes on a row that are not
   version changes. `printed` narrows them to the parts of the delta that are actually printed —
   an axis line shows only what the default request did not change too.
   -> { head, items: ["verdict — title", …] } or null. */
const NON_VERSION = { server: 1, unstable: 1, account: 1, capture: 1 };
function rowNotes(row, lang, printed) {
  const S = STR[lang], N = DATA.NOTES || {};
  const ids = (row.notes || []).filter((id) => N[id] && (!printed || row.notes_on[id].some((p) => printed.has(p))));
  if (!ids.length) return null;
  const all = printed ? [...printed].every((p) => (row.notes_whole || []).includes(p)) : row.notes_all;
  const head = all ? S.notesAll : ids.some((id) => NON_VERSION[N[id].verdict]) ? S.notesSome : S.notesNote;
  return { head, items: ids.map((id) => `${S.verdict[N[id].verdict] || N[id].verdict} — ${N[id].title[lang] || N[id].title.en}`) };
}

function buildEntry(row, lang) {
  const S = STR[lang];
  const v = row.version;
  const ver = DATA.VERSIONS[v];
  const day = String(ver.captured_at).slice(0, 10);   // corpus dates are day-precision; slice defends unsanitized local runs
  const idx = DATA.INDEX.findIndex((r) => r.version === v);
  const prev = DATA.INDEX[idx + 1] ? DATA.INDEX[idx + 1].version : null;
  const url = `${SITE}/#/${lang}/v/${v}`;
  const phrases = deltaPhrases(row.delta, S);
  const notes = rowNotes(row, lang);
  const title = `${v} — ${phrases.length ? (phrases.length > 2 ? phrases.slice(0, 2).join(S.join) + " …" : phrases.join(S.join)) : S.noChanges.replace(/[.。]$/, "")}${row.notes_all ? S.titleNotVersion : ""}`;

  /* axis-unique deltas */
  const axisLines = [];
  for (const fam of Object.keys(DATA.LENSES || {})) {
    const chain = DATA.LENSES[fam] || [], i = chain.findIndex((r) => r.version === v && r.sample && r.sample !== "canonical");
    const ax = chain[i], prev = chain[i + 1];
    if (!ax || ax.handover) continue;
    const extra = axisExtras(ax.delta, prev ? defaultDelta(prev.version, v) : row.delta), extras = deltaPhrases(extra, S);
    const axNotes = rowNotes(ax, lang, partsOf(extra));
    if (extras.length) axisLines.push(`${S.axis(displayModel(ax.sample))}${S.colon}${extras.join(S.join)}${axNotes ? ` [${axNotes.head}${S.colon}${axNotes.items.join(S.join)}]` : ""}`);
  }

  /* changelog bullets (zh falls back to the English original per bullet) */
  const cl = CHANGELOG.entries && CHANGELOG.entries[v];
  const clZh = CHANGELOG_ZH.entries && CHANGELOG_ZH.entries[v];
  let bullets = null;
  if (cl && cl.b && cl.b.length) bullets = lang === "zh" && clZh ? cl.b.map((b, i) => clZh[i] || b) : cl.b;

  const html = [];
  const metaBits = [`${S.captured} ${day}`, row.model, `${row.tools_count} ${S.tools}`];
  if (row.variants && row.variants.length) metaBits.push(`${S.variants}: ${row.variants.map(displayModel).join(" · ")}`);
  html.push(`<p>${esc(metaBits.join(" · "))}</p>`);
  if (phrases.length) html.push(`<p><strong>${esc(S.reqChanges)}${esc(S.colon.trim())}</strong></p><ul>${phrases.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>`);
  else html.push(`<p>${esc(S.noChanges)}</p>`);
  if (notes) html.push(`<p><strong>${esc(notes.head)}${esc(S.colon.trim())}</strong></p><ul>${notes.items.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>`);
  for (const line of axisLines) html.push(`<p>${esc(line)}</p>`);
  if (bullets) html.push(`<p><strong>${esc(S.changelog)}${esc(S.colon.trim())}</strong></p><ul>${bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>`);
  else html.push(`<p>${esc(S.noChangelog)}</p>`);
  const links = [`<a href="${esc(url)}">${esc(S.viewRequest)}</a>`];
  if (prev) links.push(`<a href="${esc(`${SITE}/#/${lang}/diff/${prev}/${v}`)}">${esc(S.diffVs(prev))}</a>`);
  links.push(`<a href="${esc(`${SITE}/#/${lang}`)}">${esc(S.timeline)}</a>`);
  html.push(`<p>${links.join(" · ")}</p>`);

  return [
    `  <entry>`,
    /* lang-scoped id: the en and zh feeds carry different renditions of the
       same event — a shared id would let global-dedup readers drop one. */
    `    <id>tag:api-requests.cc,2026:${lang}/version/${esc(v)}</id>`,
    `    <title>${esc(title)}</title>`,
    `    <updated>${esc(day)}T00:00:00Z</updated>`,
    `    <link rel="alternate" type="text/html" href="${esc(url)}"/>`,
    `    <content type="html">${esc(html.join("\n"))}</content>`,
    `  </entry>`,
  ].join("\n");
}

function buildFeed(lang, selfFile) {
  const S = STR[lang];
  const entries = rows.map((r) => buildEntry(r, lang));
  /* feed-level <updated> = the latest change across entries, not the newest
     version: a replacement bumps an OLDER entry's captured_at past the tip. */
  const newest = rows.length
    ? rows.map((r) => String(DATA.VERSIONS[r.version].captured_at).slice(0, 10)).sort().at(-1)
    : "2026-07-06";
  return [
    `<?xml version="1.0" encoding="utf-8"?>`,
    `<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${lang === "zh" ? "zh-CN" : "en"}">`,
    `  <id>tag:api-requests.cc,2026:feed/${lang}</id>`,
    `  <title>${esc(S.feedTitle)}</title>`,
    `  <subtitle>${esc(S.subtitle)}</subtitle>`,
    `  <updated>${esc(newest)}T00:00:00Z</updated>`,
    `  <link rel="self" type="application/atom+xml" href="${SITE}/${selfFile}"/>`,
    `  <link rel="alternate" type="text/html" href="${SITE}/#/${lang}"/>`,
    `  <icon>${SITE}/assets/lineage-mark.svg</icon>`,
    `  <author><name>api-requests.cc</name></author>`,
    entries.join("\n"),
    `</feed>`,
    ``,
  ].join("\n");
}

for (const [lang, file] of [["en", "feed.xml"], ["zh", "feed.zh-CN.xml"]]) {
  const xml = buildFeed(lang, file);
  const out = path.join(PUB, file);
  fs.writeFileSync(out, xml);
  console.log(`wrote ${path.relative(process.cwd(), out)} — ${rows.length} entries, ${(xml.length / 1024).toFixed(1)}KB`);
}
