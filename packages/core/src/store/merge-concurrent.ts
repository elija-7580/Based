// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei Geräte haben denselben Block geändert, ohne voneinander zu wissen. Anders als `mergeBlockEdit` (zwei Fenster,
// bei einem Widerspruch entscheidet ein Mensch) gibt es hier immer ein Ergebnis: Beim Abgleich ist niemand da, den man
// fragen könnte. Am Text bleibt, was beide geschrieben haben, auch an derselben Stelle (wie beim Echtzeit-Text). Zellen
// mit mehreren Einträgen gelten je Eintrag, Termine je Feld und Tag; in jedem anderen Feld gilt bei einem Widerspruch wie
// bisher die spätere Änderung. Rein, ohne Store.
import { isAtomic, MARK_KEYS, normalize, PLAIN, runsOf, sameMarks, toRichText, type Marks, type Run } from "../interop/runs.js";
import { compareStamps, ZERO_STAMP, type Stamp } from "../hlc.js";
import type { RichText, WireRecord } from "../model/records.js";
import { canonicalStringify } from "../json.js";
import { derivedID } from "../interop/importids.js";
import { mergeBlockEdit } from "./merge-edit.js";
import { fields, isFields, later, list, own, type Fields, type Merge } from "./merge-lists.js";

const equal = (a: unknown, b: unknown): boolean =>
  a === b || (typeof a === "object" && typeof b === "object" && a !== null && b !== null && canonicalStringify(a) === canonicalStringify(b));

/** Emoji aus mehreren Zeichen (Hautton, Familie, Flagge): zerlegt stünde nach zwei Änderungen ein halbes da. */
const JOINED = /\u200d|\ufe0f|\p{Emoji_Modifier}|\p{Regional_Indicator}/u;
const graphemes = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("en", { granularity: "grapheme" }) : undefined;
const chars = (t: string) => (graphemes && JOINED.test(t) ? Array.from(graphemes.segment(t), (s) => s.segment) : Array.from(t));
/** Ein Zeichen; Erwähnungen und Formeln bleiben ganz. */
const units = (t: RichText | undefined): Run[] => runsOf(t).flatMap((r) => (isAtomic(r) ? [r] : chars(r.t).map((c) => ({ ...r, t: c }))));
/** Gleicher Inhalt, die Formatierung zählt nicht (sie wird eigens zusammengeführt). */
const sameText = (a: Run, b: Run) => a.t === b.t && a.eq === b.eq && equal(a.mention, b.mention);
const sameTexts = (a: readonly Run[], b: readonly Run[]) => a.length === b.length && a.every((u, i) => sameText(u, b[i]!));
const plainOf = (u: readonly Run[]) => u.map((r) => r.t).join("");
/** Zum Vergleichen: Zwei Erwähnungen mit gleichem Namen können verschiedene Seiten meinen. */
const contentOf = (u: readonly Run[]) => u.map((r) => (isAtomic(r) ? "\ue000" + canonicalStringify([r.t, r.eq ?? null, r.mention ?? null]) + "\ue001" : r.t)).join("");

// Feste Sprache: Auf jedem Gerät sollen dieselben Stücke herauskommen
const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("en", { granularity: "word" }) : undefined;

/** Wörter, Leerzeichen, Satzzeichen, Emoji: die Stücke, an denen beide Texte ausgerichtet werden. */
function words(all: readonly Run[]): Run[][] {
  const out: Run[][] = [];
  for (let i = 0; i < all.length; ) {
    if (isAtomic(all[i]!)) {
      out.push([all[i++]!]);
      continue;
    }
    let end = i;
    while (end < all.length && !isAtomic(all[end]!)) end++;
    const text = plainOf(all.slice(i, end));
    const parts = segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : text.match(/[\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]/gu) ?? [];
    // Chinesische Zeichen einzeln: Wo ein Wort aufhört, hängt dort vom Nachbarn ab, und dann passte nichts mehr zusammen
    let want = 0, have = 0;
    for (const part of parts.flatMap((p) => p.match(/\p{Script=Han}\p{M}*|[^\p{Script=Han}]+/gu) ?? [p])) {
      want += part.length;
      const from = i;
      while (i < end && have < want) have += all[i++]!.t.length;
      if (i > from) out.push(all.slice(from, i));
    }
  }
  return out;
}

