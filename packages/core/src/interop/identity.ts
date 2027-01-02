// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die eine Regel, wann zwei Dinge eines Imports dasselbe sind (GitHub #622): Datenbanken, Zeilen, CSV-Zeile und Seite.
//
// 1. Haben beide eine Notion-ID, entscheidet nur sie. Verschieden heißt verschieden, auch bei gleichem Titel und Inhalt.
// 2. Fehlt sie auf einer Seite, muss der genaue Titel auf beiden Seiten genau einmal vorkommen, und kein Wert darf
//    widersprechen. Leer gegen gefüllt ist kein Widerspruch.
// 3. Gleichnamige sind nur dann dieselben, wenn alle Werte gleich sind: dann gibt es nichts, was vermischt werden könnte.
//    Ohne diesen Fall verdoppelte jeder erneute Import derselben Datei ihre gleichnamigen Zeilen.
// Alles andere bleibt getrennt: lieber einmal doppelt als einmal vermischt.
import { exactTitle, groupBy, plainLinks, plainTitle, plainWriting } from "./row-titles.js";

export interface Identity<A, B> {
  /** Notion-ID; `undefined`, wenn es keine gibt oder nicht feststeht, dass es eine ist. */
  idA: (a: A) => string | undefined;
  idB: (b: B) => string | undefined;
  titleA: (a: A) => string;
  titleB: (b: B) => string;
  contradicts: (a: A, b: B) => boolean;
  /** Alle Werte als Schlüssel; `undefined`: nicht bekannt. Fehlt die Angabe ganz, gibt es keinen Vergleich über Werte. */
  values?: { a: (a: A) => string | undefined; b: (b: B) => string | undefined };
  /** Darf dieses Paar entstehen, auch wenn Titel und Werte passen? */
  allowed?: (a: A, b: B) => boolean;
  /** Dürfen Titel verglichen werden, die Notion in Seite und CSV verschieden schreibt (`plainTitle`)? */
  simplified?: (a: A, b: B) => boolean;
  /**
   * Beide Seiten stammen aus demselben Export, eine Seite gehört also sicher zu einer CSV-Zeile. Unter gleichnamigen genügt
   * dann, dass für beide nur ein einziges Paar ohne Widerspruch möglich ist.
   */
  sameExport?: boolean;
}

export type Proof = "id" | "title" | "values" | "simplified";
export interface Pair<A, B> { a: A; b: B; by: Proof }
export interface Identified<A, B> { pairs: Pair<A, B>[]; openA: Set<A>; openB: Set<B> }

/** Ab so vielen Paaren gleichen Titels wird nicht mehr jedes verglichen; sie bleiben getrennt. */
const MAX_PAIRS = 250_000;

/** Ordnet zu, was nach der Regel oben dasselbe ist. Jedes Ding kommt höchstens in einem Paar vor. */
export function identify<A, B>(listA: readonly A[], listB: readonly B[], rule: Identity<A, B>): Identified<A, B> {
  const openA = new Set(listA), openB = new Set(listB), pairs: Pair<A, B>[] = [];
  const take = (a: A, b: B, by: Proof) => { openA.delete(a); openB.delete(b); pairs.push({ a, b, by }); };
  const byID = new Map(listB.flatMap((b) => { const id = rule.idB(b); return id === undefined ? [] : [[id, b] as const]; }));
  for (const a of listA) {
    const id = rule.idA(a), b = id === undefined ? undefined : byID.get(id);
    if (b !== undefined && openB.has(b)) take(a, b, "id");
  }
  const possible = (a: A, b: B) => (rule.idA(a) === undefined || rule.idB(b) === undefined) && (rule.allowed?.(a, b) ?? true);

  const inB = groupBy(listB, (b) => exactTitle(rule.titleB(b)));
  for (const [title, allA] of groupBy(listA, (a) => exactTitle(rule.titleA(a)))) {
    const allB = inB.get(title) ?? [], a = allA.filter((x) => openA.has(x)), b = allB.filter((x) => openB.has(x));
    if (a.length === 0 || b.length === 0) continue;
    if (allA.length === 1 && allB.length === 1) { if (possible(a[0]!, b[0]!) && !rule.contradicts(a[0]!, b[0]!)) take(a[0]!, b[0]!, "title"); continue; }
    if (rule.values) {
      const same = groupBy(b.filter((x) => rule.values!.b(x) !== undefined), (x) => rule.values!.b(x)!);
      for (const x of a) {
        const key = rule.values.a(x), list = key === undefined ? undefined : same.get(key), at = list?.findIndex((y) => possible(x, y)) ?? -1;
        if (at >= 0) take(x, list!.splice(at, 1)[0]!, "values");
      }
    }
    if (rule.sameExport) for (const [x, y] of onlyPairs(a.filter((n) => openA.has(n)), b.filter((n) => openB.has(n)), (n, m) => possible(n, m) && !rule.contradicts(n, m))) take(x, y, "values");
  }

  if (rule.simplified && openA.size > 0 && openB.size > 0) {
    const plainB = groupBy(listB, (b) => plainTitle(rule.titleB(b)));
    for (const [title, [a, more]] of groupBy(listA, (x) => plainTitle(rule.titleA(x)))) {
      const [b, moreB] = plainB.get(title) ?? [];
      if (title === "" || more !== undefined || moreB !== undefined || a === undefined || b === undefined || !openA.has(a) || !openB.has(b)) continue;
      if (rule.simplified(a, b) && possible(a, b) && !rule.contradicts(a, b)) take(a, b, "simplified");
    }
  }
  return { pairs, openA, openB };
}

