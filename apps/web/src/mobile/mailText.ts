// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der eigene Text einer Mail als Zeilen, wie ihn das Schreibfeld der iPhone-App kennt (MailField.swift), und zurück zu dem
// HTML, das auch das Schreibfeld im Browser erzeugt (mail/RichBody.tsx). `mailLines` nimmt nur an, was sich ohne Verlust
// zurückschreiben lässt. Alles andere (Bilder, verschachtelte Listen, Absätze fremder Programme) gibt `undefined`, dann
// schreibt das Web daran weiter. Umgekehrt gilt: Was `mailHtml` schreibt, liest `mailLines` immer wieder.
import { useMemo, useState } from "react";
import { splitDraftText } from "@based/brain/mail";
import { reopenRich, RICH_COLORS, RICH_SIZES, richToText, safeHref } from "../mail/richText.js";
import type { MailDraft } from "../mail/store.js";

/** Ein Stück mit gleichem Aussehen. `m`: b, i, u, s in dieser Reihenfolge. `color` ist der Name aus `RICH_COLORS`, klein geschrieben. */
export interface MailRun { t: string; m?: string; link?: string; size?: string; color?: string }
export interface MailLine {
  kind: "text" | "bullet" | "number" | "quote";
  /** Hier beginnt eine neue Liste oder ein neues Zitat, obwohl die Zeile davor von derselben Art ist. */
  start?: true;
  runs: MailRun[];
}

const MARKS = "bius";
const MARK: Record<string, string> = { B: "b", STRONG: "b", I: "i", EM: "i", U: "u", S: "s", STRIKE: "s" };
const KIND: Record<string, MailLine["kind"]> = { UL: "bullet", OL: "number", BLOCKQUOTE: "quote" };
const COLORS = new Map(RICH_COLORS.slice(1).map((c) => [c.label.toLowerCase(), c.value]));
const COLOR_NAME = new Map([...COLORS].map(([name, value]) => [value, name]));
const SIZES = new Set<string>(RICH_SIZES.filter((s) => s.value !== "3").map((s) => s.value));

const alike = (a: MailRun, b: MailRun) => a.m === b.m && a.link === b.link && a.size === b.size && a.color === b.color;
/** Benachbarte Stücke mit gleichem Aussehen sind eines. */
function joined(runs: readonly MailRun[]): MailRun[] {
  const out: MailRun[] = [];
  for (const run of runs) {
    if (!run.t) continue;
    const last = out.at(-1);
    if (last && alike(last, run)) last.t += run.t; else out.push({ ...run });
  }
  return out;
}

// MARK: Leerzeichen

// HTML faltet Leerzeichen am Rand einer Zeile und mehrere hintereinander zusammen. Damit ankommt, was man sieht, stehen
// dort feste Leerzeichen, wie sie auch ein `contenteditable` setzt. Beim Lesen werden genau diese wieder gewöhnliche.
const mapSpaces = (runs: readonly MailRun[], turn: (c: string, before: string, edge: boolean) => string): MailRun[] => {
  const all = runs.reduce((n, r) => n + r.t.length, 0);
  let at = 0, before = "";
  return runs.map((run) => {
    let t = "";
    for (const c of run.t.split("")) { const next = turn(c, before, at === 0 || at === all - 1); t += next; before = next; at++; }
    return { ...run, t };
  });
};
const fixed = (runs: readonly MailRun[]) => mapSpaces(runs, (c, before, edge) => (c === " " && (edge || before === " ") ? "\u00a0" : c));
const loose = (runs: readonly MailRun[]) => mapSpaces(runs, (c, before, edge) => (c === "\u00a0" && (edge || before === " ") ? " " : c));

// MARK: Zeilen → HTML

