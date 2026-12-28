import * as React from "react";

export interface ChangeDelta {
  tools_added?: string[];
  tools_removed?: string[];
  /** Description or schema changed. */
  tools_modified?: string[];
  /** Another field of tools that both sides have (cache_control, eager_input_streaming, …) changed. */
  tool_fields_changed?: { field: string; tools: string[] }[];
  betas_added?: string[];
  betas_removed?: string[];
  /** Injected-context reminder kinds that appeared/disappeared (e.g. "auto-memory"). */
  reminders_added?: string[];
  reminders_removed?: string[];
  /** Reminder kinds whose location changed. A location is `role@messageIndex`, or `system[]` for the
   *  cached system prompt — so a kind can arrive from the system prompt without being in the previous
   *  version's `reminder_kinds`. Reported once: never also as added/removed. */
  reminders_moved?: { kind: string; from: string; to: string }[];
  /** `<system-reminder>` block COUNT changed (a reminder split out or merged). */
  reminder_blocks_changed?: { from: number; to: number } | null;
  /** Parts of the injected context that both sides have, with another text (kind ids; "other" = the sentences around them). */
  context_changed?: string[];
  /** Layout of the messages, e.g. "user[2]* system": two blocks, one with a cache breakpoint, then a plain text. */
  messages_changed?: { from: string; to: string } | null;
  /** Without the billing header, whose values belong to the single request. */
  system_chars_delta?: number;
  max_tokens_changed?: { from: number | null; to: number | null } | null;
  effort_changed?: { from: string | null; to: string | null } | null;
  thinking_changed?: { from: string | null; to: string | null } | null;
  temperature_changed?: { from: number | null; to: number | null } | null;
  stream_changed?: { from: boolean | null; to: boolean | null } | null;
  fallbacks_changed?: { from: unknown; to: unknown } | null;
  context_management_changed?: { from: unknown; to: unknown } | null;
  diagnostics_changed?: { from: unknown; to: unknown } | null;
  model_changed?: { from: string; to: string } | null;
  /** Top-level request body keys that appeared/disappeared — the NEW-field tripwire. */
  body_keys_added?: string[];
  body_keys_removed?: string[];
  /** Level-1 markdown headings (`# …`) that appeared/vanished in the system prompt (e.g. "# Reporting outcomes") — the same section grammar as the compare view. */
  system_sections_added?: string[];
  system_sections_removed?: string[];
  /** Sections that both sides have, with another text; "" is what precedes the first heading. */
  system_sections_changed?: string[];
  /** Names of fields in the billing header (first system block). */
  billing_fields_added?: string[];
  billing_fields_removed?: string[];
  /** system block COUNT changed (a structural block added/removed). */
  system_blocks_changed?: { from: number; to: number } | null;
  /** How the client is packaged ("js" | "native"); not part of the request. */
  regime_changed?: { from: string; to: string } | null;
  probe_changed?: { from: string; to: string } | null;
  /** The differences of a row that no other key tells. */
  other_changed?: string[];
}

export interface DeltaLabels {
  more?: (n: number) => string; sections?: (n: number) => string; toolField?: (field: string, tools: number) => string;
  prompt?: string; preamble?: string; chars?: string; billing?: string; systemBlocks?: string;
  context?: string; reminderBlocks?: string; layout?: string; noChange?: string; first?: string;
  /** Localized display names for reminder kinds (key = kind id). */
  reminderNames?: Record<string, string>;
}

/**
 * DeltaSummary — renders a structured change_delta into a localized
 * "what changed" line, one badge per named change. Words come from
 * `labels`; the delta is data.
 */
export interface DeltaSummaryProps {
  /** Build-time structured delta. Null/undefined ⇒ "first version". */
  delta?: ChangeDelta | null;
  /** Locale label pack (defaults to English). */
  labels?: DeltaLabels;
  /** "inline" (sans, timeline rows) or "editorial" (serif, headers). @default "inline" */
  tone?: "inline" | "editorial";
  /** Parts that are not the version's doing (a row's `notes_whole`): their badges are dimmed. */
  muted?: string[];
  style?: React.CSSProperties;
}

export interface DeltaBadge {
  tone: "accent" | "add" | "del" | "mod" | "brand" | "neutral";
  text: string;
  /** What it is about: tool:<name>, fields:<name>, beta:<name>, param:<key>, sys, ctx. */
  parts: string[];
  /** What the text shortens. */
  title?: string;
}

/** The badges of a delta; every key it has ends up in one. */
export function deltaBadges(delta?: ChangeDelta | null, labels?: DeltaLabels): DeltaBadge[];
export function DeltaSummary(props: DeltaSummaryProps): JSX.Element;
export const DeltaSummaryLabelsEN: Required<DeltaLabels>;