/** Größer rechnet der genaue Vergleich nicht: dann halten Stücke, die auf beiden Seiten nur einmal vorkommen, die Texte zusammen. */
const MAX_CELLS = 1_000_000;

/** Gemeinsame Einzelstücke in gleicher Reihenfolge (längste aufsteigende Folge) als Paare `[base, next]`. */
function anchors(base: readonly Run[][], next: readonly Run[][]): [number, number][] {
  const once = (list: readonly Run[][]) => {
    const at = new Map<string, number>();
    list.forEach((piece, i) => {
      const key = plainOf(piece);
      at.set(key, at.has(key) ? -1 : i);
    });
    return at;
  };
  const inNext = once(next);
  const pairs: [number, number][] = [];
  for (const [key, i] of once(base)) {
    const j = inNext.get(key) ?? -1;
    if (i >= 0 && j >= 0 && sameTexts(base[i]!, next[j]!)) pairs.push([i, j]);
  }
  const ends: number[] = [], before: number[] = [];
  pairs.forEach(([, j], n) => {
    let lo = 0, hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[ends[mid]!]![1] < j) lo = mid + 1;
      else hi = mid;
    }
    before[n] = lo > 0 ? ends[lo - 1]! : -1;
    ends[lo] = n;
  });
  const out: [number, number][] = [];
  for (let n = ends.at(-1) ?? -1; n >= 0; n = before[n]!) out.push(pairs[n]!);
  return out.reverse();
}

/** So viele Unterschiede sucht `fewEdits`, bevor es aufgibt (Speicher wächst mit dem Quadrat). */
const MAX_EDITS = 1000;

/** Myers' Vergleich für lange Texte mit wenigen Änderungen: gemeinsame Stücke als Paare `[base, next]`. */
function fewEdits(base: readonly Run[][], next: readonly Run[][]): [number, number][] {
  const n = base.length, m = next.length, most = Math.min(n + m, MAX_EDITS);
  const far = new Int32Array(2 * most + 3), mid = most + 1, steps: Int32Array[] = [];
  for (let d = 0; d <= most; d++) {
    steps.push(far.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && far[mid + k - 1]! < far[mid + k + 1]!) ? far[mid + k + 1]! : far[mid + k - 1]! + 1;
      while (x < n && x - k < m && sameTexts(base[x]!, next[x - k]!)) x++;
      far[mid + k] = x;
      if (x < n || x - k < m) continue;
      const out: [number, number][] = [];
      let i = n, j = m;
      for (let e = d; e >= 0; e--) {
        // Der Stand vor Runde `e`: von welcher Diagonale kam der Weg?
        const at = steps[e]!, q = i - j, up = q === -e || (q !== e && at[q + e]! < at[q + e + 2]!);
        const from = up ? q + 1 : q - 1, x0 = e === 0 ? 0 : at[from + e + 1]!, y0 = e === 0 ? 0 : x0 - from;
        while (i > x0 && j > y0) out.push([--i, --j]);
        i = x0;
        j = y0;
      }
      out.reverse();
      return out;
    }
  }
  return [];
}

const sameEdge = (a: Run | undefined, b: Run | undefined) => a !== undefined && b !== undefined && sameText(a, b);

/** Woran sich zwei Texte ausrichten: lieber an einem Wort als an einem Leerzeichen. */
const weightOf = (piece: readonly Run[]) => (piece.every((u) => /^\s*$/u.test(u.t)) ? 1 : 2 + 2 * piece.length);

