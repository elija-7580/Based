// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme 22. 12. 2026: Ein Lauf legte eine Seite an („Morning briefing“ → „Briefing 22 December“), aber weder die
// Vorschau unter Agents noch die Lauf-Seite führten dorthin; man musste die Seite suchen. Hier werden die Seiten und
// Zeilen, die ein Lauf wirklich geschrieben hat, aus seinem Transkript gelesen (nur gelungene Aufrufe).
import type { StoredChatEvent } from "@based/brain";

export interface RunPage { pageID: string; label: string }

const ID = "([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})";
const CREATED = new RegExp(`^(?:Created page|Added row) “(.*?)” \\(id: ${ID}\\)`);

/** Seiten und Zeilen, die der Lauf angelegt oder ergänzt hat, in der Reihenfolge des Schreibens, jede einmal. */
export function runPages(events: readonly StoredChatEvent[]): RunPage[] {
  const calls = new Map<string, { name: string; input: unknown }>();
  const out = new Map<string, RunPage>();
  for (const e of events) {
    if (e.type === "toolUse" && typeof e.id === "string" && typeof e.name === "string") calls.set(e.id, { name: e.name, input: e.input });
    if (e.type !== "toolResult" || e.isError === true || typeof e.id !== "string") continue;
    const call = calls.get(e.id);
    const made = typeof e.output === "string" ? CREATED.exec(e.output) : null;
    if (made && (call?.name === "create_page" || call?.name === "add_row")) {
      out.set(made[2]!, { pageID: made[2]!, label: made[1] || "Untitled" });
    } else if (call?.name === "append_markdown" && call.input !== null && typeof call.input === "object") {
      const id = (call.input as { id?: unknown }).id;
      if (typeof id === "string" && new RegExp(`^${ID}$`).test(id) && !out.has(id)) out.set(id, { pageID: id, label: "" });
    }
  }
  return [...out.values()];
}
