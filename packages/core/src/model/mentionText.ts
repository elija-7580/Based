// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Erwähnungen in einfachen Textfeldern (Abnahme G-3/G6, 22.12.2026): Kommentare an Aufgaben und Seiten, der Text einer
// Mail und Textzellen einer Datenbank schreiben ein Ding als `[Titel](based://<art>/<id>)` – lesbar auch dort, wo
// niemand die Form kennt. Hier steht die eine Stelle, die diese Form schreibt und liest (vorher apps/web
// shell/composeMention.ts). Rein, ohne DOM.
import type { RichText, TextRun } from "./records.js";
import { editPlainText } from "../editor/commands/text.js";
import { PLAIN, runsOf, toRichText, type Run } from "../interop/runs.js";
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

const linkOf = (run: Pick<TextRun, "m"> & { mention?: unknown }): string | undefined => {
  const marked = run.m?.link;
  if (typeof marked === "string") return marked;
  const mention = run.mention as { link?: { _0?: unknown }; page?: { _0?: unknown } } | undefined;
  // `page`: so steht eine Seite im Text einer Seite und in einer Zelle, die aus einer einfachen Tabelle kommt (#677).
  if (typeof mention?.page?._0 === "string") return objectLink({ type: "page", id: mention.page._0 });
  return typeof mention?.link?._0 === "string" ? mention.link._0 : undefined;
};
const refOf = (run: Pick<TextRun, "m"> & { mention?: unknown }): ObjectLinkRef | undefined => {
  const link = linkOf(run);
  return link?.startsWith("based:") ? parseObjectLink(link) : undefined;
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
    const ref = refOf(run);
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
    const ref = refOf(run);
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

/** Läufe eines Textwerts für die Anzeige: Verweise in der Klartextform sind eigene Läufe mit Link, der Rest bleibt. */
export function mentionRuns(value: RichText | undefined): Run[] {
  return runsOf(value).flatMap((run) => {
    if (run.mention !== undefined || run.eq !== undefined || run.m.link) return [run];
    const out: Run[] = [];
    let last = 0;
    for (const found of readMentions(run.t)) {
      if (found.start > last) out.push({ ...run, t: run.t.slice(last, found.start) });
      out.push({ t: found.label, m: { ...run.m, link: objectLink(found.ref) } });
      last = found.end;
    }
    if (last < run.t.length) out.push({ ...run, t: run.t.slice(last) });
    return out;
  });
}

/** Adresse, die ein Lauf öffnet: Link oder erwähntes Ding. */
export const runLink = (run: Run): string | undefined => linkOf(run);

/**
 * Was ein Textfeld aus `mentionSource(old)` gemacht hat, als Wert: Nur die geänderte Stelle ist neu, Formatierung, Links
 * und Erwähnungen davor und dahinter bleiben (#677; vorher machte jede Änderung aus der Zelle reinen Text).
 */
export function editMentions(old: RichText | undefined, next: string): RichText {
  const kept = new Map<string, Run>();
  const source = runsOf(old).map((run): Run => {
    const ref = refOf(run);
    if (!ref) return run;
    const t = token(run.t, objectLink(ref));
    kept.set(t, run);
    const m = { ...run.m };
    delete m.link;
    return { t, m: Object.keys(m).length ? m : PLAIN };
  });
  const runs = editPlainText(source, next).flatMap((run) => {
    if (run.mention !== undefined || run.eq !== undefined) return [run];
    return mentionRuns([{ t: run.t, m: run.m }]).map((r) => {
      const ref = refOf(r);
      return (ref && !run.m.link && kept.get(token(r.t, objectLink(ref)))) || r;
    });
  });
  return toRichText(runs);
}