/** Zu jedem Stück von `base` das entsprechende in `next`, sonst -1. */
function align(base: readonly Run[][], next: readonly Run[][]): Int32Array {
  const out = new Int32Array(base.length).fill(-1);
  const part = (from: number, start: number, end: number, stop: number) => {
    let i0 = from, j0 = start, a = end, b = stop;
    while (i0 < a && j0 < b && sameTexts(base[i0]!, next[j0]!)) out[i0++] = j0++;
    while (a > i0 && b > j0 && sameTexts(base[a - 1]!, next[b - 1]!)) out[--a] = --b;
    const n = a - i0, m = b - j0;
    if (n === 0 || m === 0) return;
    const w = m + 1;
    if ((n + 1) * w > MAX_CELLS) {
      const left = base.slice(i0, a), right = next.slice(j0, b), once = anchors(left, right);
      const fixed = once.length > 0 ? once : fewEdits(left, right);
      if (fixed.length === 0) return;
      let i = i0, j = j0;
      for (const [x, y] of fixed) {
        part(i, j, i0 + x, j0 + y);
        out[i0 + x] = j0 + y;
        i = i0 + x + 1;
        j = j0 + y + 1;
      }
      part(i, j, a, b);
      return;
    }
    const best = new Uint32Array((n + 1) * w), weights = Array.from({ length: n }, (_, i) => 4 * weightOf(base[i0 + i]!));
    // Kommt ein Wort mehrmals vor, zählt das mit denselben Nachbarn
    const near = (i: number, j: number) => (sameEdge(base[i - 1]?.at(-1), next[j - 1]?.at(-1)) ? 1 : 0) + (sameEdge(base[i + 1]?.[0], next[j + 1]?.[0]) ? 1 : 0);
    const match = (i: number, j: number) => (sameTexts(base[i0 + i]!, next[j0 + j]!) ? best[(i + 1) * w + j + 1]! + weights[i]! + near(i0 + i, j0 + j) : 0);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        best[i * w + j] = Math.max(match(i, j), best[(i + 1) * w + j]!, best[i * w + j + 1]!);
      }
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (match(i, j) === best[i * w + j]! && best[i * w + j]! > 0) out[i0 + i++] = j0 + j++;
      else if (best[(i + 1) * w + j]! >= best[i * w + j + 1]!) i++;
      else j++;
    }
  };
  part(0, 0, base.length, next.length);
  return out;
}

/** Zu jeder Texteinheit aus `base` der Index in `next` (sonst -1).
 * Der Editor trennt selbst in Codepoints und Atome. Markierungen werden erst nach dem Abgleich verglichen. */
export function alignTextUnits(base: readonly Run[], next: readonly Run[]): Int32Array {
  return align(base.map((u) => [u]), next.map((u) => [u]));
}

const WORD = /[\p{L}\p{N}]/u;

/** Steht `part` in `all`, als Anfang oder als ganze Wörter? Ein „a“ in „banana“ zählt nicht. */
function contains(all: string, part: string): boolean {
  if (all.startsWith(part)) return true;
  const inWord = (at: number) => at > 0 && at < all.length && WORD.test(all[at - 1]!) && WORD.test(all[at]!);
  for (let at = all.indexOf(part); at >= 0; at = all.indexOf(part, at + 1)) if (!inWord(at) && !inWord(at + part.length)) return true;
  return false;
}

/** Steht vom alten Text noch das meiste da, oder wurde nur gelöscht? Dann ist es noch das alte Wort. */
const keptOf = (b: readonly Run[], next: readonly Run[]) => {
  const kept = align(b.map((u) => [u]), next.map((u) => [u])).filter((i) => i >= 0).length;
  return kept > 0 && (kept >= b.length * 0.5 || kept === next.length);
};

/** Die gemeinsamen Wörter zweier Einfügungen, wenn es mindestens drei sind und mehr als die Hälfte der kürzeren. */
function sharedWords(o: readonly Run[], t: readonly Run[]): Run[][] | undefined {
  const ours = words(o), theirs = words(t), at = align(ours, theirs);
  const count = (pieces: readonly Run[][]) => pieces.filter((p) => weightOf(p) > 1 && WORD.test(plainOf(p))).length;
  const same = ours.filter((_, i) => at[i]! >= 0), n = count(same);
  return n >= 3 && n * 2 > Math.min(count(ours), count(theirs)) ? same : undefined;
}

