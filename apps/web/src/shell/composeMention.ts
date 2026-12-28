// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Schreiben und Lesen der Klartextform stehen in @based/core (model/mentionText.ts), damit Kommentare, Mail und
// Textzellen der Datenbank dieselbe Stelle benutzen.
import { readMentions } from "@based/core";
export { insertMention, readMentions, startsMention } from "@based/core";

/** Wie das Eingabefeld eine Erwähnung zeigt: „@Titel“. `text` bleibt die Klartextform, die gesendet und gespeichert wird. */
function shownSpans(text: string) {
  const spans: { start: number; end: number; from: number; to: number }[] = [];
  let shown = "", last = 0;
  for (const m of readMentions(text)) {
    shown += text.slice(last, m.start);
    const start = shown.length;
    shown += "@" + m.label;
    spans.push({ start, end: shown.length, from: m.start, to: m.end });
    last = m.end;
  }
  return { shown: shown + text.slice(last), spans };
}

export const shownMentions = (text: string): string => shownSpans(text).shown;

/** Reines Einfügen oder Löschen endet an der Schreibmarke: Alles dahinter stand schon vorher da. */
function editAt(shown: string, value: string, caret: number) {
  const end = shown.length - (value.length - caret), start = Math.min(caret, end);
  if (caret > value.length || start < 0 || (caret > start && end > start)) return undefined;
  return shown.slice(0, start) === value.slice(0, start) && shown.slice(end) === value.slice(caret) ? { start, end, added: value.slice(start, caret) } : undefined;
}

/**
 * Überträgt eine Änderung am gezeigten Text auf die Klartextform. Löschen in einer Erwähnung nimmt sie ganz weg;
 * wer hineinschreibt, macht gewöhnlichen Text daraus. `cursor` ist die Schreibmarke im neuen gezeigten Text.
 * `caret` ist die Schreibmarke des Felds nach der Änderung: Heißen zwei Erwähnungen gleich, sagt nur sie, welche gemeint
 * war (Astra, E15-001). Fehlt sie oder passt sie nicht zum Text, wird die Stelle aus dem Text geschlossen.
 */
export function editShownMentions(text: string, value: string, caret?: number): { text: string; cursor: number } {
  const { shown, spans } = shownSpans(text);
  const known = caret === undefined ? undefined : editAt(shown, value, caret);
  let start = 0;
  while (start < shown.length && start < value.length && shown[start] === value[start]) start++;
  let tail = 0;
  while (tail < shown.length - start && tail < value.length - start && shown[shown.length - 1 - tail] === value[value.length - 1 - tail]) tail++;
  let end = shown.length - tail;
  let added = value.slice(start, value.length - tail);
  if (known) ({ start, end, added } = known);
  // Steht vor oder hinter der Änderung dasselbe Zeichen („@“ vor „@Titel“), ist ihre Stelle nicht eindeutig:
  // dann gilt die außerhalb der Erwähnung.
  const hit = spans.find((s) => s.start < end && s.end > start) ?? spans.find((s) => s.start < start && s.end > start);
  if (!known && hit && (added === "" || start === end)) {
    const removed = end - start, grown = added.length;
    const at = hit.start - removed;
    if (at >= 0 && shown.slice(0, at) === value.slice(0, at) && shown.slice(hit.start) === value.slice(at + grown)) {
      start = at;
      end = at + removed;
      added = value.slice(at, at + grown);
    }
  }
  let from = start, to = end, before = "", after = "";
  for (const s of spans) {
    const touched = start === end ? s.start < start && s.end > start : s.start < end && s.end > start;
    if (!touched) continue;
    if (s.start < from) { from = s.start; if (added) before = shown.slice(s.start, start); }
    if (s.end > to) { to = s.end; if (added) after = shown.slice(end, s.end); }
  }
  /** Stelle im gezeigten Text → Stelle in der Klartextform (nie mitten in einer Erwähnung). */
  const source = (at: number) => {
    let shift = 0;
    for (const s of spans) if (s.end <= at) shift = s.to - s.end;
    return at + shift;
  };
  const head = text.slice(0, source(from)) + before + added;
  const rest = after + text.slice(source(to));
  return { text: head + rest, cursor: shownMentions(head).length };
}

// Auch bei einer abgebrochenen Adresse bleibt der Titel einer Based-Referenz ein Titel.
const commentLink = /\[((?:\\[\\[\]]|[^\\[\]\r\n])+)\]\(based:[^()\s]*/g;

/** Der Worker erkennt @Name im Link als Auftrag. Vor dem Speichern nur Links schützen,
 * auch nach Einfügen aus einer anderen Anwendung oder nach einer Änderung im Textfeld. */
export function commentBody(text: string) {
  return text.replace(commentLink, (match, label: string) => {
    const title = label.replaceAll("&", "&amp;").replaceAll("@", "&#64;");
    return "[" + title + match.slice(label.length + 1).replaceAll("@", "%40");
  });
}

/** Vor der Anzeige nur den Namen zurückübersetzen, weder die Adresse noch beliebigen Text. */
export function commentText(text: string) {
  return text.replace(commentLink, (match, label: string) => {
    const title = label.replaceAll("&#64;", "@").replaceAll("&amp;", "&");
    return "[" + title + match.slice(label.length + 1);
  });
}
