#!/usr/bin/env node
/* Fixtures for run.sh: a corpus of three made-up versions, and the samples that stub-capture.sh
   hands out instead of capturing.

     node fixture.js corpus <repo> <stub>    fill <repo>/corpus and <stub>/samples
     node fixture.js manifest <corpus>       list the versions and the failed ones from the status
                                             files again, as the engine does after every capture

   2.1.329, 2.1.331 and 2.1.332 are in the corpus, complete and equal to each other. The stand-in
   also knows 2.1.333 to 2.1.339, each with one more line in the system prompt than the one before:
   every step between two versions is exactly one change of the build. */
"use strict";
const fs = require("fs");
const path = require("path");

const DEFAULT = "claude-opus-5-5";
const CAPTURED = ["2.1.329", "2.1.331", "2.1.332"];
const NEW = [333, 334, 335, 336, 337, 338, 339].map((n) => "2.1." + n);

const write = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data, null, 1) + "\n");
};

function sample(version, model) {
  const added = NEW.slice(0, NEW.indexOf(version) + 1).map((v) => `A line new in ${v}.`);
  return {
    meta: { schema_version: 1, claude_bin: "~/claude", unmasked: false, notes: [] },
    tls: { ja3: "<ja3#1>", ja4: "<ja4#1>", peetprint: "<peetprint#1>" },
    request: {
      method: "POST", host: "api.anthropic.com", path: "/v1/messages?beta=true",
      headers: { "Anthropic-Beta": ["oauth-2025-04-20"], "Content-Type": ["application/json"] },
      body: {
        model, max_tokens: 32000, stream: true,
        system: [
          { type: "text", text: `x-anthropic-billing-header: cc_version=${version}.000;` },
          { type: "text", text: ["You are a made-up client.", "# Rules", "Answer briefly.", ...added].join("\n") },
        ],
        tools: [{ name: "Read", description: "Reads a file.", input_schema: { type: "object", properties: { file_path: { type: "string", description: "The file" } } } }],
        messages: [{ role: "user", content: [{ type: "text", text: "Reply with the single word: ping" }] }],
      },
    },
    response: { status: 200, body_encoding: "sse", body: "" },
  };
}
const status = (version, model) => ({
  version, result: "ok", regime: "native", http_status: 200, is_main_inference: true,
  captured_at: "2026-01-01", model_in_request: model, pinned_model: model,
});

function corpus(repo, stub) {
  const { pinnedModels } = require(path.join(repo, "site", "scripts", "lib", "corpus.js"));
  for (const v of CAPTURED) {
    const dir = path.join(repo, "corpus", "versions", v);
    write(path.join(dir, "full.json"), sample(v, DEFAULT));
    write(path.join(dir, "status.json"), status(v, DEFAULT));
    for (const m of pinnedModels(v)) {
      write(path.join(dir, "variants", m + ".json"), sample(v, m));
      write(path.join(dir, "variants", m + ".status.json"), status(v, m));
    }
    write(path.join(repo, "corpus", "_cache", "cycle-done", v), "");
  }
  write(path.join(repo, "corpus", "annotations.json"), { schema_version: 1, annotations: [] });
  write(path.join(repo, "corpus", "manifest.json"), { schema_version: 1, versions: CAPTURED, failed: [], auxiliary_captures: [] });
  for (const v of [...CAPTURED, ...NEW]) {
    write(path.join(stub, "samples", v + ".json"), sample(v, DEFAULT));
    for (const m of pinnedModels(v)) write(path.join(stub, "samples", `${v}-${m}.json`), sample(v, m));
  }
}

function manifest(dir) {
  const file = path.join(dir, "manifest.json"), m = JSON.parse(fs.readFileSync(file, "utf8"));
  const all = fs.readdirSync(path.join(dir, "versions")).flatMap((v) => {
    try { return [JSON.parse(fs.readFileSync(path.join(dir, "versions", v, "status.json"), "utf8"))]; } catch (e) { return []; }
  });
  m.versions = all.map((s) => s.version);
  m.failed = all.filter((s) => s.result === "fail").map((s) => ({ version: s.version }));
  write(file, m);
}

const [what, a, b] = process.argv.slice(2);
if (what === "corpus" && b) corpus(path.resolve(a), path.resolve(b));
else if (what === "manifest" && a) manifest(a);
else { console.error("usage: fixture.js corpus <repo> <stub> | manifest <corpus>"); process.exit(2); }
