// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { objectLink, parseObjectLink, type ObjectLinkRef } from "@based/core";

export function startsMention(text: string, cursor: number, event: Pick<InputEvent, "inputType" | "data" | "isComposing">) {
  return !event.isComposing && event.inputType === "insertText" && event.data === "@" && /(?:^|\s)@$/.test(text.slice(0, cursor));
}

export function insertMention(text: string, [start, end]: [number, number], ref: ObjectLinkRef & { title: string }) {
  const title = ref.title.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
  const prefix = text.slice(0, start) + "[" + title + "](" + objectLink(ref).replaceAll("(", "%28").replaceAll(")", "%29") + ")";
  return { text: prefix + text.slice(end), cursor: prefix.length };
}

/** Ausschließlich die Klartextform von insertMention. Kein HTML, externes Markdown oder Pairing-Link. */
export function* readMentions(text: string) {
  for (const match of text.matchAll(/\[((?:\\[\\[\]]|[^\\[\]\r\n])+)\]\((based:\/\/[^()\s]+)\)/g)) {
    const ref = parseObjectLink(match[2]!);
    if (!ref) continue;
    const label = match[1]!.replace(/\\([\\[\]])/g, "$1");
    yield { ref, label, start: match.index, end: match.index + match[0].length };
  }
}

/** Der Worker erkennt auch @Name im Link als Auftrag. Vor dem Speichern nur Links schützen,
 * auch nach Einfügen aus einer anderen Anwendung oder nach einer Änderung im Textfeld. */
export function commentBody(text: string) {
  // Auch bei abgebrochener Zieladresse bleibt der Titel eine Referenz.
  return text.replace(/\[((?:\\[\\[\]]|[^\\[\]\r\n])+)\]\(based:\/\/[^()\s]*/g, (match, label: string) => {
    const title = label.replaceAll("&", "&amp;").replaceAll("@", "&#64;");
    return "[" + title + match.slice(label.length + 1).replaceAll("@", "%40");
  });
}