/** Eine Stelle, die beide geändert haben: zeichenweise, soweit es geht; sonst steht beides da, erst `theirs`. */
function mergeSpot(b: readonly Run[], o: readonly Run[], t: readonly Run[], deep: boolean): Run[] {
  // Die eine Seite hat das Wort nur formatiert: Das gilt weiter für die Zeichen, die die andere stehen ließ
  const formatted = (same: readonly Run[], next: readonly Run[]) => deep && same.some((u, i) => !sameMarks(u.m, b[i]!.m)) && keptOf(b, next) && keptOf(next, b);
  if (sameTexts(o, b)) return formatted(o, t) ? mergePieces(b.map((u) => [u]), o.map((u) => [u]), t.map((u) => [u]), false) : [...t];
  if (sameTexts(t, b)) return formatted(t, o) ? mergePieces(b.map((u) => [u]), o.map((u) => [u]), t.map((u) => [u]), false) : [...o];
  if (sameTexts(o, t)) return [...o];
  const splice = (next: readonly Run[]) => {
    let from = 0, end = 0;
    while (from < b.length && from < next.length && sameText(b[from]!, next[from]!)) from++;
    while (end < b.length - from && end < next.length - from && sameText(b[b.length - 1 - end]!, next[next.length - 1 - end]!)) end++;
    return { from, to: b.length - end, insert: next.slice(from, next.length - end) };
  };
  const x = splice(o), y = splice(t);
  if (x.from !== y.from || x.to !== y.to) {
    const [p, q] = y.to <= x.from ? [y, x] : x.to <= y.from ? [x, y] : [];
    if (p && q) return [...b.slice(0, p.from), ...p.insert, ...b.slice(p.to, q.from), ...q.insert, ...b.slice(q.to)];
  }
  // Mehrere Änderungen im selben Wort: zeichenweise, solange beide noch das alte Wort sind. Sonst stünde Text, den
  // keiner angefasst hat, zweimal da.
  if (deep && keptOf(b, o) && keptOf(b, t)) return mergePieces(b.map((u) => [u]), o.map((u) => [u]), t.map((u) => [u]), false);
  // Beide haben dort fast denselben Text eingefügt: Es ist derselbe, den nur der gemeinsame Stand noch nicht kannte.
  const shared = deep ? sharedWords(x.insert, y.insert) : undefined;
  if (shared) return [...b.slice(0, Math.min(x.from, y.from)), ...mergePieces(shared, words(x.insert), words(y.insert), true), ...b.slice(Math.max(x.to, y.to))];
  const ours = contentOf(x.insert), theirs = contentOf(y.insert), head = x.insert[0];
  // Steckt das eine schon im anderen (es hatte die Änderung doch gesehen), steht es nicht zweimal da.
  const both = contains(theirs, ours) ? y.insert
    : contains(ours, theirs) ? x.insert
      : [...y.insert, ...(head && x.to > x.from && WORD.test(y.insert.at(-1)?.t.at(-1) ?? "") && WORD.test(head.t[0]!) ? [{ t: " ", m: isAtomic(head) ? PLAIN : head.m }] : []), ...x.insert];
  return [...b.slice(0, Math.min(x.from, y.from)), ...both, ...b.slice(Math.max(x.to, y.to))];
}

/** Ein Leerzeichen allein hält nichts zusammen: Es zählt nur neben einem Stück, das auch an seinem Platz blieb. */
function held(base: readonly Run[][], at: Int32Array): Int32Array {
  return at.map((j, i) => {
    if (j < 0 || weightOf(base[i]!) > 1) return j;
    const before = i > 0 && j > 0 && at[i - 1] === j - 1, after = i + 1 < at.length && at[i + 1] === j + 1;
    return before || after ? j : -1;
  });
}

/** Fett hier, kursiv dort: beides. Nur dieselbe Eigenschaft auf beiden Seiten widerspricht sich. */
function mergeMarks(b: Marks, o: Marks, t: Marks): Marks {
  if (sameMarks(o, b)) return t;
  if (sameMarks(t, b)) return o;
  const out: Record<string, unknown> = {};
  for (const k of MARK_KEYS) {
    const v = (o[k] || undefined) === (b[k] || undefined) ? t[k] : o[k];
    if (v) out[k] = v;
  }
  return out as Marks;
}

function mergePieces(b: readonly Run[][], o: readonly Run[][], t: readonly Run[][], deep: boolean): Run[] {
  const inOurs = held(b, align(b, o)), inTheirs = held(b, align(b, t));
  const out: Run[] = [];
  let i = 0, j = 0, k = 0;
  const spot = (bi: number, oi: number, ti: number) => {
    if (i < bi || j < oi || k < ti) for (const u of mergeSpot(b.slice(i, bi).flat(), o.slice(j, oi).flat(), t.slice(k, ti).flat(), deep)) out.push(u);
  };
  for (let n = 0; n < b.length; n++) {
    const oi = inOurs[n]!, ti = inTheirs[n]!;
    if (oi < 0 || ti < 0) continue;
    spot(n, oi, ti);
    b[n]!.forEach((u, c) => out.push({ ...o[oi]![c]!, m: mergeMarks(u.m, o[oi]![c]!.m, t[ti]![c]!.m) }));
    i = n + 1;
    j = oi + 1;
    k = ti + 1;
  }
  spot(b.length, o.length, t.length);
  return out;
}

