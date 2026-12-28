import React from "react";
import { Badge } from "../core/Badge.jsx";

/**
 * DeltaSummary — renders a structured, locale-agnostic change_delta
 * into a localized "what changed" line, by name: one badge per tool,
 * beta, parameter, prompt section and part of the injected context.
 * The delta is data from the build; all words come from `labels` (the
 * locale file). This is how Lineage adds a language without re-running
 * the data build.
 * Mirrors ../../public/kit-lib.jsx — the runtime source of truth.
 */
export function DeltaSummary({ delta, labels = EN, tone = "inline", muted, style }) {
  const L = { ...EN, ...labels };
  const badges = deltaBadges(delta, labels);
  const off = new Set(muted || []);

  if (badges.length === 0) {
    const editorial = tone === "editorial";
    return (
      <span
        style={{
          color: "var(--text-faint)",
          fontFamily: editorial ? "var(--font-editorial)" : "var(--font-ui)",
          fontSize: editorial ? "var(--t-h3)" : "var(--t-sm)",
          ...style,
        }}
      >
        {delta ? L.noChange : L.first}
      </span>
    );
  }
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "5px", ...style }}>
      {badges.map((b, i) => (
        <Badge
          key={i} tone={b.tone} mono title={b.title}
          style={b.parts.length && b.parts.every((p) => off.has(p)) ? { opacity: 0.45 } : undefined}
        >
          {b.text}
        </Badge>
      ))}
    </span>
  );
}

/**
 * deltaBadges — the badges of a delta: [{ tone, text, parts, title }].
 * Covers every key a delta can have, an unknown one by its own name —
 * a change without a badge would read "no change".
 */
