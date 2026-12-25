// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was auf der Karte einer Freigabe offen dasteht: Empfänger, Betreff, Zeit und der Anfang des Textes. Alles andere
// (Kennungen, Schalter) zeigt „Show all“ (home/ApprovalDetails.tsx).
import { memoryFacts } from "@based/brain/home";
import type { MailEnvelope } from "@based/brain/mail";

export interface ApprovalSummary { fields: { label: string; value: string }[]; body?: string }

const FIELDS: readonly [string, string][] = [
  ["account", "Account"], ["to", "To"], ["cc", "Cc"], ["bcc", "Bcc"], ["attendees", "With"], ["subject", "Subject"], ["title", "Title"], ["name", "Name"],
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
  return m![1] ? `${day}, ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(/(Z|[+-]\d{2}:?\d{2})$/.test(text) ? { timeZoneName: "short" } : {}) })}` : day;
}

// Befehl und Pfad stehen wörtlich da: Zwei Zeilen sind zwei Befehle.
const LITERAL = new Set(["command", "path"]);
const words = (v: unknown): string => typeof v === "string" ? v.replace(/\s+/g, " ").trim()
  : typeof v === "number" ? String(v) : Array.isArray(v) ? v.map(words).filter(Boolean).join(", ")
    : v && typeof v === "object" ? words((v as { email?: unknown; address?: unknown; name?: unknown }).email ?? (v as { address?: unknown }).address ?? (v as { name?: unknown }).name) : "";

/** Eine Mail, deren Umschlag noch nicht feststeht: sagen, was die Angaben offen lassen, statt es zu verschweigen. */
function replyHints(o: Record<string, unknown>): Record<string, string> {
  if (!words(o.reply_to)) return {};
  return {
    ...(words(o.to) ? {} : { to: "The sender of the mail it answers" }),
    ...(o.reply_all === true && !words(o.cc) ? { cc: "Everyone else on the mail it answers" } : {}),
  };
}

export function approvalSummary(input: unknown, envelope?: MailEnvelope): ApprovalSummary {
  const facts = memoryFacts(input);
  if (facts.length) return { fields: [], body: facts.join("\n") };
  if (typeof input === "string" && input.trim()) return { fields: [], body: input.trim() };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { fields: [] };
  const raw = input as Record<string, unknown>;
  // Eine Mail: nur, was wirklich hinausgeht. Andere Angaben des Agenten gelten beim Senden nicht und stehen hier nicht.
  if (envelope) return {
    fields: [["From", envelope.from], ["To", envelope.to || "Nobody yet"], ["Cc", envelope.cc], ["Subject", envelope.subject],
      ["Includes", envelope.quotes ? `The mail it answers, from ${envelope.quotes}` : ""], ["New here", envelope.newcomers ? `${envelope.newcomers} did not get that mail` : ""],
    ].flatMap(([label, value]) => value ? [{ label: label!, value }] : []),
    ...(typeof raw.text === "string" && raw.text.trim() ? { body: raw.text.trim() } : {}),
  };
  const o: Record<string, unknown> = { ...raw, ...replyHints(raw) };
  const fields = FIELDS.flatMap(([key, label]) => { const given = o[key], value = LITERAL.has(key) && typeof given === "string" ? given.trim() : words(given); return value ? [{ label, value: TIMES.has(key) ? moment(value) : value }] : []; });
  const body = BODY.map((key) => o[key]).find((v): v is string => typeof v === "string" && !!v.trim())?.trim();
  return { fields, ...(body ? { body } : {}) };
}