/** Beide Änderungen am Text. Es geht nichts verloren, was eine Seite hinzugefügt hat. */
export function mergeConcurrentText(base: RichText | undefined, ours: RichText | undefined, theirs: RichText | undefined): RichText {
  return toRichText(normalize(mergePieces(words(units(base)), words(units(ours)), words(units(theirs)), true)));
}

const sameUnit = (a: Run | undefined, b: Run | undefined) => a !== undefined && b !== undefined && sameText(a, b) && sameMarks(a.m, b.m);

/**
 * Eine Stelle, die beide geändert haben, allein nach der Lage: Beide Einfügungen bleiben, auch nebeneinander und wenn sie
 * gleich lauten. `undefined`, wenn beide dieselben Zeichen verschieden geändert oder ersetzt haben.
 */
function joinSpot(b: readonly Run[], o: readonly Run[], t: readonly Run[]): readonly Run[] | undefined {
  const splice = (next: readonly Run[]) => {
    let from = 0, end = 0;
    while (from < b.length && sameUnit(b[from], next[from])) from++;
    while (end < b.length - from && end < next.length - from && sameUnit(b[b.length - 1 - end], next[next.length - 1 - end])) end++;
    return { from, to: b.length - end, insert: next.slice(from, next.length - end) };
  };
  // Beide haben dasselbe gelöscht oder gleich formatiert
  if (o.length === t.length && o.every((u, i) => sameUnit(u, t[i])) && (sameTexts(o, b) || splice(o).insert.length === 0)) return o;
  const x = splice(o), y = splice(t), [p, q] = y.to <= x.from ? [y, x] : x.to <= y.from ? [x, y] : [];
  return p && q && [...b.slice(0, p.from), ...p.insert, ...b.slice(p.to, q.from), ...q.insert, ...b.slice(q.to)];
}

/**
 * Führt Änderungen an beliebig vielen Stellen zusammen, aber nur, wenn sie sich nirgends überschneiden; sonst `undefined`.
 * Anders als `mergeConcurrentText` rät es nicht, ob ähnlicher Text derselbe ist: Kein Zeichen einer Seite fällt weg.
 */
export function mergeSeparateText(base: RichText | undefined, ours: RichText | undefined, theirs: RichText | undefined): RichText | undefined {
  const b = words(units(base)), o = words(units(ours)), t = words(units(theirs));
  const inOurs = held(b, align(b, o)), inTheirs = held(b, align(b, t)), out: Run[] = [];
  let i = 0, j = 0, k = 0;
  for (let n = 0; n <= b.length; n++) {
    const last = n === b.length, oi = last ? o.length : inOurs[n]!, ti = last ? t.length : inTheirs[n]!;
    if (oi < 0 || ti < 0) continue;
    const before = joinSpot(b.slice(i, n).flat(), o.slice(j, oi).flat(), t.slice(k, ti).flat());
    const word = last ? [] : joinSpot(b[n]!, o[oi]!, t[ti]!);
    if (!before || !word) return undefined;
    for (const u of before) out.push(u);
    for (const u of word) out.push(u);
    [i, j, k] = [n + 1, oi + 1, ti + 1];
  }
  return toRichText(normalize(out));
}

/** Wie `mergeBlockEdit`, der Text aber Stelle für Stelle (`mergeSeparateText`): für zwei offene Fenster, die im selben Absatz schreiben (#1033). */
export function mergeSeparateBlock(base: WireRecord, ours: WireRecord, theirs: WireRecord, single?: (propertyID: string) => boolean): WireRecord | undefined {
  if (base.kind !== "block" || ours.kind !== "block" || theirs.kind !== "block") return undefined;
  const text = mergeSeparateText(base.data.text, ours.data.text, theirs.data.text);
  if (text === undefined) return undefined;
  const textless = (r: typeof base) => { const { text: _, ...data } = r.data; return { kind: "block", data } as WireRecord; };
  const rest = mergeBlockEdit(textless(base), textless(ours), textless(theirs), single);
  return rest && ({ kind: "block", data: { ...rest.data, text } } as WireRecord);
}

