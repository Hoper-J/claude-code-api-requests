# 语料数据结构

[English](SCHEMA.md) | **中文**

每个版本一个目录 `versions/<v>/`，含 `full.json`（抓取产物）+ `status.json`（派生索引）；顶层 `manifest.json` 汇总。

## `full.json` — 单次请求/响应/TLS

```jsonc
{
  "tls": {                      // TLS 栈指纹 —— 已假名化为组标签(见 ../sanitize/)
    "ja3": "<ja3#1>", "ja4": "<ja4#1>", "peetprint": "<peetprint#1>",
    "clienthello_hex": "<clienthello_hex>(1034 chars)"   // 原始字节含每连接唯一值,只留长度
  },
  "request": {
    "method": "POST",
    "host": "api.anthropic.com",
    "path": "/v1/messages?beta=true",
    "headers": { … },           // 凭据已脱敏(Authorization → Bearer sk-ant-‹redacted›)
    "body": { … },              // ★ 真正的 API 请求体,见下
    "body_encoding": "json"
  },
  "response": {
    "status": 200,
    "headers": { … },
    "body": "event: message_start…",   // SSE 字符串 / JSON / raw
    "body_encoding": "sse" | "json" | "raw" | "absent"
  },
  "meta": { "schema_version": 1, "claude_bin": "…", "unmasked": false, "notes": [] }   // captured_at 在 status.json,不在 meta
}
```

### `request.body`（展示的核心对比对象）
Claude Code 发给 `/v1/messages` 的真实 payload:
- `model` — 该版本默认模型（`claude-sonnet-4-5` → … → `claude-opus-4-8`）。
- `system` — system prompt（string 或 block 数组；Anthropic 的 agent 指令，**不含** CLAUDE.md/skill 等自定义文件——那些在 `messages[]`/`tools[]`）。
- `tools[]` — 工具定义。**2.1.x 把 MCP 工具延迟**：`tools[]` 只有内置 + `ToolSearch`，真正的 MCP 名在 system/messages 的 "deferred tools" 提示里（早期版本则把完整 schema 内联进 `tools[]`）——这是个关键的跨版本演进维度。
- `messages[]` — 对话；**hook 注入、CLAUDE.md 内容**常出现在这里。
- `max_tokens` — `1` = quota 探针（辅助调用），大值 = 主推理。

## `status.json` — 每版索引

```jsonc
{
  "version": "2.1.100", "result": "ok",
  "regime": "js" | "native",
  "model_in_request": "claude-opus-4-6",
  "http_status": 200,
  "ja3": "<ja3#1>", "ja4": "<ja4#1>",      // 假名化组标签(与 full.json / manifest 同映射)
  "system_blocks": 4, "tools_count": 10,
  "is_quota_probe": false,        // ★ true = 这版只抓到 quota 探针(主推理被 abort)
  "is_main_inference": true,      // ★ = (not is_quota_probe);true = 真主推理
  "captured_at": "…", "duration_seconds": 50, "error": ""
}
```

筛选要点：`is_main_inference==true` 是真请求；`is_quota_probe==true` 是辅助配额探针（主推理未成功落地时的占位：单条 content 为 `"quota"`、`max_tokens==1`）。计数随抓取而变，以 `manifest.json` 的 `.counts` 为准（当前语料**全部为主推理、0 探针**）。

## `manifest.json` — 汇总

```jsonc
{
  "counts": { "total":N, "ok":N, "fail":0, "main_inference":N, "auxiliary":0 },   // 形状示意,实数以文件为准
  "auxiliary_captures": [ {version, model, http} ],   // 当前为空;有探针时才有条目
  "tls_groups": { "<ja3#1>": ["2.0.0","2.0.1",…] },   // ★ 哪些版本共享同一 TLS 栈(key 为假名化组标签)
  "versions": ["2.0.0", "2.0.1", … ]   // 按 semver 升序,末项即最新捕获版
}
```

## `releases.json` —— 发布日期
语料中每个版本在 npm 上的发布时间（UTC）。它说明版本何时发布；何时采集见该版本 `status.json` 的 `captured_at`。站点的时间线按它分组。

```jsonc
{ "schema_version": 1, "package": "@anthropic-ai/claude-code",
  "released": { "2.0.0": "2025-09-29T14:41:14.895Z", … } }
```
`capture/watch-versions.sh` 会自动更新它。手动采集版本之后：`npm view @anthropic-ai/claude-code time --json > /tmp/npm-time.json && node site/scripts/merge-releases.js /tmp/npm-time.json`。

## 模型变体（overlay，非新版本）

某个版本可以有非默认模型的"变体"样本，挂在该版本下、**不进版本轴**:

```
versions/2.1.170/
├── full.json / status.json                    # canonical:默认 opus-4-8[1m]
└── variants/
    ├── claude-fable-5-1m.json                  # 变体 full.json(pin claude-fable-5[1m])
    └── claude-fable-5-1m.status.json           # 变体元数据 + model_axis_diff
```
- canonical 的 `status.json` 有 `"variants": ["claude-fable-5-1m"]` 索引；
- 变体 status 有 `base_version` / `pinned_model` / `is_default:false` / **`model_axis_diff`**（预先算好的"换模型只动这几处"清单——UI 据此**高亮模型差异、灰掉时序噪声**，别用原始 diff）；
- 用途：在版本页做"模型 toggle"（默认 ⇄ 变体），展示**模型轴 diff**，和 timeline 的**版本轴 diff** 正交。

