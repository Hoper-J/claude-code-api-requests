# capture — 语料捕获 CLI

[English](README.md) | **中文**

跨版本抓 Claude Code 的 `--full` 请求/响应/TLS，写进本项目的 `../corpus`。

```
cycle.sh                    ← 每个版本一次采集周期:默认请求 + 变体 + 对照/重采归因
   └─ capture.sh               ← 自包含包装:隔离配置 + 示例文件环境 + 写进 ../corpus
      └─ capture-version-matrix.sh   ← 引擎:列版本→安装→ccwrap 抓取→分类→汇总 manifest→断点续跑
test/                       ← 上述脚本流程控制的离线测试
```

## 外部依赖

- **[ccwrap](https://github.com/Hoper-J/ccwrap)**（MITM 抓包工具，抓取方式见 [Headless capture](https://github.com/Hoper-J/ccwrap#headless-capture-ccwrap-capture) 节）：通过 `npm i -g @hoper-j/ccwrap` 安装。
  - 装好后脚本自动发现（`CCWRAP_BIN` → PATH → `~/ccwrap/ccwrap` → 同级 `../ccwrap/ccwrap` → `--ccwrap`），都没有就提示安装命令然后退出。
  - npm 包覆盖 darwin/linux × arm64/amd64，其他平台从源码 `go build`。
- `npm` / `node`（早期打包成 `cli.js` 的旧版要 node 18–22）/ `jq` / `curl` / `timeout`（macOS：`brew install coreutils`）。

## 一次性 setup

抓取指向**独立 config 目录**（不碰本地 `~/.claude`），需要先登录一次：

```bash
mkdir -p ~/.claude-demo-capture
CLAUDE_CONFIG_DIR=~/.claude-demo-capture claude login
```

## 捕获版本

```bash
# 加一个新版本(列表 + 数据都自动更新)
./capture/capture.sh --only "2.1.170" --refresh-versions --force --skip-preflight

# 全量
./capture/capture.sh --force --skip-preflight

# 判定逻辑变了,只重算 status(不重抓,别 --force 反复刷)
./capture/capture.sh --reclassify

# 给某版抓一个非默认模型的"变体"(overlay,不进版本轴)
./capture/capture.sh --only "2.1.170" --model "claude-fable-5[1m]" --variant --skip-preflight
#   → versions/2.1.170/variants/<model-slug>.{json,status.json}
#   → 变体 status 自动算 model_axis_diff(model/fallbacks/beta/body-keys 的差异)
#   → canonical status 的 variants[] 加索引(去重)
```

`capture.sh` 是个包装，你写在它后面的参数会原样转交给真正干活的引擎 `capture-version-matrix.sh`——引擎认的参数（`--only/--force/--registry/--npm-cache/--skip-preflight/--reclassify/--install-timeout` 等，完整列表跑 `capture-version-matrix.sh --help`）都能直接用。有两个由 `capture.sh` 自己处理、不转交引擎：`--no-sanitize`（见下文「自动脱敏」）与 `--fresh-model-list`（见下文「功能开关与模型列表」）。

## 每个版本一次周期（cycle.sh）

```bash
capture/cycle.sh 2.1.322                 # 一个新版本需要的全部采集，在同一时段完成
capture/cycle.sh 2.1.322 --controls canonical   # 只在默认请求上做归因采集
capture/cycle.sh 2.1.322 --controls none        # 只采样本
```

单次采集分不清版本变化与服务端变化：同一构建换一天会发出不同的请求，还有几个字段在相邻两次采集之间不一致。所以一个周期会连续采集：

1. 默认请求与钉定模型变体（每个家族取该版本当时的那一代；模型交接的版本另把换下的旧模型再采一次），对输掉 MCP 连接竞速的样本做一次空闲重采；
2. 在与上一版相比有变化的每条轴上，再采一份**重采**（这个构建再采一次）和一份**对照**（上一个构建、同一模型、现在采）——先采完所有轴的重采。

随后 `node site/scripts/attribute.js` 把每个行级的变更项分类——*version*（对照仍是旧状态）、*server*（对照已经是新状态）、*unstable*（重采与新样本不一致）——写入 `versions/<v>/attribution.json`，站点据此标注这些 delta。两份采集缺一不可：缺少其中一份时什么都不写入，该版本保持未完成。能说明问题的对照或重采会在脱敏后保留在 `versions/<v>/controls/` 或 `repeats/` 下，其余丢弃。没有变化的版本不产生额外采集，模型交接的那一步跳过，脚本可重复执行——中断的运行会从停下的地方继续；某个版本补采之后，它后一个版本的归因会以新的前一版重做。

**新一代模型**：钉定哪些模型由 `site/scripts/lib/corpus.js` 中的 `FAMILIES` 表决定。某个版本带来新一代模型时，先把它连同首个版本加进这张表，再采集该版本。换下的旧模型无需处理：在交接版上，采集周期会用新构建把它再采一次，从而把这一步中模型的部分与构建的部分分开。只保留默认请求的版本列在这张表旁边的 `DEFAULT_ONLY` 里，周期在这些版本上不钉定任何模型。

**功能开关与模型列表**：所有采集共用一个客户端配置目录，客户端在那里缓存服务端下发的两样东西。换了构建之后的第一次运行会带着上一个构建留下的*功能开关*发出请求，之后才取到自己的（2.1.322 的默认样本就是一例，见 [findings](../corpus/findings.zh-CN.md#与版本无关的差异)）。*模型列表*决定默认模型，最多保留一小时，不管它原本是发给哪个构建的：沿用 2.1.353 列表的 2.1.354 仍以 Opus 5.5 为默认模型。所以采集周期每次换构建都先做一次不留样本的运行，并丢弃这份列表——默认请求之前一次，对照之前再一次。单独运行 `capture.sh` 时没有这一步：如果上一次运行的是别的版本，请运行两次，第一次加上 `--fresh-model-list`。如果之前运行的是老得多的版本，两次可能还不够——该目录的 `.claude.json` 里的 `cachedFeatureFlagsAt` 记录了功能开关上一次取回的时间。

## 查看新版本（watch-versions）

```bash
capture/watch-versions.sh                      # 单次轮询:对 npm 有而语料没有的版本、以及周期尚未完成的版本运行 cycle.sh→脱敏→刷新发布日期与官方 changelog 快照→重建 data.js + changelog 数据
capture/watch-versions.sh --push               # 追加 git commit + push(含发布日期与 changelog 快照;未配置 remote 时自动跳过)
capture/watch-versions.sh --install-launchd    # 生成 ~/Library/LaunchAgents 的 plist(默认每小时，只采集；加 --push 才会连提交带推送)
launchctl load ~/Library/LaunchAgents/com.lineage.watch-versions.plist    # 启用定时
```

无事可做时几秒退出（npm 不可达视为瞬态，下轮重试），日志在 `corpus/_cache/watch.log`（gitignored）。一个版本在周期完成之前会一直留在清单上，不论新旧——每次运行取最新的五个，积压会在几次运行内清空。已完成的版本记在 `corpus/_cache/cycle-done/` 里，只在本机有效；在新克隆的仓库里，周期会发现样本都在，只是重新标记一遍。某一项仍缺失时，已采到的内容照样重建；只有脱敏失败才会全部停下。同一时间只有一个采集在运行：`corpus/_cache/watch.lock` 记录持有者的 PID，被强行终止的运行留下的锁由下一次运行接管。changelog 快照拉取失败不影响主流程（保持已提交快照，新版本暂显"暂无条目"空态，下轮自愈），中文译文是独立环节，见 [../site/i18n/README.zh-CN.md](../site/i18n/README.zh-CN.md)。

## 测试

```bash
capture/test/run.sh                       # 全部场景
capture/test/run.sh locks outage          # 只跑这几个；--list 列出名称
TEST_BASH=/bin/bash capture/test/run.sh   # 用另一个 bash 运行（macOS 自带 3.2）
```

测的是 `cycle.sh` 与 `watch-versions.sh` 的流程控制，以及 `capture.sh` 自己决定的几件事：采哪些、按什么顺序、失败后重试几次、其中一份失败时存什么、断点续跑、补采的版本、积压、锁、脱敏失败、登录检查。每个场景都在自己的小仓库里运行，样本是自造的，采集由替身代替，所以不下载、不发送任何内容，也不需要账号。CI 在每次推送时全部运行。不在测试范围内的有：真实的采集（登录、网络、ccwrap、引擎）、请求的内容、脱敏规则。

## 自动脱敏

**每次 `capture.sh` 跑完（包括引擎中途失败）都会自动对 `../corpus` 原地跑 `../sanitize/sanitize.js`**（幂等）——新抓的 full/status/manifest 带操作者 PII,落盘即清。`--no-sanitize` 可跳过（只用于调试原始捕获，此时语料含 PII，**别 add**）。兜底闸门：仓库的 pre-commit 钩子会在暂存了 corpus 数据时跑 `sanitize.js --check`,残留即拒绝提交。**新 clone 一次性启用**：`git config core.hooksPath .githooks`。

## 示例文件环境

`../corpus/example-artifacts/` 是抓取时载入的例子（CLAUDE.md + SessionStart hook + greeter skill + `.mcp.json` 的 echo + `memory-snapshot/`）。`capture.sh` 每次自动把它放到 `/tmp/example`，memory 放到隔离 config 目录，所以重抓的捕获环境和现有语料一致。

## 隔离做了 / 没做什么

`CLAUDE_CONFIG_DIR` **去掉**操作者本地 skills/plugins/MCP/settings，**去不掉**账号级的 `account_uuid`/`device_id`/邮箱，这些由 capture.sh 收尾自动调用的 `../sanitize/` 同形掩码。

## 踩坑记录

- **npm install 超时**：较新版本打包了 ~200MB 原生二进制（Bun），慢链路下首装可能要很多分钟，因此引擎默认 `--install-timeout` 为 1800 秒（npm 自带的 fetch-timeout 仍兜住真正卡死的连接），并默认复用全局缓存（`~/.npm`，重装秒级）。
- **中国大陆等访问官方 registry 缓慢的网络**：可加 `--registry <你的镜像>`（如 `https://registry.npmmirror.com`）加速安装，这是可选项，不影响抓到的语料。`cycle.sh` 和 watcher 固定走官方 registry，因为镜像可能滞后。
- **需要代理的网络**：脚本不改动你的网络设置。npm 按自己的配置走（`.npmrc`、`HTTPS_PROXY`），采集按 ccwrap 的 `official` profile 里的出口走，默认就是环境里的代理；想让每次采集都走同一条线路，就在那里设定。
- **install 1s 就 EACCES**：`~/.npm` 有 root-owned 文件 → `sudo chown -R "$(id -u):$(id -g)" ~/.npm`。
- **预检失败（"could not record /v1/messages"）**：单发试抓有时不稳定，setup 验证过就 `--skip-preflight` 跳过。
- **相对 `--root`**：会被静默 mkdir 到错位置，`capture.sh` 已用绝对路径。
