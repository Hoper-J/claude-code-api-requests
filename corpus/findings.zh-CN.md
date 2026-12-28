# findings.md — Claude Code 各版本如何加载自定义文件

[English](findings.md) | **中文**

**当前语料**：计数与切分以 `manifest.json` 的 `.counts` 为准。基线部分——2.0.0 至 2.1.201 的每个版本及其钉定模型变体——于 2026-07-06 在同一环境一次性捕获，基线内的跨版本差异不含采集日期带来的漂移。但这不等于每一处差异都是版本变化：有几个请求字段在同一构建的相邻两次采集之间时开时关，以 sonnet-4-5 轴最为明显（见与版本无关的差异表）。有两份样本是之后采的——2.1.175 的 `claude-fable-5[1m]` 变体采于 2026-07-14，与前后版本一致；2.1.105 的 `claude-haiku-4-5` 变体于 2026-09-25 重采，因 07-06 那次采集的响应是 529 overloaded；该请求反映的是后来的服务端状态——全部 26 个工具定义多了 `eager_input_streaming`、WebSearch 描述更新——因此 haiku 视角在进入 2.1.105 与出到 2.1.107 处的 delta 是采集日期造成的。此后的新版本随发布逐个抓取（各样本自带 `captured_at`）；例外是 2.1.328–2.1.357：停采五周后，于 2026-12-23 在 Linux 上、用另一个账号一次性采集。这一段内部的 delta 不含采集日期带来的漂移，这五周里服务端的变化则集中体现在 2.1.328 处（见非版本差异表）。2.1.323–2.1.327 只有默认请求：那几天没有采集钉定模型，事后补采只会反映更晚的服务端状态。因此各模型轴从 2.1.322 直接跨到 2.1.328，这一步包含六个版本的全部变化。变体按各版本当时的模型抓取，且只在该模型不是当时默认时才单独存在：sonnet 轴在 2.0.50 及之前就是 canonical 本身（sonnet-4-5 即默认），2.0.51 起为 `claude-sonnet-4-5` 变体，2.1.197 起换用 `claude-sonnet-5`、2.1.284 起换用 `claude-sonnet-5-5`、2.1.354 起换用 `claude-sonnet-5-6`（每个交接版两代皆有；Sonnet 5.5 默认即 1M，且在同一构建下拿到与 opus-5-5 相同的提示词类别、默认 `medium` effort 与 128,000 上限；Sonnet 5.6 三者不变；与 Opus 5.6 一样（见下文），其提示词去掉了先行确认那一句，增加了视觉内容一段与关于其训练的说明，另有两段是它独有的：做原创游戏而不是仿制现有游戏，以及不要拒绝正当的工作）；`claude-haiku-4-5` 覆盖到 2.1.293，2.1.293 起交接给 `claude-haiku-5-5`（交接版两代皆有；Haiku 5.5 默认即 1M，且在同一构建下拿到 opus 系提示词、`advisor` 工具与 haiku-4-5 从未有过的中途 system 消息）；`claude-fable-5[1m]` 自 2.1.170 起，2.1.257 起交接给 `claude-fable-5-1`（交接版两者皆有；Fable 5.1 默认即 1M，故无 `[1m]` 后缀），2.1.321 起交接给 `claude-fable-5-2`（交接版两者皆有；同一构建下 Fable 5.2 的默认 effort 为 `medium`、上限 128,000，而 Fable 5.1 仍是 `high` 与 64,000；其提示词是 opus 系提示词加上 Fable 身份段、一段关于其训练的说明以及 `# Finishing work` / `# Memory, notes and feedback` 两个小节，约 12.7K 字符，Fable 5.1 则约 14.0K、带 `# Delivering work` / `# Writing for the user`）。默认模型链 sonnet-4-5 → opus-4-5（2.0.51）→ opus-4-6（2.1.32）→ opus-4-7（2.1.111）→ opus-4-8（2.1.154）→ opus-5（2.1.219，该版保留一份 `claude-opus-4-8` 变体作交接标记）→ opus-5-5（2.1.280，该版保留一份 `claude-opus-5` 变体作交接标记；同一构建下钉定的 opus-5 仍带 `# Delivering work`、`# Corrections` 与 effort `high`，故 opus-5-5 更短的提示词与默认 `medium` effort 是模型决定的，不是客户端变化）→ opus-5-6（2.1.354，该版保留一份 `claude-opus-5-5` 变体作交接标记；同一构建下两者的参数、工具与 beta 相同，提示词只有几处不同：Opus 5.6 多了一段关于视觉内容的说明（不做色情内容、不对真人影像做逼真改动）和一段关于其训练的说明，少了 "For actions that are hard to reverse or outward-facing, confirm first…" 一句与原创游戏那一句。默认模型由服务端按客户端版本下发的模型列表指定：2026-12-23 它给 2.1.353 的是 opus-5-5，给 2.1.354 的是 opus-5-6），`max_tokens` 在 2.1.76(32000) → 2.1.77(64000) 抬升，其后仅 opus-5 经服务端灰度升到 128,000，语料中首见于 2.1.278（见非版本差异表）。内置工具集在 2.1.196 新增 `ReportFindings`（版本门控：相同条件下对 2.1.195/2.1.196 背靠背重抓可复现该边界），2.1.207 新增 `DeferredToolPlaceholder`（观察到的边界：四条采集轴在同一版本一齐出现）。`# userEmail` 上下文块自 2.1.108 起出现，其后连续存在。 每条结论都是某次采集在其 `captured_at` 看到的状态：Anthropic 的一部分变更通过服务端 flag 下发，同一构建在另一天可能发出不同的请求。某个 delta 属于构建还是日期，靠在隔离目录中重采老构建、至少交叉两次来判定，并记入下文的"与版本无关的差异"——那里的结论可能被之后的重采推翻，修正也写在那张表里。表里每一行都标出它在 [`annotations.json`](annotations.json) 中对应的条目，站点读取这份机器可读的数据在时间线上标注这些 delta；`node site/scripts/audit-corpus.js` 会把每个条目与样本逐一核对，并列出形似此类情况却还没有条目的差异。日常维护（采集、changelog、本文）由 Claude 完成，见 README。