/** Bis zu so vielen Zeichen vergleicht `textDistance` genau, darüber wortweise. */
const EXACT_DISTANCE = 600;

/** Wie viele Zeichen `next` gegenüber `base` hinzugefügt und gelöscht hat: Welcher Stand liegt näher? */
export function textDistance(base: RichText | undefined, next: RichText | undefined): number {
  const x = units(base), y = units(next), split = x.length + y.length <= 2 * EXACT_DISTANCE ? (u: readonly Run[]) => u.map((r) => [r]) : words;
  const b = split(x), n = split(y);
  const size = (pieces: readonly Run[][]) => pieces.reduce((sum, p) => sum + p.length, 0);
  const same = align(b, n).reduce((sum, at, i) => sum + (at >= 0 ? b[i]!.length : 0), 0);
  return size(b) + size(n) - 2 * same;
}

/**
 * Vom Stand `sent`, der vielleicht nur zum Teil ankam: was schon in `known` stand oder in `theirs` steht. Wer mit dem
 * Rest als gemeinsamem Stand zusammenführte, hielte nie Angekommenes für dort gelöscht. `whole`: nur ganze Wörter.
 */
export function arrivedText(known: RichText | undefined, sent: RichText | undefined, theirs: RichText | undefined, whole = false): RichText {
  const x = units(sent), k = units(known), t = units(theirs), split = !whole && x.length + Math.max(k.length, t.length) <= 2 * EXACT_DISTANCE ? (u: readonly Run[]) => u.map((r) => [r]) : words;
  const pieces = split(x), inKnown = align(pieces, split(k)), inTheirs = align(pieces, split(t));
  return toRichText(normalize(pieces.filter((_, i) => inKnown[i]! >= 0 || inTheirs[i]! >= 0).flat()));
}

/** Die Stelle im Baum: Elternteil und Sortierschlüssel gehören zusammen. */
const PLACE = ["parent", "sk"] as const;
const OWN = new Set(["stamp", "updatedAt", "updatedBy", ...PLACE]);

/** Je Feld; `clash`: Beide Seiten haben es verschieden geändert. */
function mergeFields(base: Fields, ours: Fields, theirs: Fields, clash: (key: string, base: unknown, ours: unknown, theirs: unknown) => unknown): Fields {
  const out: Fields = {};
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    const b = own(base, key), o = own(ours, key), t = own(theirs, key);
    const v = equal(o, t) || equal(t, b) ? o : equal(o, b) ? t : clash(key, b, o, t);
    // Nicht `out[key] =`: Eine Spalte darf auch „__proto__“ heißen
    if (v !== undefined) Object.defineProperty(out, key, { value: v, writable: true, enumerable: true, configurable: true });
  }
  return out;
}

/** Zellen mit mehreren Einträgen und woran man einen Eintrag wiedererkennt. */
const SEVERAL: Readonly<Record<string, (entry: unknown) => unknown>> = {
  multiSelect: (id) => id,
  person: (id) => id,
  relation: (id) => id,
  files: (f) => (isFields(f) ? (isFields(f.asset) ? f.asset.id : undefined) ?? f.url ?? f.name : undefined),
};
/** Die Einträge einer Zelle mit Kennung; derselbe ein zweites Mal ist ein eigener. `undefined`: keine solche Zelle. */
function cellEntries(v: unknown, kind: string): { id: string; entry: unknown }[] | undefined {
  const all = isFields(v) && isFields(v[kind]) ? (v[kind] as Fields)._0 : undefined;
  if (!Array.isArray(all)) return undefined;
  const seen = new Map<string, number>();
  const out = all.map((entry) => {
    const key = SEVERAL[kind]!(entry), n = typeof key === "string" ? (seen.get(key) ?? 0) + 1 : 0;
    if (typeof key === "string") seen.set(key, n);
    return { id: typeof key === "string" ? `${n} ${key}` : "", entry };
  });
  return out.every((e) => e.id) ? out : undefined;
}

