// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ergebnis eines Laufs prüfen (11.12.2026, Vorbild Orcas „Review AI output“: Notizen an genaue Stellen und gesammelt
// an den Agenten zurück; dort für Diffs, hier für Mails, Recherchen und Entwürfe). Das Ergebnis wird in Stellen
// zerlegt (Zeilen, Listenpunkte), an jede kann eine Notiz; „Send follow-up“ schickt alle zusammen mit der Nachfrage.
// Rein, ohne DOM.

export interface ResultNote {
  /** Index der Stelle in `resultParts`. */
  part: number;
  /** Text der Stelle (zum Zitieren, falls sich das Ergebnis ändert). */
  quote: string;
  note: string;
}

/** Stellen eines Ergebnisses: nicht leere Zeilen, ohne Code-Zäune. */
export function resultParts(result: string): string[] {
  return result.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim() !== "" && !/^\s*```/.test(l));
}

const clip = (s: string, n = 160) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

/** Nachfrage samt Notizen, in der Reihenfolge der Stellen. Leer, wenn es weder Text noch Notizen gibt. */
export function composeFollowUp(ask: string, notes: readonly ResultNote[]): string {
  const list = [...notes].filter((n) => n.note.trim()).sort((a, b) => a.part - b.part);
  const head = ask.trim();
  if (!list.length) return head;
  const lines = list.map((n, i) => `${i + 1}. On "${clip(n.quote.trim())}": ${n.note.trim()}`);
  return [head || "Revise your result using my notes.", "", "My notes on your result:", ...lines].join("\n");
}