export function deltaBadges(delta, labels = EN) {
  const L = { ...EN, ...labels };
  const d = delta || {};
  const out = [];
  const told = new Set();
  const get = (k) => { told.add(k); return d[k]; };
  const list = (k) => get(k) || [];
  // parts: what the badge is about, in the terms of a row's notes (tool:<name>, fields:<name>, beta:<name>, param:<key>, sys, ctx)
  const put = (tone, text, parts, title) => out.push({ tone, text, parts: [].concat(parts || []), title });
  const short = (m) => String(m || "—").replace(/^claude-/, "").replace(/-\d{8}$/, "");
  const num = (n) => n.toLocaleString("en-US");
  // the first names of a long list, then how many more; one name too many takes no more room than saying so
  const some = (all, max) => (all.length > max + 1 ? [all.slice(0, max), all.slice(max)] : [all, []]);
  const names = (all, tone, text, part) => {
    const [shown, rest] = some(all, 3);
    shown.forEach((n) => put(tone, text(n), part(n)));
    if (rest.length) put(tone, text(L.more(rest.length)), rest.map(part), rest.join(", "));
  };
  const param = (name, c, part) => {
    if (!c) return;
    const plain = (v) => v == null || typeof v !== "object";
    const val = (v) => (plain(v) ? " " + (typeof v === "number" ? num(v) : v) : "");
    const say = [c.from, c.to].map((v) => (v == null ? "—" : JSON.stringify(v))).join(" → ");
    if (c.from == null && c.to != null) put("add", `+${name}${val(c.to)}`, part, say);
    else if (c.to == null && c.from != null) put("del", `−${name}${val(c.from)}`, part, say);
    else if (plain(c.from) && plain(c.to) && c.from !== c.to) put("mod", `${name}${val(c.from)} →${val(c.to)}`, part);
    else put("mod", `~${name}`, part, say);
  };

  const model = get("model_changed");
  if (model) put("accent", `${short(model.from)} → ${short(model.to)}`, "param:model");
  const tool = (n) => "tool:" + n;
  names(list("tools_added"), "add", (n) => "+" + n, tool);
  names(list("tools_removed"), "del", (n) => "−" + n, tool);
  names(list("tools_modified"), "mod", (n) => "~" + n, tool);
  const beta = (b) => b.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  names(list("betas_added"), "brand", (b) => `+beta ${beta(b)}`, (b) => "beta:" + b);
  names(list("betas_removed"), "del", (b) => `−beta ${beta(b)}`, (b) => "beta:" + b);
  param("max_tokens", get("max_tokens_changed"), "param:max_tokens");
  param("effort", get("effort_changed"), "param:output_config");
  for (const p of ["thinking", "temperature", "stream", "fallbacks", "context_management", "diagnostics"]) param(p, get(p + "_changed"), "param:" + p);
  names(list("body_keys_added"), "add", (k) => `+body.${k}`, (k) => "param:" + k);
  names(list("body_keys_removed"), "del", (k) => `−body.${k}`, (k) => "param:" + k);
  list("tool_fields_changed").forEach(({ field, tools }) =>
    put("neutral", "~" + (tools.length === 1 ? `${tools[0]}.${field}` : L.toolField(field, tools.length)), tools.map((n) => "fields:" + n), tools.join(", ")));

  const head = (h) => h || L.preamble;
  const sys = () => "sys";
  const reworded = list("system_sections_changed");
  const chars = get("system_chars_delta");
  names(list("system_sections_added"), "add", (h) => `+${L.prompt} ${h}`, sys);
  names(list("system_sections_removed"), "del", (h) => `−${L.prompt} ${h}`, sys);
  if (reworded.length || chars) {
    const where = reworded.length > 2 ? L.sections(reworded.length) : reworded.map(head).join(", ");
    const size = chars ? `${chars > 0 ? "+" : "−"}${num(Math.abs(chars))} ${L.chars}` : "";
    put("neutral", ["~" + L.prompt, where, size].filter(Boolean).join(" "), "sys", reworded.length > 2 ? reworded.map(head).join(", ") : undefined);
  }
  names(list("billing_fields_added"), "add", (f) => `+${L.billing} ${f}`, () => []);
  names(list("billing_fields_removed"), "del", (f) => `−${L.billing} ${f}`, () => []);

  const rn = (k) => L.reminderNames[k] || k;
  const ctx = () => "ctx";
  const kinds = list("context_changed");
  names(list("reminders_added"), "add", (k) => `+${L.context}: ${rn(k)}`, ctx);
  names(list("reminders_removed"), "del", (k) => `−${L.context}: ${rn(k)}`, ctx);
  // A part that survives but relocates is a change in its own right — never fold it into "unchanged".
  names(list("reminders_moved").map((m) => m.kind), "neutral", (k) => `⇄ ${L.context}: ${rn(k)}`, ctx);
  if (kinds.length) {
    const [shown, rest] = some(kinds, 3);
    put("neutral", `~${L.context}: ${shown.map(rn).join(", ")}${rest.length ? ", " + L.more(rest.length) : ""}`, "ctx", rest.length ? kinds.map(rn).join(", ") : undefined);
  }

  // Structure: said when nothing above names the change that comes with it.
  const layout = get("messages_changed");
  const blocks = get("system_blocks_changed");
  const reminders = get("reminder_blocks_changed");
  if (layout) put("neutral", "~" + L.layout, "param:~shape", `${layout.from} → ${layout.to}`);
  if (blocks && !out.some((b) => b.text.includes(L.prompt) || b.text.includes(L.billing))) put("neutral", `${L.systemBlocks} ${blocks.from} → ${blocks.to}`, "sys");
  if (reminders && !out.some((b) => b.parts.includes("ctx") || b.parts.includes("param:~shape"))) put("neutral", `${L.reminderBlocks} ${reminders.from} → ${reminders.to}`, "ctx");
  for (const p of ["regime", "probe"]) { const c = get(p + "_changed"); if (c) put("neutral", `${p} ${c.from} → ${c.to}`); }
  list("other_changed").forEach((s) => put("neutral", "~" + s));
  Object.keys(d).filter((key) => !told.has(key)).forEach((key) => put("neutral", "~" + key));
  return out;
}

/** Default English label pack. A locale file supplies its own. */
const EN = {
  more: (n) => `${n} more`, sections: (n) => `${n} sections`, toolField: (field, n) => `${field} on ${n} tools`,
  prompt: "prompt", preamble: "preamble", chars: "chars", billing: "billing header", systemBlocks: "system blocks",
  context: "context", reminderBlocks: "context blocks", layout: "message layout", reminderNames: {},
  noChange: "No payload change", first: "First captured version",
};

export const DeltaSummaryLabelsEN = EN;