/** Zelle mit mehreren Einträgen (Tags, Personen, Dateien, Relation): je Eintrag, sonst die spätere ganz. */
const cell: Merge = (base, ours, theirs, mine) => {
  const last = mine ? ours : theirs, some = ours ?? theirs;
  const kind = Object.keys(SEVERAL).find((k) => isFields(some) && Object.hasOwn(some, k));
  if (!kind) return last;
  // Fehlt der Wert auf einer Seite, hat sie die Zelle geleert
  const [o, t] = [ours, theirs].map((v) => (v === undefined ? [] : cellEntries(v, kind)));
  if (!o || !t) return last;
  const both = list()(cellEntries(base, kind) ?? [], o, t, mine) as { entry: unknown }[];
  if (both.length === 0 && (ours === undefined || theirs === undefined)) return undefined;
  const from = (last ?? some) as Fields;
  return { ...from, [kind]: { ...(from[kind] as Fields), _0: both.map((e) => e.entry) } };
};

const WHEN = ["startMs", "endMs", "allDay", "zone", "day", "endDay"] as const;
const part = (x: unknown, keys: readonly string[]): Fields => Object.fromEntries(keys.flatMap((k) => (isFields(x) && own(x, k) !== undefined ? [[k, x[k]]] : [])));
const swap = (x: Fields, keys: readonly string[], from: Fields): Fields => ({ ...Object.fromEntries(Object.entries(x).filter(([k]) => !keys.includes(k))), ...part(from, keys) });

/** Termin oder einzelner Tag einer Serie: je Feld; Beginn, Ende und Zone gehören zusammen. */
const dated = (how: Readonly<Record<string, Merge>> = {}): Merge => (base, ours, theirs, mine) => {
  if (!isFields(ours) || !isFields(theirs)) return mine ? ours : theirs;
  const b = part(base, WHEN), o = part(ours, WHEN), t = part(theirs, WHEN);
  return swap(fields(how)(base, ours, theirs, mine) as Fields, WHEN, equal(o, b) ? t : equal(t, b) || mine ? o : t);
};

/** Der Kalendertag, an dem der Termin beginnt, in seiner eigenen Zone (nie der des Geräts). */
function firstDay(e: Fields): string {
  if (e.allDay && typeof e.day === "string") return e.day;
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: typeof e.zone === "string" ? e.zone : "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(e.startMs as number));
  } catch { return ""; }
}
/** Passt der erste Tag noch zur Wiederholung? Sonst verschwände die ganze Serie oder finge an einem Tag ohne Termin an. */
function repeats(e: Fields): boolean {
  if (!isFields(e.recurrence)) return true;
  const { until, weekdays } = e.recurrence, day = firstDay(e);
  return (typeof until !== "string" || day <= until) && (!Array.isArray(weekdays) || weekdays.includes(new Date(day + "T00:00:00Z").getUTCDay()));
}

/** Beginn und Länge, wie sie auf der Uhr in der Zone des Termins stehen: Beginn ohne den Tag. `undefined`: nicht zu sagen. */
function clock(e: Fields, date: string): string | undefined {
  try {
    if (e.allDay) return e.day === date && typeof e.endDay === "string" ? `day ${(Date.parse(e.endDay) - Date.parse(date)) / 86_400_000}` : undefined;
    if (firstDay(e) !== date) return undefined;
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: typeof e.zone === "string" ? e.zone : "UTC", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(e.startMs as number));
    return `${time} ${(e.endMs as number) - (e.startMs as number)}`;
  } catch { return undefined; }
}

/**
 * Ein Tag, den bis jetzt niemand einzeln geändert hatte: Beide gingen von dem aus, was die Serie für ihn sagt. Ohne das
 * sähe jedes Feld auf beiden Seiten geändert aus, denn ein geänderter Tag trägt immer alle Felder.
 */
function dayOf(series: unknown, date: string, ours: unknown, theirs: unknown): Fields | undefined {
  if (!isFields(series) || !isFields(series.recurrence)) return undefined;
  const { v: _v, revision: _r, recurrence: _w, exceptions: _e, outside: _o, ...rest } = series;
  const usual = clock(series, firstDay(series)), kept = [ours, theirs].find((x) => isFields(x) && usual !== undefined && clock(x, date) === usual);
  return swap({ taskID: "", location: "", notes: "", url: "", free: false, ...rest }, WHEN, (kept ?? {}) as Fields);
}