const esc = (s: string) => s.replace(/[&<>\u00a0]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\u00a0": "&nbsp;" })[c]!);
const attr = (s: string) => esc(s).replace(/"/g, "&quot;");

function inline(runs: readonly MailRun[]): string {
  const look = (run: MailRun) => {
    let html = esc(run.t);
    for (const m of [...MARKS].reverse()) if (run.m?.includes(m)) html = `<${m}>${html}</${m}>`;
    const color = run.color && COLORS.get(run.color);
    return color || run.size ? `<font${color ? ` color="${color}"` : ""}${run.size ? ` size="${run.size}"` : ""}>${html}</font>` : html;
  };
  let out = "";
  for (let i = 0; i < runs.length;) {
    const link = runs[i]!.link;
    let part = "";
    do part += look(runs[i++]!); while (link && runs[i]?.link === link);
    out += link ? `<a href="${attr(link)}">${part}</a>` : part;
  }
  return out;
}

export function mailHtml(lines: readonly MailLine[]): string {
  let out = "";
  for (let i = 0; i < lines.length;) {
    const { kind } = lines[i]!, group: string[] = [];
    do group.push(inline(fixed(joined(lines[i++]!.runs.map((r) => ({ ...r, t: r.t.replace(/\t/g, "    ") }))))) || "<br>");
    while (kind !== "text" && lines[i]?.kind === kind && !lines[i]!.start);
    const each = (tag: string) => group.map((g) => `<${tag}>${g}</${tag}>`).join("");
    out += kind === "text" ? each("div") : kind === "quote" ? `<blockquote>${group.length === 1 ? group[0]! : each("div")}</blockquote>` : kind === "bullet" ? `<ul>${each("li")}</ul>` : `<ol>${each("li")}</ol>`;
  }
  return out;
}

// MARK: HTML → Zeilen

class Foreign extends Error {}
type Look = Omit<MailRun, "t">;

/** Nur diese Angaben kennt das Schreibfeld im Browser; jede andere änderte das Aussehen und ginge hier verloren. */
function only(el: Element, ...names: string[]) { if ([...el.attributes].some((a) => !names.includes(a.name))) throw new Foreign(); }

function word(node: Node, look: Look, put: (run: MailRun) => void, end: () => void) {
  if (node.nodeType === 8) return;
  if (node.nodeType === 3) {
    const t = node.textContent ?? "";
    if (/[\n\r\u2028\u2029\ufffc]/.test(t)) throw new Foreign();
    if (t) put({ t, ...look });
    return;
  }
  const el = node as Element, tag = el.tagName;
  let next = look;
  if (tag === "BR") { only(el); end(); return; }
  if (MARK[tag]) { only(el); next = { ...look, m: [...MARKS].filter((m) => m === MARK[tag] || look.m?.includes(m)).join("") }; }
  else if (tag === "A") {
    only(el, "href");
    const link = safeHref(el.getAttribute("href"));
    if (!link || link !== el.getAttribute("href")) throw new Foreign();
    // Ein Link hat seine eigene Farbe, die des Textes darum gilt in ihm nicht.
    const { color: _, ...rest } = look;
    next = { ...rest, link };
  } else if (tag === "FONT") {
    only(el, "size", "color");
    const size = el.getAttribute("size"), color = el.getAttribute("color"), name = color === null ? undefined : COLOR_NAME.get(color);
    if (size !== null && !SIZES.has(size) || color !== null && !name) throw new Foreign();
    next = { ...look, ...(size ? { size } : {}), ...(name ? { color: name } : {}) };
  } else throw new Foreign();
  for (const c of el.childNodes) word(c, next, put, end);
}

/** Der Inhalt eines Blocks. Ein `<br>` beendet seine Zeile; steht danach nichts mehr, macht es keine weitere. */
function flow(box: Element, put: (runs: MailRun[]) => void, other?: (el: Element) => boolean) {
  let runs: MailRun[] = [];
  const end = () => { put(loose(joined(runs))); runs = []; }, rest = () => { if (runs.length) end(); };
  for (const c of box.childNodes) {
    const el = c.nodeType === 1 ? c as Element : undefined;
    if (el?.tagName === "DIV") { only(el); rest(); flow(el, put, other); }
    else if (el && KIND[el.tagName]) { rest(); if (!other?.(el)) throw new Foreign(); }
    else word(c, {}, (run) => runs.push(run), end);
  }
  rest();
}

/** Die Zeilen, oder `undefined`, wenn darin etwas steht, das sich so nicht ohne Verlust schreiben lässt. */
export function mailLines(html: string): MailLine[] | undefined {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html"), lines: MailLine[] = [];
  try {
    flow(doc.body, (runs) => lines.push({ kind: "text", runs }), (el) => {
      only(el);
      const kind = KIND[el.tagName]!, own: MailRun[][] = [];
      if (kind === "quote") flow(el, (runs) => own.push(runs));
      else for (const item of el.children) {
        only(item);
        const before = own.length;
        if (item.tagName !== "LI") throw new Foreign();
        flow(item, (runs) => own.push(runs));
        if (own.length !== before + 1) throw new Foreign();
      }
      own.forEach((runs, i) => lines.push({ kind, ...(i === 0 && lines.at(-1)?.kind === kind ? { start: true as const } : {}), runs }));
      return true;
    });
  } catch (e) { if (e instanceof Foreign) return undefined; throw e; }
  // Die Probe: Die Textfassung, die mit hinausgeht, darf sich durch den Umweg nicht ändern.
  const flat = (s: string) => richToText(s).replace(/\t/g, "    ");
  return flat(mailHtml(lines)) === flat(html) ? lines : undefined;
}

// MARK: Zeilen aus der Hülle

/** Text ohne Formatierung als Zeilen. */
export const plainLines = (text: string): MailLine[] => text.replace(/\r\n?/g, "\n").split("\n").map((t) => ({ kind: "text", runs: t ? [{ t }] : [] }));
/** Die Zeilen als reiner Text, Zeichen für Zeichen. */
export const plainText = (lines: readonly MailLine[]) => lines.map((l) => l.runs.map((r) => r.t).join("")).join("\n");
/** Trägt ein Stück Formatierung? Ohne geht die Mail als reiner Text hinaus. */
export const styled = (lines: readonly MailLine[]) => lines.some((l) => l.kind !== "text" || l.runs.some((r) => r.m || r.link || r.size || r.color));

/** Was die Hülle schickt, auf das gebracht, was hier vorkommen darf. Text geht dabei nie verloren, höchstens sein Aussehen. */
export function tidyLines(given: unknown): MailLine[] {
  const out: MailLine[] = [];
  for (const raw of Array.isArray(given) ? given as Partial<MailLine>[] : []) {
    const kind = raw.kind === "bullet" || raw.kind === "number" || raw.kind === "quote" ? raw.kind : "text";
    const rows: MailRun[][] = [[]];
    for (const run of Array.isArray(raw.runs) ? raw.runs : []) {
      const m = [...MARKS].filter((x) => run.m?.includes(x)).join(""), link = safeHref(run.link ?? null);
      const look: Look = { ...(m ? { m } : {}), ...(link ? { link } : {}), ...(run.size && SIZES.has(run.size) ? { size: run.size } : {}), ...(run.color && COLORS.has(run.color) ? { color: run.color } : {}) };
      // Steuerzeichen kann HTML nicht tragen; ein Umbruch im Stück ist eine neue Zeile.
      // eslint-disable-next-line no-control-regex
      String(run.t ?? "").replace(/\r\n?|[\u2028\u2029\u0085\u000b\u000c]/g, "\n").replace(/[\u0000-\u0008\u000e-\u001f\ufffc]/g, "").split("\n").forEach((t, i) => {
        if (i) rows.push([]);
        if (t) rows.at(-1)!.push({ t, ...look });
      });
    }
    rows.forEach((runs, i) => out.push({ kind, ...(raw.start && !i && kind !== "text" && out.at(-1)?.kind === kind ? { start: true as const } : {}), runs: joined(runs) }));
  }
  return out;
}

/** Eine eingegebene Adresse als Link, wie im Browser: `example.org` wird https, `ann@example.org` eine Mail. */
export function linkFrom(raw: string): string | undefined {
  const text = raw.trim();
  if (!text || /\s/.test(text)) return undefined;
  return safeHref(text) ?? safeHref(text.includes("@") && !text.includes("/") ? "mailto:" + text : "https://" + text);
}

type Draft = Pick<MailDraft, "html" | "restoredHTML" | "text">;
/** Der eigene Teil eines Entwurfs. `undefined`: Er enthält mehr, als das Blatt schreiben kann. Ein wieder geöffneter Auftrag zeigt seine Formatierung, denn sie geht mit hinaus. */
export function draftLines(d: Draft): MailLine[] | undefined {
  const html = d.html ?? reopenRich(d.restoredHTML, d.text)?.html;
  return html ? mailLines(html) : plainLines(splitDraftText(d.text).text);
}

/** Steht dieser Entwurf im Web? Ja, sobald er mehr enthält, als das Blatt der App schreiben kann, und dann bis er zu ist: Mitten im Schreiben wechselt das Feld nicht. */
export function useWebDraft(key: string | undefined, d: Draft | undefined): boolean {
  const [left, setLeft] = useState<string>();
  // Was das Blatt selbst schreibt, kann es immer lesen; geprüft wird deshalb nur, wenn sich das HTML ändert.
  const foreign = useMemo(() => key !== undefined && !!d && draftLines(d) === undefined, [key, d?.html, d?.restoredHTML]);
  const next = key === undefined ? undefined : foreign ? key : left;
  if (next !== left) setLeft(next);
  return key !== undefined && next === key;
}
