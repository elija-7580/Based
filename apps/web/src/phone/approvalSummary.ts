// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was auf der Karte einer Freigabe offen dasteht: Empfänger, Betreff, Zeit und der Anfang des Textes. Alles andere
// (Kennungen, Schalter) zeigt „Show all“ (home/ApprovalDetails.tsx).
import { memoryFacts } from "@based/brain/home";

export interface ApprovalSummary { fields: { label: string; value: string }[]; body?: string }

const FIELDS: readonly [string, string][] = [
  ["to", "To"], ["cc", "Cc"], ["bcc", "Bcc"], ["attendees", "With"], ["subject", "Subject"], ["title", "Title"], ["name", "Name"],
  ["start", "Starts"], ["end", "Ends"], ["when", "When"], ["location", "Where"], ["url", "Link"], ["command", "Command"], ["path", "File"],
];
const BODY = ["body", "text", "markdown", "message", "content", "description", "instructions"];

const TIMES = new Set(["start", "end", "when"]);
/** „2027-01-14T10:00“ als „Thu 14 Jan 2027, 10:00“; was kein Zeitpunkt ist („daily 08:00“), bleibt, wie es dasteht. */
function moment(text: string): string {
  const m = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}.*)?$/.exec(text);
  const at = m ? new Date(m[1] ? text : text + "T00:00") : undefined;
  if (!at || Number.isNaN(at.getTime())) return text;
  const day = at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).replace(",", "");
  return m![1] ? `${day}, ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : day;
}

const words = (v: unknown): string => typeof v === "string" ? v.replace(/\s+/g, " ").trim()
  : typeof v === "number" ? String(v) : Array.isArray(v) ? v.map(words).filter(Boolean).join(", ")
    : v && typeof v === "object" ? words((v as { email?: unknown; address?: unknown; name?: unknown }).email ?? (v as { address?: unknown }).address ?? (v as { name?: unknown }).name) : "";

export function approvalSummary(input: unknown): ApprovalSummary {
  const facts = memoryFacts(input);
  if (facts.length) return { fields: [], body: facts.join("\n") };
  if (typeof input === "string" && input.trim()) return { fields: [], body: input.trim() };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { fields: [] };
  const o = input as Record<string, unknown>;
  const fields = FIELDS.flatMap(([key, label]) => { const value = words(o[key]); return value ? [{ label, value: TIMES.has(key) ? moment(value) : value }] : []; });
  const body = BODY.map((key) => o[key]).find((v): v is string => typeof v === "string" && !!v.trim())?.trim();
  return { fields, ...(body ? { body } : {}) };
}