## `annotations.json` —— 不属于版本变化的 delta
版本时间线会把相邻两份样本之间的任何差异都显示为该版本的变化。其中一部分并不是：服务端按 flag 灰度功能，有几个请求字段在同一构建的相邻两次采集之间不一致，采集账号自身的状态也会进入注入上下文。`annotations.json` 是这些情况的机器可读清单——站点读取它来标注受影响的行，`findings.md` 非版本差异表的最后一列写明每一行对应的条目。

```jsonc
{ "schema_version": 1, "annotations": [ {
  "id": "tool-provenance-beta",             // 稳定的编号，findings.md 中引用
  "verdict": "unstable",                    // server | unstable | account | capture | caveat | unverified | version
  "title": { "en": "…", "zh": "…" },        // 一句话，显示在站点上
  "scope": [ { "axes": ["canonical"], "versions": ["2.1.318", "2.1.319"] },   // 列出的每一行都必须有匹配的变化
             { "axes": ["sonnet"], "from": "2.1.21", "to": "2.1.78" } ],      // 范围内至少一行要有
  "match": [ { "beta": "tool-provenance-2026-10-26" } ],                      // 任一匹配即可；见 site/scripts/lib/items.js
  "claims": ["sys"]                         // 可选：在命中的行上，该条目同时解释这些类别的全部变化
} ] }
```
- **axes** 即时间线的各条轴：`canonical`（默认请求）与模型家族镜头 `sonnet` / `haiku` / `fable`。
- **verdict**：`server`——服务端灰度或 flag（同一构建在另一天会发送或不再发送）；`unstable`——同一构建相隔很近的两次采集之间不一致；`account`——采集账号的状态；`capture`——那一次采集的属性，不是版本的属性；`caveat`——真实的边界，但需要附注；`unverified`——形态符合以上某一类，尚未重采验证；`version`——确认某处其实是客户端变更、只是形似以上情况（站点不显示）；它在一行上匹配到的条目不再归入其他条目。
- **match** 作用在行级的条目上——一个 beta、一个请求体参数、系统提示（`sys`）或注入上下文（`ctx`）的一行、一个工具或其文本的一行——因此同一行的 delta 可以拆给不同的原因。
- `node site/scripts/audit-corpus.js` 在语料中寻找典型形态（只在一条轴上、三个版本内又恢复原状的变化；同一变化在两条轴上相差一个版本到达），报告既没有条目、也没有该版本自身归因能解释的那些；它还会用样本核对每个条目的范围，并核对编号与 `findings.md` 是否对应。`--strict` 把结果作为退出码（CI 门禁）。

## `attribution.json` —— 某个版本的 delta 由什么构成，采集时即判定
由 `capture/cycle.sh`（自 2.1.322 起）写在该版本的样本旁。在与上一版相比有变化的每条轴上，同一时段再采两份——**对照**（上一个构建）与**重采**（这个构建再采一次）——并对每个行级的变更项分类。

```jsonc
{ "schema_version": 1, "version": "2.1.322", "axes": { "canonical": {
  "sample": "canonical", "prev": "2.1.321", "prev_sample": "canonical",
  "control": true, "repeat": true,
  "offset_s": { "control": 412, "repeat": 455 },   // 距周期开始的秒数——表达"同一时段"，不含时钟时间
  "control_drift": 3, "repeat_drift": 0,           // 对照 / 重采与库中样本相差的条目数
  "counts": { "version": 15, "server": 3, "unstable": 0, "unverified": 0 },
  "items": [ { "h": "…", "k": "sys", "c": "added", "v": "server", "t": "system: …" } ]   // 只列非版本变化的条目
} } }
```
- *version*——对照仍是旧状态；*server*——对照已经是新状态，变化来自日期而非构建；*unstable*——重采与新样本不一致；*unverified*——两份采集缺了一份，或对照处于第三种状态。
- 这些结论只对以 `prev` 为起点的那一步成立。中间补采进一个版本之后，读取方会忽略该轴，直到周期重做归因。
- `controls/<axis>.json` / `repeats/<axis>.json` 在对照或重采能说明问题时保存该样本（已脱敏），否则不保留。
- 站点把 server / unstable 的条目变成该行上的自动标注；`annotations.json` 用于需要命名并写进 findings 的情况。

## PII 字段
语料里的 PII（`metadata.user_id`、`# userEmail` 块、本机路径、会话头、实验分组标识、捕获日期、TLS 指纹）已由 `../sanitize/sanitize.js` 占位脱敏处理：`<user_id>(159 chars)`、`<email>`、`<ja3#N>`、`<atis#…>`（请求头 `X-Cc-Atis`，标签相同即同一实验组）。具体规则见 [../sanitize/README.zh-CN.md](../sanitize/README.zh-CN.md)。

**新抓的版本会重新带入原始值，所以提交前必须重跑 sanitize 清洗。**
