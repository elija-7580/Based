// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Nach einer Antwort lesen, ob der Nutzer etwas Dauerhaftes gesagt hat. Der Chat (apps/web/src/brain/runtime.ts) und das
// Gespräch mit dem Hauptagenten (agents/agentRunner.ts) gehen denselben Weg: Eindeutige eigene Worte werden gemerkt, mit
// Undo, Unklares wird eine Karte. Das Ergebnis sind Ereignisse für die Mitschrift.
import type { StoredChatEvent } from "../events.js";
import { settled, worthReading } from "./decisions.js";
import {
  exchangeText, MEMORY_EXTRACTOR_SYSTEM, memoryExtractorPrompt, MIN_MEMORY_USER_CHARS, parseMemorySuggestions, similarTitles,
  type MemoryKind, type MemoryRecord,
} from "./suggestions.js";

export interface OwnMemory { title: string; kind: MemoryKind; body: string; replaces?: string | undefined }
export interface KeptMemory { id: string; replacedID?: string; duplicate?: boolean }

export interface MemoryReading {
  user: string;
  /** Fehlt sie, liest das Modell nur die Nachricht des Nutzers. */
  answer?: string | undefined;
  /** Die Antwort vor dieser Nachricht: Erst mit ihrer Frage sagt ein „Ja“ etwas. */
  previous?: string | undefined;
  /** Seine Entscheidungen und Vorlieben merken. */
  decide: boolean;
  /** Auch anderes Dauerhafte vorschlagen. */
  suggest?: boolean;
  existing: () => Promise<readonly MemoryRecord[]>;
  complete: (system: string, prompt: string) => Promise<string>;
  keep: (m: OwnMemory) => Promise<KeptMemory>;
}

/** Zusatz zum System-Prompt, solange Based selbst merkt: Sonst merkt das Modell dasselbe ein zweites Mal. */
export const KEEPS_DECISIONS = "After your answer Based saves decisions and preferences the user states here, on its own. Only call remember if the user asks you to remember something.";

/** Link zum Gespräch am Ende einer Memory; `factText` lässt die Zeile weg. */
export const withChat = (body: string, id: string | undefined): string => (id ? body + "\n\nChat: [Open chat](based://chat/" + encodeURIComponent(id) + ")" : body);

/** `undefined`: Es gab nichts zu lesen, kein Modell wurde gefragt. */
export async function readMemories(o: MemoryReading): Promise<StoredChatEvent[] | undefined> {
  const decisions = o.decide && worthReading(o.user, o.previous);
  if (!decisions && !(o.suggest && o.user.trim().length >= MIN_MEMORY_USER_CHARS)) return undefined;
  const active = async () => (await o.existing()).filter(m => (m.status ?? "Active") === "Active");
  const existing = await active();
  const snapshot = JSON.stringify(existing);
  const answer = await o.complete(MEMORY_EXTRACTOR_SYSTEM, memoryExtractorPrompt(exchangeText(o.user, o.answer, undefined, o.previous), existing));
  const events: StoredChatEvent[] = [];
  const suggestions = parseMemorySuggestions(answer, existing);
  // Even an unlabelled answer can quote a removed source. Discard the whole stale extraction.
  if (!suggestions.length || JSON.stringify(await active()) !== snapshot) return events;
  for (const suggestion of suggestions) {
    const own = decisions && (suggestion.kind === "Decision" || suggestion.kind === "Preference");
    if (!own && !o.suggest) continue;
    const id = crypto.randomUUID();
    const card: StoredChatEvent = { type: "memorySuggestion", id, suggestion };
    // `updates` ohne `replaces`: Das Modell hat den Widerspruch zur vorhandenen Memory nicht geklärt, also fragen.
    // A model label alone cannot distinguish two projects with the same name.
    const target = suggestion.replaces && existing.find(m => m.id === suggestion.replaces);
    const scoped = target && (target.about?.length || target.by || target.app || target.kind !== suggestion.kind ||
      existing.some(m => m.id !== target.id && (similarTitles(m.title, target.title) || similarTitles(m.title, suggestion.title))));
    if (!own || scoped || suggestion.updates || !settled(suggestion, o.user)) { events.push(card); continue; }
    const kept = await o.keep({ title: suggestion.title, kind: suggestion.kind, body: suggestion.body, replaces: suggestion.replaces }).catch(() => undefined);
    if (!kept) events.push(card);
    else if (!kept.duplicate) events.push(card, { type: "memoryDecision", id, decision: "saved", auto: true, memoryID: kept.id, ...(kept.replacedID ? { replacedID: kept.replacedID } : {}) });
  }
  return events;
}
