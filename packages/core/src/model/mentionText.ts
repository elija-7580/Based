// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erwähnungen in einfachen Textfeldern (Abnahme G-3/G6, 22.12.2026): Kommentare an Aufgaben und Seiten, der Text einer
// Mail und Textzellen einer Datenbank schreiben ein Ding als `[Titel](based://<art>/<id>)` – lesbar auch dort, wo
// niemand die Form kennt. Hier steht die eine Stelle, die diese Form schreibt und liest (vorher apps/web
// shell/composeMention.ts). Rein, ohne DOM.
import type { RichText, TextRun } from "./records.js";
import { objectLink, parseObjectLink, type ObjectLinkRef } from "./objectLink.js";

/** Hat gerade jemand ein @ an einer Wortgrenze getippt (nicht eingefügt, nicht in einer Adresse)? */
export function startsMention(text: string, cursor: number, event: { inputType: string; data: string | null; isComposing: boolean }) {
  return !event.isComposing && event.inputType === "insertText" && event.data === "@" && /(?:^|\s)@$/.test(text.slice(0, cursor));
}

const token = (title: string, link: string) =>
  "[" + title.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&") + "](" + link.replaceAll("(", "%28").replaceAll(")", "%29") + ")";

export function insertMention(text: string, [start, end]: [number, number], ref: ObjectLinkRef & { title: string }) {
  const prefix = text.slice(0, start) + token(ref.title, objectLink(ref));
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

/** Derselbe Text ohne Adressen: nur die Titel (Vorschau, Benachrichtigung). */
export function mentionPlain(text: string): string {
  let out = "", last = 0;
  for (const m of readMentions(text)) { out += text.slice(last, m.start) + m.label; last = m.end; }
  return out + text.slice(last);
}

/** Ein Stück Text oder ein Verweis auf ein Ding, in Lesereihenfolge. */
export type MentionPart = { text: string; link?: undefined } | { text: string; link: string; ref: ObjectLinkRef };

const linkOf = (run: TextRun): string | undefined => {
  const marked = run.m?.link;
  if (typeof marked === "string") return marked;
  const mention = (run.mention as { link?: { _0?: unknown } } | undefined)?.link?._0;
  return typeof mention === "string" ? mention : undefined;
};

/**
 * Ein Textwert (Zelle, Kommentar) in Stücken: Text und Verweise. Liest beide gespeicherten Formen – Läufe mit
 * `based://`-Link (so schreibt die Zelle) und die Klartextform im String (Kommentare, Werte von Agenten oder aus
 * einem Import). Andere Links und Formatierungen bleiben Text.
 */
export function mentionParts(value: RichText | undefined): MentionPart[] {
  const parts: MentionPart[] = [];
  const text = (s: string) => {
    if (!s) return;
    const prev = parts[parts.length - 1];
    if (prev && prev.link === undefined) prev.text += s;
    else parts.push({ text: s });
  };
  const plain = (s: string) => {
    let last = 0;
    for (const m of readMentions(s)) {
      text(s.slice(last, m.start));
      parts.push({ text: m.label, link: objectLink(m.ref), ref: m.ref });
      last = m.end;
    }
    text(s.slice(last));
  };
  if (value === undefined) return parts;
  if (typeof value === "string") { plain(value); return parts; }
  for (const run of value) {
    const link = linkOf(run), ref = link?.startsWith("based:") ? parseObjectLink(link) : undefined;
    if (ref && run.t) parts.push({ text: run.t, link: objectLink(ref), ref });
    else plain(run.t ?? "");
  }
  return parts;
}

/** Dinge, die ein Textwert nennt (für Rückverweise), in Lesereihenfolge. */
export function mentionRefs(value: RichText | undefined): ObjectLinkRef[] {
  return mentionParts(value).flatMap((p) => (p.link === undefined ? [] : [p.ref]));
}

/** Ein Textwert so, wie ein Textfeld ihn bearbeitet: Verweise in der Klartextform. */
export function mentionSource(value: RichText | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  return value.map((run) => {
    const link = linkOf(run), ref = link?.startsWith("based:") ? parseObjectLink(link) : undefined;
    return ref && run.t ? token(run.t, objectLink(ref)) : run.t ?? "";
  }).join("");
}

/**
 * Text aus einem Textfeld als Wert: ohne Verweis bleibt er der String, mit Verweis werden es Läufe mit Link – die
 * vorhandene Form von Rich Text (Datenformat unverändert). Ältere Apps zeigen dann den Titel als Text.
 */
export function mentionValue(text: string): RichText {
  const parts = mentionParts(text);
  if (!parts.some((p) => p.link !== undefined)) return text;
  return parts.map((p): TextRun => (p.link === undefined ? { t: p.text } : { t: p.text, m: { link: p.link } }));
}