/** Paare, bei denen für beide nur dieser eine Partner in Frage kommt. */
function onlyPairs<A, B>(a: readonly A[], b: readonly B[], fits: (a: A, b: B) => boolean): [A, B][] {
  if (a.length === 0 || b.length === 0 || a.length * b.length > MAX_PAIRS) return [];
  const forA = a.map((x) => b.filter((y) => fits(x, y)));
  const wanted = new Map<B, number>();
  for (const list of forA) for (const y of list) wanted.set(y, (wanted.get(y) ?? 0) + 1);
  return a.flatMap((x, i): [A, B][] => { const [y, more] = forA[i]!; return y !== undefined && more === undefined && wanted.get(y) === 1 ? [[x, y]] : []; });
}

/** Zwei Werte als Text aus demselben oder verschiedenen Dateien eines Exports: widersprechen sie sich? */
export function differs(a: string, b: string): boolean {
  const x = comparable(a), y = comparable(b);
  return x !== "" && y !== "" && x !== y && !sameList(a, b) && !sameNumber(x, y) && !linkShown(a, b) && !linkShown(b, a);
}

/**
 * Mehrere Werte in einer Zelle: jede Datei nennt sie in ihrer Reihenfolge, Dateien mit dem Pfad von sich aus („Ordner/plan.pdf“
 * und „plan.pdf“) und Adressen mit wechselndem Namen davor.
 */
function sameList(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => plainParts(v)) as [string[], string[]];
  if (x.length !== y.length || (x.length === 1 && !a.includes("/") && !b.includes("/"))) return false;
  const left = [...y];
  return x.every((p) => { const at = left.findIndex((q) => p === q || p.endsWith("/" + q) || q.endsWith("/" + p)); if (at >= 0) left.splice(at, 1); return at >= 0; });
}
const plainParts = (v: string): string[] => v.split(/,\s+/).map((part) => (/^[^()]*\((https?:\/\/[^\s()]+)\)$/.exec(part.trim())?.[1] ?? exactTitle(plainLinks(part))).replace(/\s+/gu, "")).filter((part) => part !== "");

/** Eine laufende Nummer steht in der CSV mit ihrem Kürzel („JOB-91“), auf einer von Based geschriebenen Seite ohne. */
const sameNumber = (x: string, y: string): boolean => [[x, y], [y, x]].some(([long, short]) => /^\d+$/.test(short!) && /^\p{L}[\p{L}\p{N}]*-\d+$/u.test(long!) && long!.endsWith("-" + short!));

/** Die CSV nennt die Adresse eines Links, die Tabelle nur seinen Namen: dann muss alles andere ringsum gleich sein. */
function linkShown(address: string, shown: string): boolean {
  if (shown.includes("://") || !/https?:\/\//.test(address)) return false;
  const [first = "", ...rest] = address.split(/https?:\/\/[^\s,;)]+/).map(comparable), text = comparable(shown), last = rest.pop() ?? "";
  if (!text.startsWith(first) || !text.endsWith(last) || text.length < first.length + last.length) return false;
  let at = first.length;
  return rest.every((part) => { const found = text.indexOf(part, at); at = found + part.length; return found >= 0; }) && at <= text.length - last.length;
}

const CHECKED: ReadonlyMap<string, string> = new Map([["true", "Yes"], ["false", "No"]]);

/** Ein Wert ohne das, was die Dateien eines Exports verschieden schreiben: Links, Erwähnungen, Umbrüche, Trennzeichen, Zeitzone, Formelzeichen. */
export const comparable = (v: string): string => { const t = plainWriting(v.replace(/(\d [AP]M) \([^()]*\)/g, "$1").replace(/\$([^$\n]+)\$/g, "$1")).replace(/,/g, ""); return CHECKED.get(t) ?? t; };
