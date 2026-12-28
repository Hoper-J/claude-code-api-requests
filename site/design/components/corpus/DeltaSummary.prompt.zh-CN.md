**DeltaSummary** —— 把构建期生成的 `change_delta` 渲染成一行本地化的"改了什么"；这是时间线的教学主线。传入一个语言标签包即可在不触碰数据的前提下完成翻译。

```jsx
<DeltaSummary delta={{ tools_added:['WebSearch'], tools_modified:['Bash'], system_chars_delta: 1284 }} />
<DeltaSummary delta={{ body_keys_added:['tool_choice'], system_blocks_changed:{ from:3, to:4 } }} />
<DeltaSummary delta={delta} labels={zh.delta} tone="editorial" />
<DeltaSummary delta={row.delta} labels={t.delta} muted={row.notes_whole} />
```

- 从不接受散文字符串 —— 只接受结构化的 delta。文字存放在 `labels` 中。
- 逐一点名改了什么：`~Bash`、`+beta fallback-credit`、`effort high → medium`、`~系统提示 # Memory +299 字符`、`~上下文: 技能`。每一组先列三个名字，再说明还有几个；其余的写在徽章的 `title` 里。
- delta 的每个键都必须落到一个徽章上，未知的键显示键名本身。不能漏：没有徽章的行会读作"载荷无变化"。
- `muted` 接收该行中不由版本造成的部分（`notes_whole`），对应的徽章会变淡。
- 版本标题用 `tone="editorial"`（衬线、大号）；密集的时间线行用 `inline`。它只作用于没有徽章的那两种文案。
- 徽章遵循 diff 语义：绿色新增、红色移除、琥珀色修改；系统提示与上下文的改动用中性色，让工具与参数更醒目。
- `system_sections_added/removed/changed` 点名 system 提示词中出现、消失或被改写的一级（`# …`）小节，与 compare 视图同一套小节语法。
- `reminders_moved`（种类仍在但位置变了，显示为 `⇄ 种类`）与 `reminder_blocks_changed`（`<system-reminder>` 块数）用于暴露迁移 —— 上下文块在轮次之间搬家是一次变更，不是无事发生。`context_changed` 点名文字有改动的部分。
- `body_keys_added/removed`（出现/消失了一个**新的顶层请求字段**）与 `system_blocks_changed`（system 块数量变化）是结构性触发器 —— 它们会暴露按字段命名的 delta 否则会漏掉的演进。`other_changed` 收纳其他键都没有说明的差异。
