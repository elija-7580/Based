// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Abo-Agenten (Claude Code, Codex) führen ihre Werkzeuge selbst über /mcp aus. Aus einer geschwärzten Nachricht kennen
// sie nur Platzhalter, und die Zuordnung verlässt die App nicht: Der Server kann also nichts zurücktauschen. Er lehnt
// solche Aufrufe ab, statt `<EMAIL_1>` in eine Seite, eine Mail oder einen Termin zu schreiben.

const KIND = "PERSON|EMAIL|PHONE|IBAN|CARD|ADDRESS|SECRET";
const MARKED = new RegExp(`<(${KIND})_(\\d{1,4})>`, "g");
/** Wie Modelle ihn abwandeln: klein, ohne Klammern, Unterstrich maskiert (`EMAIL\_1`, im JSON doppelt). */
const LOOSE = new RegExp(`(?<![\\p{L}\\p{N}_])(${KIND})\\\\*_(\\d{1,4})(?![\\p{L}\\p{N}_])`, "giu");

/** Platzhalter, die Based in diese Nachricht gesetzt hat (nur in seiner eigenen Schreibweise). */
export function placeholdersIn(prompt: string): string[] {
  return [...new Set([...prompt.matchAll(MARKED)].map((m) => `${m[1]}_${m[2]}`))];
}

/** Meldung an den Agenten, wenn ein Werkzeugaufruf Platzhalter dieser Sitzung enthält; sonst `undefined`. */
export function placeholderRefusal(args: unknown, known: ReadonlySet<string>): string | undefined {
  if (known.size === 0) return undefined;
  const text = JSON.stringify(args) ?? "";
  // Auch erfundene Nummern, sobald sie wie ein Platzhalter von Based geschrieben sind
  const hit = [...text.matchAll(LOOSE)].map((m) => `${m[1]!.toUpperCase()}_${m[2]}`).find((p) => known.has(p)) ?? placeholdersIn(text)[0];
  if (!hit) return undefined;
  return `Nothing was saved or run. The call contains a redacted detail (<${hit}>): “Redact sensitive details” is on in Based, so you only see a placeholder and Based can't put the real value back here. `
    + "Don't retry and don't guess the value. Tell the user to add it themselves, to turn redaction off for this request, or to use a model with an API key.";
}
