// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Schreiben und Lesen der Klartextform stehen in @based/core (model/mentionText.ts), damit Kommentare, Mail und
// Textzellen der Datenbank dieselbe Stelle benutzen.
export { insertMention, readMentions, startsMention } from "@based/core";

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
