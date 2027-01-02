// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die eine Regel, wann zwei Dinge eines Imports dasselbe sind (GitHub #622): Datenbanken, Zeilen, CSV-Zeile und Seite.
//
// 1. Haben beide eine Notion-ID, entscheidet nur sie. Verschieden heißt verschieden, auch bei gleichem Titel und Inhalt.
// 2. Fehlt sie auf einer Seite, muss der genaue Titel auf beiden Seiten genau einmal vorkommen, und kein Wert darf
//    widersprechen. Leer gegen gefüllt ist kein Widerspruch. Kein Titel („Untitled“, „Ohne Titel“) beweist nie etwas.
// 3. Gleichnamige sind nur dann dieselben, wenn alle Werte gleich sind: dann gibt es nichts, was vermischt werden könnte.
//    Ohne diesen Fall verdoppelte jeder erneute Import derselben Datei ihre gleichnamigen Zeilen.
// Alles andere bleibt getrennt: lieber einmal doppelt als einmal vermischt. Wann zwei Werte gleich sind: `same-value.ts`.
import { exactTitle, groupBy, isNameless, plainTitle } from "./row-titles.js";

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
  /** Nennen zwei verschieden geschriebene Titel dieselbe Zeile (`sameHeading`)? Gefragt wird nur, was einmalig ist. */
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
    if (allA.length === 1 && allB.length === 1 && !isNameless(title)) { if (possible(a[0]!, b[0]!) && !rule.contradicts(a[0]!, b[0]!)) take(a[0]!, b[0]!, "title"); continue; }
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
      if (a === undefined || isNameless(rule.titleA(a)) || more !== undefined || moreB !== undefined || b === undefined || !openA.has(a) || !openB.has(b)) continue;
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
