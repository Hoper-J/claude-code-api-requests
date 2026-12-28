/* Lineage — the named parts of a request's long texts, so that a change can say where it is.

   contextParts(messages)  Map(kind -> text) of the injected context. A line belongs to the kind
                           whose heading or opening phrase came last in its block; "other" holds
                           the sentences around them. The kinds are those of the message shape
                           (blockKinds in build-data.js), which finds them per block.
   promptParts(texts)      Map(heading -> text) of the system prompt by its level-1 headings
                           ("# …", the grammar of the compare view); "" is what precedes them.
   billingFields(texts)    names of the fields in the billing header, the first system block.
                           Their values belong to the single request (version, nonce, ids), so
                           promptParts leaves the block out. cc_exact_input (from 2.1.352) is not
                           listed: it goes out with some requests of a build and not with others. */
"use strict";

const BILLING = /^x-anthropic-billing-header:\s*/;
const isBilling = (text) => BILLING.test(text);

const OPENINGS = [
  ["claude-md", /^# claudeMd\b|Codebase and user instructions are shown below|^Contents of \S+CLAUDE\.md/],
  ["auto-memory", /^Contents of \S+MEMORY\.md|^Auto-memory is shown below/],
  ["user-email", /^# userEmail/],
  ["current-date", /^# currentDate|^Today's date is/],
  ["git-status", /^# gitStatus|^This is the git status/],
  ["directory-structure", /^# directoryStructure/],
  ["session-start-hook", /<session-start-hook>|SessionStart|^Session note:/],
  ["available-skills", /skills are available|<available-skills>|user-invocable skills/i],
  ["deferred-tools", /<available-deferred-tools>|^The following deferred tools/i],
  ["agent-types", /^Available agent types for the Agent tool/],
  ["instruction-reminders", /important-instruction-reminders/],
  ["attribution", /^Attribution for git commits/],
  ["environment", /^# Environment|invoked in the following environment|^You are powered by the model/],
  ["token-budget", /<total_tokens>/],
];
const CLOSING = /^IMPORTANT: this context may or may not be relevant/;

/* Appends every line to the part it belongs to; partOf(line, part) says which one, given the part of the
   line before. Blank lines go with the line after them: a part keeps its text when the one before it changes. */
function collect(parts, text, part, partOf) {
  let blank = "";
  const put = (s) => parts.set(part, (parts.get(part) || "") + s);
  for (const line of text.split("\n")) {
    if (!line.trim()) { blank += line + "\n"; continue; }
    part = partOf(line, part);
    if (/^\s*<\/?system-reminder>\s*$/.test(line)) continue;   // the wrapper; the message shape counts them
    put(blank + line + "\n"); blank = "";
  }
  if (blank) put(blank);
  return part;
}

function contextParts(messages) {
  const parts = new Map();
  for (const m of messages || []) for (const c of m.content || []) {
    collect(parts, String(c.text || ""), "other", (line, part) => {
      const opening = OPENINGS.find(([, re]) => re.test(line));
      return opening ? opening[0] : /<system-reminder>/.test(line) || CLOSING.test(line) ? "other" : part;
    });
  }
  return parts;
}

function promptParts(texts) {
  const parts = new Map();
  let heading = "";
  for (const text of texts) if (!isBilling(text)) heading = collect(parts, text, heading, (line, part) => (/^# \S/.test(line) ? line.trim() : part));
  return parts;
}

const billingFields = (texts) => texts.filter(isBilling).flatMap((t) => t.replace(BILLING, "").split(";"))
  .map((f) => f.split("=")[0].trim()).filter((f) => f && f !== "cc_exact_input");

module.exports = { contextParts, promptParts, billingFields, isBilling };