---

## 示例文件（被捕获的对象）

捕获时的工作目录是 `/tmp/example/`（快照见 `example-artifacts/`、memory 见 `example-artifacts/memory-snapshot/`）：

| 类型 | 示例 | 来源文件 | 在请求里怎么出现 |
|---|---|---|---|
| **CLAUDE.md** | 项目说明（Vite/TypeScript,"answer concisely"） | `CLAUDE.md` | 注入上下文：messages 里 `# claudeMd` system-reminder 块，逐字（不在顶层 `system[]` 块，2.1.154 起 messages 里新增的 `role:"system"` 消息也算在 messages 内） |
| **hook** | SessionStart 注入 `Session note: example project loaded…` | `.claude/settings.json` | 会话开始时 Claude Code 跑这个命令，把它打印出来的内容（stdout）放进 messages（即注入上下文）。SessionStart 只是 hook 的多种触发时机之一（还有 UserPromptSubmit / PreToolUse / PostToolUse / Stop 等），本仓库示例用的是它 |
| **skill** | `greeter`(Greet the user by name) | `.claude/skills/greeter/SKILL.md` | 呈现分两代，**按位置判、非字面**：2.0.9–2.1.22 在**工具描述**里（承载工具 SlashCommand→Skill，字面随版本变：`/greeter` 斜杠行 → `<skill>` 块 → `- greeter:` 列表行）；2.1.23 起改在**注入上下文**(messages) 的列表行 `- greeter:`（[2.1.22→2.1.23](https://api-requests.cc/#/zh/diff/2.1.22/2.1.23?focus=context) 干净切换，没有两处兼有的版本） |
| **tool (MCP)** | server `example` → 工具 `mcp__example__echo` | `.mcp.json` + `example-mcp.py` | 见下方"MCP 承载方式" |
| **memory** | `reply-style` / `project-stack` / `naming`(3 type) | `~/.claude/projects/-private-tmp-example/memory/` | **内容注入**（`MEMORY.md` 索引行/"user's auto-memory" 段）在 messages 的 claudeMd 块内，2.1.59 起。注意区分：memory **功能说明**（"`MEMORY.md` is always loaded…"）从 2.1.59 起在 system prompt 里——是工具说明，非示例文件内容 |

捕获命令（具体见 [../capture/README.zh-CN.md](../capture/README.zh-CN.md)）：
```bash
../capture/capture.sh --force --skip-preflight                       # 全量重抓
../capture/capture.sh --only "2.1.170" --refresh-versions --force    # 加单版本
```
为避免混入环境中真实安装的 skills/plugins/MCP，抓取在独立的 config 目录 `~/.claude-demo-capture`（`CLAUDE_CONFIG_DIR`）下进行。

---

## 版本追踪

| 自定义文件 | 2.* 最早出现版本 | 校对结论 |
|---|---|---|
| **CLAUDE.md** | [**2.0.0**](https://api-requests.cc/#/zh/v/2.0.0) | 全程支持 |
| **hook**（SessionStart 注入） | [**2.0.0**](https://api-requests.cc/#/zh/v/2.0.0) | 支持，**但 2.0.17–2.0.29 缺失**（[2.0.15 有→2.0.17 无](https://api-requests.cc/#/zh/diff/2.0.15/2.0.17?focus=context)，[2.0.30 恢复](https://api-requests.cc/#/zh/diff/2.0.29/2.0.30?focus=context)） |
| **skill**(`.claude/skills`) | [**2.0.9**](https://api-requests.cc/#/zh/v/2.0.9) | 支持，**但 2.0.18–2.0.19 缺失**（[消失](https://api-requests.cc/#/zh/diff/2.0.17/2.0.18?focus=tools)、[恢复](https://api-requests.cc/#/zh/diff/2.0.19/2.0.20?focus=tools)） |
| **MCP 自动加载**(`.mcp.json`) | [**2.0.66**](https://api-requests.cc/#/zh/v/2.0.66) | 2.0.64/2.0.65 无、**2.0.66 起稳定内联**（[2.0.65→2.0.66](https://api-requests.cc/#/zh/diff/2.0.65/2.0.66?focus=tools)，tools=18），**2.1.69 起改延迟加载**（[2.1.68→2.1.69](https://api-requests.cc/#/zh/diff/2.1.68/2.1.69?focus=tools)，工具名移入 deferred 枚举） |
| **memory** | [**2.1.59**](https://api-requests.cc/#/zh/v/2.1.59) | 2.1.58 无、2.1.59 起出现（[2.1.58→2.1.59](https://api-requests.cc/#/zh/diff/2.1.58/2.1.59?focus=context)，tools=19） |

### MCP 承载方式
MCP 工具 `mcp__example__echo` 的形态随版本变化，有两个阶段：
- **2.0.66 – 2.1.68（内联）**：完整 tool schema **内联**进 `request.body.tools[]`。
- **2.1.69 起（延迟）**：`ToolSearch` 作为 **`tools[]` 里的真工具**于 **2.1.69** 首次出现（与 MCP 停止内联同一版），此后 `tools[]` 不再内联 MCP——只有 `ToolSearch`，真正的工具名 `mcp__example__echo` 改在注入上下文的 **deferred 工具枚举**里列出（枚举所在的消息形态随"消息结构"演变，见下；deferred 提示措辞也随版本变，勿按固定句子匹配）。`ToolSearch` 这个**字符串**早在 2.1.16 就出现在别的工具描述里（如 WebFetch 的 "use ToolSearch first…"），全文 grep 会把首现误判到 2.1.16。自 **2.1.207** 起，该机制在 `tools[]` 里多出第二个真工具 `DeferredToolPlaceholder`——一个保留占位符，其描述写明它用于维持 deferred 工具加载、绝不可调用。
- **2.1.69 – 2.1.83 全部延迟**：这 14 个版本的 `tools[]` 里只有 ToolSearch——内置工具（2.1.69 时 18 个，到 2.1.83 为 23 个）与 MCP 工具一起列在枚举中——2.1.84 起八个核心工具（Agent、Bash、Edit、Glob、Grep、Read、Skill、Write）重新内联。2.1.84 的发行说明把它称为"核心工具可能在旁路未生效时被延迟的冷启动竞速"，所以语料在这一段呈现的是无头运行的冷启动状态，未必是已热身的会话所发的请求。

> [!note]
>
> 对话时如果 MCP 服务器还没连上（连接没赶在首请求之前完成），请求体里的 `mcp__<server>__*` 工具会从 deferred 枚举消失、被 still-connecting 提示替换：
>
> ![MCP 未连接时，请求体里的 mcp__* 工具被替换](assets/mcp-not-connected.png)
>
> 当前语料中没有此形态的样本——所有采集（canonical 与变体）均在服务器连上后完成。但该竞速是 headless `-p` 固有的：条件不利时采集仍可能输掉（仓库 git 历史保留的早期快照就在 2.1.153–2.1.173 一段输过）。

### 注入消息的结构演变
`messages[]` 的形态当前分六代：

- **2.0.0 – 2.1.68**：单条 user 消息（content 数组）。
- **2.1.69 – 2.1.109**：**两条 user 消息**——第一条是 **string 型** content，内容即 `<available-deferred-tools>` 枚举（deferred 机制初代承载）；第二条是 4 块的数组（2.1.84 起 agent-types 块加入，变 5 块）。
- **2.1.110 – 2.1.153**：并回**单条 user 消息**（6 块数组：hook / deferred 枚举 / agent-types / skills / claudeMd 五个 system-reminder + 提示词），deferred 枚举改为数组内的 system-reminder 块（固定句式 “The following deferred tools…” 自这一代起出现）。
- **2.1.154 – 2.1.206**：user（2 块） + 一条 string 型 `role:"system"` 消息，deferred/技能/钩子上下文并入后者。
- **2.1.207 – 2.1.265**（按采集所见）：仍是这两条消息的布局，但 system 消息的 content 变为携带 `cache_control` 的单块**数组**——缓存断点从最后一条 user 消息挪到 system 消息上。
- **2.1.266 起**（按采集所见；**受 flag 门控，不是客户端边界**——见下表）：首轮 user 消息拆成**三个** `<system-reminder>` 块——CLAUDE.md + 记忆（不再带 `# claudeMd` 标题）、`# userEmail`、以及新的 git 署名提醒（`Co-Authored-By` / "Generated with" 两行；Bash 工具描述同步多了一句）——外加提示词。运行时 **Environment** 块（工作目录、git、平台、shell、OS、模型、知识截止）与日期离开缓存的 `system[]`，进入中途 system 消息，其顺序变为 钩子 → `# Environment` → 模型行 → deferred/技能上下文；缓存段的 `# Environment` 只剩静态的模型目录几行（−392 字符）。缓存断点仍在 system 消息上。

> 钉定模型的各轴并不都与 canonical 同形：`claude-haiku-4-5` 与 `claude-sonnet-4-5` 从不拿到中途 system 消息（haiku-4-5 把所有内容都放在 user 轮次里——2.1.266 布局下是 12 块 / 11 个 reminder 的单条消息），`claude-sonnet-5` 自 2.1.203 起把中途上下文包成多个完整的 `<system-reminder>…</system-reminder>` 对、拼在**同一个** content 块里——数 reminder 要按标签数，不能按块数。

> 两个扫描坑：`content` 可能是 string 而非数组（2.1.69–2.1.109 与 2.1.154–2.1.206），只遍历数组会漏判；user 消息也不一定只有一条。
> 可以把"工具名出现"和"是否内联 schema"分开展示——这是 ToolSearch 机制引入的一个独立演进维度。

### 使用 `--system-prompt-file` 会发生什么？

传 `--system-prompt-file <文件>`，会**替换默认的 agent 指令块**。以 ~122KB（1597 行）的自定义 system prompt 文件 `CLAUDE-FABLE-5.md` 为例，对照默认请求的 `system[]`：

| `system[]` 块 | 默认 | 加 `--system-prompt-file` |
|---|---|---|
| [0] `x-anthropic-billing-header: cc_version=…` | ✓ 85 字符 | **保留**（不变） |
| [1] `You are a Claude agent, built on Anthropic's Claude Agent SDK.` | ✓ 62 字符 | **保留**（不变） |
| [2] `You are an interactive agent…`（默认指令） | ✓ 1152 字符 | **被替换** |
| [3] `Write code that reads like…`（默认指令） | ✓ 5087 字符 | **被替换** |
| [2′] 文件内容 | — | **整文件 verbatim 作一块**（122,428 字符） |

- **不是整 `system[]` 替换**：transport 的 billing 头 + `built on Claude Agent SDK` 身份前缀**固定保留**。
- **不是 append**：默认那两块指令（block 2+3，共 ~6.2KB）整段消失、被文件那一块取代。净效果 **4 块 → 3 块**。
- **只动 system prompt 的指令体**：`tools`（10 个）、`messages`、`model`、`max_tokens` 不变。
- **文件逐字放入、无包裹**：该块以文件首行 `# Claude Fable 5 — System Prompt` 起；122,750（文件字符）vs 122,428（落入），差 ~322 为首尾空白/换行归一。
- **数字口径**：“默认”列取自实验自身的基线 run，是**线上原始长度**。语料快照中同期版本（2.1.170–2.1.186）该块显示 5,077 字符，差的 10 字符来自脱敏：system[3] 的 `# Memory` 一节含捕获者真实 home 前缀，[sanitize](../sanitize/README.zh-CN.md) 将其替换为 `~`（不保长），全块仅此一处替换。四块中只有它含该路径，其余各块与语料逐字一致。

**实际效果**：agent 以文件里的指令运行（覆盖 Claude Code 默认的"你是个交互式 agent…"那套），但保留 Claude Code 的工具集与注入上下文。此为 CLI 覆盖行为、非语料捕获（corpus 全是默认请求）。

### 与版本无关的差异

| 差异 | 原因 | 条目 |
|---|---|---|
| **MCP 显示 still-connecting** | MCP 连接 vs 首请求构建的**竞速**（采集时机） | — |
| **多出 agent-types 注入块** | 服务端 GrowthBook flag `tengu_agent_list_attach` **×** 客户端代码路径（≥2.1.84），两者同时满足时出现（同一构建曾相隔三天先抓无、后抓有）。当前语料在 flag 开启期捕获，2.1.84 起连续存在，因此在语料中呈现为干净的版本边界 | `agent-types-block` |
| **deferred 工具列表随采集条件漂移**（`RemoteTrigger`↔`LSP` 互换、多出 `DesignSync`…） | 枚举出哪些 deferred 工具 =（当时开着的服务端 flag）×（客户端版本） | — |
| **2.1.266 的 reminder 布局**（首轮拆块、Environment 与日期进中途 system 消息、git 署名提醒） | 服务端 flag（GrowthBook，缓存在共用的配置目录里、由任一运行的客户端刷新）**×** 两个客户端下限。2026-09-10 在 flag 开启下重采：2.1.250 旧，**2.1.251** 起首轮拆块与 Environment 迁移，**2.1.265** 起多出署名提醒（2.1.263 没有）。按发布即采的样本恰在 2026-09-09 日中撞上翻转：2.1.265 canonical（较早）旧、其钉定模型变体（约 3 小时后）新、2.1.266 起新——因此语料时间线把边界显示在 2.1.266，而客户端下限其实更低。在变体的 2.1.265 这一行上，需要新构建的是署名提醒那一部分 | `reminder-layout` `attribution-reminder-floor` |
| **`mid-conversation-system-clear-at-2026-08-21` beta**（带中途 system 消息的请求：opus-5 / sonnet-5 / fable-5-1，haiku 无） | 2026-09-17 观察到的服务端灰度：当日重采的 2.1.273（sonnet）与 2.1.274（opus）都带它，09-16 按发布即采的 2.1.274 canonical 不带。语料中它首次出现在 2.1.274 的 sonnet/fable 变体上，因此该版本的模型轴面板把它显示为模型差异、下一个 canonical 又把它显示为版本 delta——两者都是采集日期造成的 | `clear-at-beta` |
| **opus-5 的 `max_tokens` 64,000 → 128,000 与系统提示新增的 `<pasted_content>` 段落** | 2026-09-19 相隔六分钟的两次采集之间观察到的服务端灰度：2.1.277 canonical（09:58）两者皆无，2.1.278 canonical（10:04）两者皆有，之后重采的 2.1.277 构建也两者皆有。当天仅 opus-5——fable-5-1 / sonnet-5 / haiku-4-5 变体保持各自的上限（64,000 / 64,000 / 32,000）与提示词。这个段落随后在 2.1.280–2.1.281 之间出现在所有轴上（sonnet-5 与 haiku-4-5 在 2.1.280，fable-5-1 与 opus-5-5 默认请求在 2.1.281），这一步尚未定性。fable-5-1 变体在 2026-09-28 经又一次灰度升到 128,000（语料中首见于 2.1.283 变体；当天中午重采的 2.1.282 构建仍发 64,000，两小时后重采则两个构建都发 128,000；2026-09-29 采集的 2.1.284 变体又回到 64,000，可见这个 flag 也会翻转）。语料时间线把它显示为 2.1.278 的 delta。2.1.278 的默认样本与 2.1.283 的 fable-5-1 样本都带有 A/B 实验标识（见 `X-Cc-Atis` 一行） | `opus5-limit-and-pasted-content` `pasted-content-spread` `fable-max-tokens-flicker` |
| **同步的 claude.ai 技能列表**（中途 system 消息里的 `anthropic-skills:*` 条目；语料中首见于 2026-09-17 采的 2.1.274 变体，默认请求自 2.1.275 起） | 采集时拉取的账号状态，不是客户端内容：列表逐次采集增长（2.1.274 的变体有 3 到 5 条，2026-09-18 的 2.1.275 canonical 有 5 条，之后陆续出现 `morning`、`pdf`、`docx`——`docx` 在相隔一分钟采集的两个 2.1.277 变体之间出现；2026-09-28 一次同时授予账号插件范围的重新登录让它在一分钟内从 8 条增至 13 条，因此 2.1.283 的 canonical 是 8 条、变体是 13 条）。默认时间线上 2.1.275 起的 `context_body_changed` 标记中，有六处完全是这种漂移 | `synced-skills` |
| **fable-5-1 系统提示失去 `# Reporting outcomes`**（−907 字符，system 块 5 → 4，语料中首见于 2.1.276 变体） | 2026-09-18 至 09-19 之间的服务端灰度：09-19 重采的、钉定 fable-5-1 的 2.1.275 构建也是同样的 4 块提示词。仅 fable；当天 opus-5 的提示词未变 | `fable-reporting-outcomes` |
| **`fallbacks: "default"` 请求体字段与 `server-side-fallback-2026-07-01` / `fallback-credit-2026-06-01` 两个 beta 在 2.1.281 于所有轴上同时终止**（Fable 轴从它的第一份样本 2.1.170 到 2.1.280 一直带这个字段，2.1.223 起还带 `server-side-fallback` beta；opus-5 默认请求在 2.1.219 到 2.1.278 带 `fallback-credit`；第一份 opus-5-5 样本 2.1.280 三者都带） | 服务端：2026-09-24 在 2.1.280 之后几分钟采的 2.1.281 样本在两条轴上都没有它们，2026-09-25 重采的 2.1.280 构建没有，2026-11-10 钉定 fable-5-1 的 2.1.278 构建也一个都不发（两次）——各时间线在 2.1.281 显示的移除是采集日期造成的 | `fallbacks` |
| **sonnet-5 / haiku-4-5 变体上的 `thread: {"type":"create"}` 请求体字段与 `message-threads-2026-08-12` beta**（语料中首见于 2.1.280） | 服务端灰度：2026-09-25 重采的、钉定 sonnet-5 的 2.1.278 构建两者皆有。opus-5-5 与 fable-5-1 不发送 | `thread-rollout` |
| **sonnet-5 变体切换到 opus 系的系统提示**（`# Harness` / `# Memory`，约 6.7K 字符而非 28K，五个内置工具的描述随之改写） | 在采集之间来回翻转的 flag：2.1.281 变体（2026-09-24）开、2.1.280 与 2.1.282 关、2026-09-25 重采的 2.1.278 与 2.1.281 构建又开。`max_tokens` 128,000 随同一 flag 出现在 ≥ 2.1.281 的构建上（flag 开启的 2.1.278 构建仍是 64,000，客户端下限落在 2.1.278 与 2.1.281 之间；flag 关闭时所有构建都发 64,000）。因此 sonnet 视角在 2.1.281 显示切入、在 2.1.282 显示切出。2.1.281 的样本带有 A/B 实验标识（见 `X-Cc-Atis` 一行） | `sonnet5-prompt-flag` |
| **opus-5-5 的 Agent 工具描述被改写**（约 2.9K 字符而非 1.7K：何时值得派生新代理、如何向它交代） | 2026-09-30 至 10-05 之间的服务端灰度：09-30 采集的 2.1.286 canonical 是旧文本，10-05 重采的 2.1.286 构建是新文本（与 2.1.287 交叉各两次）。仅 opus-5-5——同一构建下 fable-5-1 与 sonnet-5-5 变体保持旧文本。语料时间线把它显示为 2.1.287 的 `~Agent` delta。到 2026-10-09，两种文本在相隔数秒启动的会话之间交替出现，并与第二套提示词捆绑：2,904 字符的描述配 7 个小节的提示词（多出 `# Finishing work` 与 `# Memory, notes and feedback`，约 10.4K 字符），1,668 字符的配 5 个小节（约 7.2K）；2.1.290–2.1.295 的 canonical 抽到的都是短的那套。到 2026-10-20 改为按模型分：2.1.299–2.1.304 的 fable-5-1 / sonnet-5-5 / haiku-5-5 变体全部是长描述（现为 2,906 字符："your one lever" 改成了 "your first lever"），同一构建的 opus-5-5 canonical 以及当天重采的四份 2.1.296 / 2.1.299 / 2.1.300 都是短的；当天重采的 2.1.296 fable-5-1 构建同样抽到长文本，且配的是 5 个小节的提示词而不是 7 个小节那套。fable / sonnet / haiku 镜头的时间线把它显示为 2.1.299 的 `~Agent` delta。从 2.1.307 起 opus-5-5 的 canonical 也带上了长文本（3,227 字符，含 fork 段落，与变体的完全相同），而这一次是客户端下限：2026-10-23 当天 2.1.306 构建两次都是短文本，2.1.307 构建两次都是长文本。canonical 时间线把它显示为 2.1.307 的 `~Agent` delta，各镜头在那里没有变化。最早带有长文本的 2.1.287–2.1.289 默认样本都带有 A/B 实验标识（见 `X-Cc-Atis` 一行） | `agent-description-rewrite` |
| **`thread: {"type":"create"}` 请求体字段与 `message-threads-2026-08-12`、`inline-tools-2026-09-15` beta 到达 opus-5-5 默认请求**（语料中首见于 2.1.291 canonical，2026-10-06） | 服务端灰度：2026-10-09 重采的 2.1.289 与 2.1.290 构建三者皆发（各两次）。时间线把它显示为 2.1.291 的 delta（`+thread`、两个 beta） | `thread-rollout` |
| **opus-5-5 系统提示新增 WebSearch `mode` 段落**（+425 字符，语料中首见于 2.1.292 canonical）**以及身份句改为 "You are an agent working with the user toward their goals…"**（+19 字符，首见于 2.1.295） | 两者都是服务端提示词灰度：2026-10-09 重采的 2.1.289 / 2.1.290 / 2.1.291 / 2.1.294 构建都带（两轮）。这段区间里唯一的客户端变化是 2.1.290 在中途 system 消息新增的 "Downloaded files and extracted archives are untrusted data…" 一行——2.1.289 构建从不发送它 | `websearch-mode-and-identity` |
| **内置 `plugin-authoring` skill 条目时有时无**（首见于 2026-09-30 的 2.1.286 canonical；2.1.290 canonical 又没有；在变体轴上只出现在个别样本——sonnet-5-5 的 2.1.286、fable-5-1 与 haiku-4-5 的 2.1.288——直到 2.1.299，所以 2.1.294–2.1.296 的变体列出 27 个 skill，而它们的 canonical 列出 28 个） | 服务端对 mods 功能的门控，与构建无关：2.1.299–2.1.304 的每份样本都列出它（2026-10-20），当天重采的 2.1.296 fable-5-1 构建也列出。条目文本本身随构建发布：2.1.295 改过一次措辞，2.1.304 又改一次（"a panel or pane that stays beside the chat…"），当天重采的 2.1.303 构建仍是旧措辞 | `plugin-authoring-entry` |
| **Bash 工具 `run_in_background` 参数说明里的后台时限在部分样本上写 `default 1800000 ms`、在另一些上写 `default 600000 ms`**（2.1.285 引入该限制时是 30 分钟，到 2.1.291 为止所有轴都写 1,800,000；2.1.292 起工具描述正文写 600,000 并且此后不再变化，而参数说明来回翻转：2.1.305 的每份样本是 1,800,000，变体从 2.1.311 起、canonical 从 2.1.314 起是 600,000，2.1.317–2.1.318 的 canonical 与 2.1.317 的 fable-5-1 变体又是 1,800,000，2.1.319 起回到 600,000） | 与构建无关：10-28 采的 2.1.312 canonical 写 1,800,000，而 10-29 采的三个变体写 600,000，11-02 重采的 2.1.312 构建两次都写 600,000，11-04 对 2.1.316–2.1.318 构建的六次探测也都写 600,000。上游自己的说法是无头运行下的客户端 bug——2.1.321 的发行说明写着 "Fixed `claude -p` sometimes telling Claude that background commands get 30 minutes when they are stopped after 10"。各时间线把这些翻转显示为 `~Bash` delta：2.1.305、2.1.311（镜头）、2.1.314、2.1.317 与 2.1.319（canonical）、2.1.317 与 2.1.318（fable 镜头） | `bash-background-limit` |
| **`<total_tokens>` 预算行**（`<total_tokens>15000000 tokens left</total_tokens>`，位于最后一个系统块与对话中途系统消息中）**消失**（2026-11-02 的 2.1.314 canonical 与 sonnet-5-5 变体首次缺失） | 按会话的服务端 flag：11-02 当天 2.1.312 构建 14:43 发送它、14:44 不发送；2.1.314–2.1.321 的每份 opus-5-5 与 sonnet-5-5 样本都没有，而同一构建的每份 fable-5-1 与 haiku-5-5 变体都保留；2.1.321 的 fable-5-2 变体同样没有。canonical 与 sonnet 时间线把它显示为 2.1.314 的系统 + context 变更 | `total-tokens-line` |
| **opus-5-5 提示词中按会话交替出现的两句话**："Do build original games, games in a genre… Don't build a recreation of a specific existing game"（188 字符，见于 2.1.314 与 2.1.315 canonical）与 "When you end your turn, the user should be able to walk away…"（384 字符，首见于 2.1.316 canonical） | 服务端灰度，到 2.1.319 为止仅 opus-5-5（fable-5-1 / sonnet / haiku 变体从未携带任一句）：2026-11-02 一小时内，2.1.312 构建先是两句都没有（14:43）、随后拿到 walk-away 段落（14:44），2.1.314 构建先拿到游戏句（14:44）、随后拿到 walk-away 段落（14:53），2.1.316 canonical 以及三次 2.1.315 / 2.1.316 探测都是 walk-away 段落。canonical 时间线把它们显示为 2.1.314（+游戏句）与 2.1.316（游戏句 → walk-away）的系统 delta。这段区间里唯一的客户端变更是 2.1.315 从 opus 系提示词中去掉 "Write code that reads like the surrounding code: match its comment density, naming, and idiom."（2.1.314 构建三次都保留，2.1.315 / 2.1.316 构建从不发送）。2026-11-04 游戏句还出现了一种更长的措辞（"Do build original games, games in a genre or with similar mechanics… (its name, characters, art, music, levels or look)…"，265 字符，见于 2.1.317 与 2.1.318 canonical）：2.1.316 构建 14:53 发的是 188 字符的措辞、14:55 发的是 265 字符的，2.1.317 / 2.1.318 构建四次都是 265 字符的，所以措辞同样来自服务端。canonical 时间线把它显示为 2.1.317 的系统 delta（walk-away → 游戏句，−119 字符）。从 2.1.321 起 fable-5-2 变体也带 265 字符的游戏句；fable-5-1、sonnet-5-5 与 haiku-5-5 变体仍然两句都没有 | `opus-prompt-sentences` |
| **19 份样本上的 `X-Cc-Atis` 请求头**（2.1.238–2.1.316：默认请求、sonnet 与 fable，haiku 从未出现） | 服务端 A/B 实验的标识：账号按模型被分进某个实验组，客户端缓存这一分组，并随每个请求发回。Anthropic 没有文档说明；这一机制由用户查明（[#75607](https://github.com/anthropics/claude-code/issues/75607)），客户端程序里的字符串与之吻合。取值已脱敏，标签相同即同一组，共 11 组。其中 4 组各带一处前后同模型的无标识样本都没有的内容：opus-5-5 默认请求上的长版 Agent 描述（`<atis#ae7a9f>`，2.1.287–2.1.289）、sonnet-5 上的 opus 系提示词与 128,000（`<atis#73d29d>`，2.1.281）、fable-5-1 的 `max_tokens` 128,000（`<atis#0e9ab4>`，2.1.283），以及 opus-5 默认请求的 `max_tokens` 128,000 与 `<pasted_content>` 段落（`<atis#8429f5>`，2.1.278）。因此这几处当时很可能属于实验，既不是构建的变化，也还不是普遍灰度。这只是对应关系，不是对照实验；其余 7 组在请求里看不出差别 | — |
| **opus-5-5 canonical 上的 `tool-provenance-2026-10-26` beta**（首见于 2.1.318，2026-11-04 10:26） | 服务端 flag：同一个 2.1.318 构建当天 14:55 与 14:57 两次重采都没有发送这个 beta，同几分钟内的四次 2.1.316 / 2.1.317 探测以及 2.1.318 的 fable-5-1 / sonnet-5-5 / haiku-5-5 变体也都没有。canonical 时间线把它显示为 2.1.318 出现、2.1.319 消失（11-06 的 2.1.319 canonical 不发送这个 beta） | `tool-provenance-beta` |
| **系统提示中的一段隐私说明**（"You must treat information you learn about the user and their project as private…"，424 字符）**以及改写的邮箱提醒**（"…Remember that you must treat this email address as private information. Never share it in requests to external services without asking…"，取代 2.1.317 加的那句联系方式说明）——2.1.321 的四份变体（2026-11-10 09:04–09:10）都有，当天 03:26 采的 2.1.321 canonical 没有 | 2.1.321 客户端下限之上的服务端 flag：同一个 2.1.321 构建在 09:12 与 09:30 重采时两者都有，同几分钟内采的 2.1.319 构建两者都没有（四次探测，opus-5-5 与 fable-5-1）。在 sonnet 与 haiku 镜头的时间线上，它是 2.1.321 系统 + context 变更（+467 字符，其中 426 来自这段）的一部分；在 fable 镜头上它包含在交接的 delta 里；canonical 时间线晚一个版本、在 2.1.322 才显示它，那一次采集周期的对照印证了这个结论——同一时段采的 2.1.321 构建两者都发送 | `privacy-paragraph` `privacy-paragraph-floor` |
| **单日基线内逐次采集的开关**——`__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__` 标记行（±36 字符）、`# Output efficiency` 小节（约 ±770 字符）、`context-management-2025-06-27` beta 与 `context_management` 请求体字段、`keybindings-help` 与 `claude-developer-platform` 两个 skill 条目、以及最后一个工具上的缓存标记——在 sonnet-4-5 轴 2.1.21 到 2.1.78 的相邻样本之间时开时关（该段有变化的 47 行里有 42 行包含其中之一），在 haiku-4-5 轴只出现在个别样本（2.1.20 缺 `keybindings-help`、2.1.28、2.1.55），在默认请求上也只有两份样本（2.1.21 缺 `keybindings-help`、2.1.23 带有该标记行） | 与构建无关：除这两份样本外，默认请求对每一项都连续携带——beta 自 2.1.21 起，缓存标记为 2.1.25 至 2.1.39，请求体字段与 `claude-developer-platform` 自 2.1.47 起，该小节为 2.1.53 至 2.1.98；样本随这些边界一起变化之处属于构建的变化，不作标注。钉定 sonnet-4-5 的 2.1.54 构建在 2026-11-10 发出该小节、该 beta 与该字段（四次采集，彼此相同），而它 07-06 的样本三者都没有 | `baseline-capture-toggles` |
| **2.1.69 到 2.1.83 的 `tools[]` 里只有 ToolSearch**（所有内置工具与 MCP 工具一起被延迟；2.1.84 起八个核心工具重新内联） | 这是真实的版本边界，列在此处是因为需要附注：这些构建存在冷启动竞速。14 个版本的 42 份样本全部如此，2.1.84 的发行说明给出修复（"Fixed cold-start race where core tools could be deferred without their bypass active"）；已热身的会话可能仍内联发送这些工具 | `cold-start-deferred-tools` |
| **`ListAgents` 工具在 `tools[]` 中时有时无**（2.1.225–2.1.235，2026 年 8 月：默认请求从 2.1.225 起有、2.1.231 除外；fable-5[1m] 变体从 2.1.228 起有、2.1.232 除外；sonnet-5 变体只在 2.1.228 与 2.1.231 有，之后从 2.1.235 起；haiku-4-5 从 2.1.235 起） | 服务端灰度：各轴逐版互不一致，且都在一两个版本内回到之前的状态，没有任何一个构建边界能同时解释四条轴。其中一部分时有时无可能来自采集顺序：2026-12-23，2.1.251 构建在 2.1.223 的运行之后第一次运行时没有这个工具，第二次运行时就有了 | `list-agents-rollout` |
| **两份不是该版本通常请求的样本**——2.1.15 的 haiku-4-5 样本是一次非流式请求（没有 `stream`、`temperature: 1`、`max_tokens` 21,333；前后版本都是流式、32,000），2.1.105 的 haiku-4-5 样本则是上文所述 2026-09-25 的重采 | 是这两次采集的属性，不是版本的属性；2.1.15 这种形态在其他样本上都没有出现 | `haiku-2.1.15-non-streaming` `haiku-2.1.105-recapture` |
| **2.1.322 的默认样本缺少 `thread` 请求体字段及其两个 beta、十一个工具上的 `eager_input_streaming`、以及 plugin-authoring skill 条目**（2026-11-10） | 是那一次采集的属性，不是构建的属性：采集周期在 20 分钟后重采了同一构建、并同时采了 2.1.321 构建，两者都带有全部这些内容。客户端把功能开关缓存在采集用的配置目录里，而约 80 分钟前最后写入该缓存的是 2.1.278 与 2.1.54 构建的采集，2.1.322 这次采集带着那份状态发出。当天复现：紧接 2.1.278 构建之后采 2.1.322，缺 `thread`、两个 beta 与 plugin-authoring 条目；紧接 2.1.54 构建之后连续三次采 2.1.322，都缺 `eager_input_streaming`；先取到新开关的那次采集，`thread` 与 `eager_input_streaming` 都回来了；缓存是 2.1.321 构建留下的状态时全部都在。canonical 时间线显示这些项在 2.1.322 消失，并标注为非版本变化 | `default-sample-2.1.322` |
| **2.1.328 处与平台有关的几行变化**（`Platform: darwin` → `linux`、`OS Version` 行、工作目录 `/private/tmp/example` → `/tmp/example`、"Additional working directories" 两行消失；各轴都有） | 是采集系统的变化，不是构建的变化：2.1.327 及之前的样本在 macOS 上采集，之后的在 Linux 上采集、并换了账号。同一时段在 Linux 上采的 2.1.327 构建（默认请求）与 2.1.322 构建（钉定模型）同样发送这些新内容；memory、skill 列表、beta 与 TLS 指纹在两个系统上相同 | `capture-system-linux` |
| **`WebFetch` 从 deferred 工具列表中消失，代之以 `web-fetch` 代理类型**（2.1.328 处，各轴都有） | 服务端开关，不是构建的变化：与 2.1.328 同一时段采集的 2.1.327 构建（默认请求）与 2.1.322 构建（钉定模型）都有该代理类型而没有 `WebFetch`，而它们 11 月采集的样本有该工具、没有该代理类型。开关是何时切换的、采集账号的更换是否有影响，样本看不出来。构建自身的部分只是代理描述里的一句话："Pages are cached for 15 minutes per URL, so a repeat fetch in that time returns the same copy." | `web-fetch-agent` `web-fetch-agent-text` |
| **billing 头中的 `cc_exact_input=true;` 字段**（第一个系统块里的 21 个字符，自 2.1.352 起出现在部分样本上） | 取决于单次请求，与构建无关：2026-12-23 接连四次采集 2.1.357，只有第二次带有它。站点的字符增减不计入 billing 头；某个版本给它新增字段时，时间线会写明字段名 | — |
| **code-review skill 条目回来**（自 2.1.215 起消失；在钉定模型上于 2.1.223、在默认请求上于 2.1.225 回来） | 2.1.223 客户端下限之上的服务端开关。2.1.223（2026-08-05）与 2.1.224（08-07）的默认样本没有该条目，同一构建的钉定样本（08-10）有。2026-12-23 重采时，2.1.223 构建列出该条目，2.1.222 构建不列出，各运行两次 | `code-review-skill-entry` `code-review-entry-floor` |
| **ScheduleWakeup 的 `noop` 说明比默认请求早一个版本到达钉定模型**（2.1.227 / 2.1.228） | 原因是服务端开关加上采集顺序，不是构建。2026-12-23 重采的 2.1.226 构建两次运行都发送这段说明，而它 08-08 与 08-10 的样本没有。2.1.227 的默认样本没有它，是因为那是该构建在采集目录中的第一次运行，比第一份钉定样本早 54 秒，而第一次运行用的仍是之前的运行缓存下来的功能开关（见 2.1.322 一行）。账号的 skill 列表也是这样缓存的：在 2.1.275 与 2.1.283，新的 `anthropic-skills` 条目出现在全部三份钉定样本上，而两分钟之内采的默认样本没有 | `schedulewakeup-noop` |
| **`# Reporting outcomes` 小节出现又消失**（在钉定模型上自 2.1.251 起，在默认请求上见于 2.1.252；2.1.257 处除 Fable 外都消失，Fable 在 2.1.276 失去它，见上文） | 服务端开关。没有该小节的 2.1.251 默认样本采于 2026-08-28；有该小节的 2.1.251 钉定样本与 2.1.252 默认样本采于 08-31。2026-12-23 重采的 2.1.252 构建在四个模型上都不发送该小节，而它的样本四个都有 | `reporting-outcomes-arrival` |
| **尚未定性的出现与空缺**——默认请求只在 2.0.73 出现 `MCPSearch` 工具，同时带有 advanced-tool-use beta（该 beta 在 2.1.69 随 ToolSearch 回来后一直保留）；默认请求在 2.1.41–2.1.47 以及 2.1.69–2.1.71 两段没有 interleaved-thinking beta；sonnet-5 变体在 2.1.201–2.1.202 没有中途 system 消息 | 每一处都具有灰度或逐次采集开关的形态——只在一条轴上、只持续一个或几个版本——都还没有重采验证 | `mcpsearch-2.0.73` `interleaved-thinking-gap` `sonnet5-single-message` |

> **agent-types 注入块**
>
> ![注入体（messages）里新增的 agent-types 块](assets/agent-types-block.png)
