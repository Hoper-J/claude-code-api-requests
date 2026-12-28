**DeltaSummary** — renders the build-emitted `change_delta` into a localized "what changed" line; this is the teaching spine of the timeline. Pass a locale label pack to translate without touching the data.

```jsx
<DeltaSummary delta={{ tools_added:['WebSearch'], tools_modified:['Bash'], system_chars_delta: 1284 }} />
<DeltaSummary delta={{ body_keys_added:['tool_choice'], system_blocks_changed:{ from:3, to:4 } }} />
<DeltaSummary delta={delta} labels={zh.delta} tone="editorial" />
<DeltaSummary delta={row.delta} labels={t.delta} muted={row.notes_whole} />
```

- Never accepts a prose string — only the structured delta. Words live in `labels`.
- It names what changed: `~Bash`, `+beta fallback-credit`, `effort high → medium`, `~prompt # Memory +299 chars`, `~context: skills`. A group shows its first three names, then how many more; the badge's `title` has the rest.
- Every key of a delta ends up in a badge, an unknown one by its own name. Never leave one out: a row without a badge reads "No payload change".
- `muted` takes the parts of the row that are not the version's doing (`notes_whole`); their badges are dimmed.
- `tone="editorial"` for version headers (serif, large); `inline` for dense timeline rows. It applies to the two lines without badges.
- Badges follow diff semantics: green added, red removed, amber changed; edits of the prompt and the context are neutral, so that tools and parameters stand out.
- `system_sections_added/removed/changed` name the level-1 (`# …`) sections of the system prompt that appeared, vanished or were reworded — the same section grammar as the compare view.
- `reminders_moved` (a reminder kind that survived but changed position, shown as `⇄ kind`) and `reminder_blocks_changed` (`<system-reminder>` block count) surface relocation — a context block moving between turns is a change, not a no-op. `context_changed` names the parts whose text changed.
- `body_keys_added/removed` (a NEW top-level request field appeared/vanished) and `system_blocks_changed` (system block count) are the structural tripwires — they surface evolution the named-field deltas would otherwise miss. `other_changed` holds a difference that no other key tells.