/** Je Tag; denselben Tag haben beide geändert: dort je Feld, abgesagt oder geändert nach dem Späteren. */
const days = (series: unknown): Merge => (base, ours, theirs, mine) => {
  if (![ours, theirs].every((x) => x === undefined || isFields(x))) return mine ? ours : theirs;
  return mergeFields(isFields(base) ? base : {}, (ours ?? {}) as Fields, (theirs ?? {}) as Fields, (date, before, ...sides) => dated()(before === undefined ? dayOf(series, date, ...sides) : before, ...sides, mine));
};

/**
 * Termin (`props.calendarEvent`, packages/brain/src/calendar/workspace.ts): Änderungen einzelner Tage gelten je Tag, alles
 * andere je Feld. Steckt mehr darin, als eine Seite kannte, bekommt er eine eigene Revision, auf jedem Gerät dieselbe:
 * Ein noch offener Editor darf die andere Änderung nicht zurücknehmen.
 */
const event: Merge = (base, ours, theirs, mine) => {
  if (!isFields(ours) || !isFields(theirs) || ours.v !== 1 || theirs.v !== 1) return mine ? ours : theirs;
  let out = dated({ exceptions: days(base) })(base, ours, theirs, mine) as Fields;
  if (!repeats(out)) out = swap(out, [...WHEN, "recurrence"], mine ? ours : theirs);
  const known = [mine ? ours : theirs, mine ? theirs : ours].find((side) => equal({ ...side, revision: 0 }, { ...out, revision: 0 }));
  const revision = known ? known.revision : derivedID("event-merge", ...[String(ours.revision), String(theirs.revision)].sort());
  return { ...out, revision };
};

/**
 * Ein Block, den `ours` und `theirs` unabhängig voneinander von `base` aus geändert haben. Stempel und Zeit sind die
 * des späteren Stands; wer das Ergebnis speichert, stempelt neu. `single`: Relationen, die nur auf eine Seite zeigen
 * dürfen; dort gilt die spätere.
 */
export function mergeConcurrentBlock(base: WireRecord, ours: WireRecord, theirs: WireRecord, single?: (propertyID: string) => boolean): WireRecord | undefined {
  if (base.kind !== "block" || ours.kind !== "block" || theirs.kind !== "block") return undefined;
  const b = base.data as unknown as Fields, o = ours.data as unknown as Fields, t = theirs.data as unknown as Fields;
  const mine = compareStamps((ours.data.stamp as Stamp | undefined) ?? ZERO_STAMP, (theirs.data.stamp as Stamp | undefined) ?? ZERO_STAMP) > 0, last = mine ? o : t;
  const inside: Record<string, (key: string) => Merge> = {
    props: (key) => (key === "calendarEvent" ? event : later),
    // Die Werte einer Datenbankzeile, je Spalte
    values: (key) => (single?.(key) ? later : cell),
  };
  const out = mergeFields(b, o, t, (field, x, y, z) => {
    if (!Object.hasOwn(inside, field) || ![y, z].every((v) => v === undefined || isFields(v))) return mine ? y : z;
    // Fehlt das Feld auf einer Seite, hat sie den letzten Eintrag darin gelöscht
    const both = mergeFields(isFields(x) ? x : {}, (y ?? {}) as Fields, (z ?? {}) as Fields, (key, ...sides) => inside[field]!(key)(...sides, mine));
    return Object.keys(both).length > 0 ? both : undefined;
  });
  // Der Text eines Termins ist sein Titel noch einmal
  const title = (x: Fields) => (x.type === "calendarEvent" && isFields(x.props) && isFields(x.props.calendarEvent) ? x.props.calendarEvent.title : undefined);
  if ([o, t].every((x) => typeof x.text === "string" && x.text === title(x)) && title(out)) out.text = title(out);
  else if (!equal(o.text, t.text) && !equal(o.text, b.text) && !equal(t.text, b.text)) {
    const text = mergeConcurrentText(base.data.text, ours.data.text, theirs.data.text);
    if (text.length > 0) out.text = text;
    else delete out.text;
  }
  const place = PLACE.every((key) => equal(o[key], b[key])) ? t : PLACE.every((key) => equal(t[key], b[key])) ? o : last;
  for (const key of OWN) {
    const v = (key === "parent" || key === "sk" ? place : last)[key];
    if (v === undefined) delete out[key];
    else out[key] = v;
  }
  return { kind: "block", data: out } as unknown as WireRecord;
}
