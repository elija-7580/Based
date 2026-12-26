// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei Geräte haben denselben Block geändert, ohne voneinander zu wissen. Anders als `mergeBlockEdit` (zwei Fenster,
// bei einem Widerspruch entscheidet ein Mensch) gibt es hier immer ein Ergebnis: Beim Abgleich ist niemand da, den man
// fragen könnte. Am Text bleibt, was beide geschrieben haben, auch an derselben Stelle (wie beim Echtzeit-Text); in
// jedem anderen Feld gilt bei einem Widerspruch wie bisher die spätere Änderung. Rein, ohne Store.
import { isAtomic, normalize, runsOf, sameMarks, toRichText, type Run } from "../interop/runs.js";
import { compareStamps, ZERO_STAMP, type Stamp } from "../hlc.js";
import type { RichText, WireRecord } from "../model/records.js";
import { canonicalStringify } from "../json.js";

type Fields = Record<string, unknown>;
const equal = (a: unknown, b: unknown): boolean =>
  a === b || (typeof a === "object" && typeof b === "object" && a !== null && b !== null && canonicalStringify(a) === canonicalStringify(b));

/** Ein Zeichen; Erwähnungen und Formeln bleiben ganz. */
const units = (t: RichText | undefined): Run[] => runsOf(t).flatMap((r) => (isAtomic(r) ? [r] : Array.from(r.t, (c) => ({ ...r, t: c }))));
/** Gleicher Inhalt, die Formatierung zählt nicht (sie wird eigens zusammengeführt). */
const sameText = (a: Run, b: Run) => a.t === b.t && a.eq === b.eq && equal(a.mention, b.mention);
const sameTexts = (a: readonly Run[], b: readonly Run[]) => a.length === b.length && a.every((u, i) => sameText(u, b[i]!));
const plainOf = (u: readonly Run[]) => u.map((r) => r.t).join("");

const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "word" }) : undefined;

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
    for (const part of segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : text.match(/[\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]/gu) ?? []) {
      const n = Array.from(part).length;
      out.push(all.slice(i, i + n));
      i += n;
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
  for (let n = ends.at(-1) ?? -1; n >= 0; n = before[n]!) out.unshift(pairs[n]!);
  return out;
}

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
      const fixed = anchors(base.slice(i0, a), next.slice(j0, b));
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
    const best = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        best[i * w + j] = sameTexts(base[i0 + i]!, next[j0 + j]!) ? best[(i + 1) * w + j + 1]! + 1 : Math.max(best[(i + 1) * w + j]!, best[i * w + j + 1]!);
      }
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (sameTexts(base[i0 + i]!, next[j0 + j]!)) out[i0 + i++] = j0 + j++;
      else if (best[(i + 1) * w + j]! >= best[i * w + j + 1]!) i++;
      else j++;
    }
  };
  part(0, 0, base.length, next.length);
  return out;
}

const WORD = /[\p{L}\p{N}]/u;

/** Eine Stelle, die beide geändert haben: zeichenweise, soweit es geht; sonst steht beides da, erst `theirs`. */
function mergeSpot(b: readonly Run[], o: readonly Run[], t: readonly Run[]): Run[] {
  if (sameTexts(o, b)) return [...t];
  if (sameTexts(t, b) || sameTexts(o, t)) return [...o];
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
  const ours = plainOf(x.insert), theirs = plainOf(y.insert);
  // Steckt das eine schon im anderen (es hatte die Änderung doch gesehen), steht es nicht zweimal da.
  const both = theirs.includes(ours) ? y.insert
    : ours.includes(theirs) ? x.insert
      : [...y.insert, ...(WORD.test(theirs.at(-1)!) && WORD.test(ours[0]!) && x.to > x.from ? [{ ...x.insert[0]!, t: " " }] : []), ...x.insert];
  return [...b.slice(0, Math.min(x.from, y.from)), ...both, ...b.slice(Math.max(x.to, y.to))];
}

/** Beide Änderungen am Text. Es geht nichts verloren, was eine Seite hinzugefügt hat. */
export function mergeConcurrentText(base: RichText | undefined, ours: RichText | undefined, theirs: RichText | undefined): RichText {
  const b = words(units(base)), o = words(units(ours)), t = words(units(theirs));
  const inOurs = align(b, o), inTheirs = align(b, t);
  const out: Run[] = [];
  let i = 0, j = 0, k = 0;
  const spot = (bi: number, oi: number, ti: number) => {
    if (i < bi || j < oi || k < ti) out.push(...mergeSpot(b.slice(i, bi).flat(), o.slice(j, oi).flat(), t.slice(k, ti).flat()));
  };
  for (let n = 0; n < b.length; n++) {
    const oi = inOurs[n]!, ti = inTheirs[n]!;
    if (oi < 0 || ti < 0) continue;
    spot(n, oi, ti);
    // Text gleich geblieben: die Formatierung nimmt, wer sie geändert hat
    b[n]!.forEach((u, c) => out.push(sameMarks(o[oi]![c]!.m, u.m) ? t[ti]![c]! : o[oi]![c]!));
    i = n + 1;
    j = oi + 1;
    k = ti + 1;
  }
  spot(b.length, o.length, t.length);
  return toRichText(normalize(out));
}

const isPlainObject = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
/** Die Stelle im Baum: Elternteil und Sortierschlüssel gehören zusammen. */
const PLACE = ["parent", "sk"] as const;
const OWN = new Set(["stamp", "updatedAt", "updatedBy", ...PLACE]);

/** `later`: die Seite, deren Wert bei einem Widerspruch gilt. `deep`: Felder, die selbst Feld für Feld gelten. */
function mergeFields(base: Fields, ours: Fields, theirs: Fields, later: Fields, deep: (key: string) => boolean): Fields {
  const out: Fields = {};
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    const b = base[key], o = ours[key], t = theirs[key];
    let v: unknown;
    if (equal(o, t) || equal(t, b)) v = o;
    else if (equal(o, b)) v = t;
    else if (deep(key) && isPlainObject(o) && isPlainObject(t)) v = mergeFields(isPlainObject(b) ? b : {}, o, t, later === ours ? o : t, () => false);
    else v = later[key];
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/**
 * Ein Block, den `ours` und `theirs` unabhängig voneinander von `base` aus geändert haben. Stempel und Zeit sind die
 * des späteren Stands; wer das Ergebnis speichert, stempelt neu.
 */
export function mergeConcurrentBlock(base: WireRecord, ours: WireRecord, theirs: WireRecord): WireRecord | undefined {
  if (base.kind !== "block" || ours.kind !== "block" || theirs.kind !== "block") return undefined;
  const b = base.data as unknown as Fields, o = ours.data as unknown as Fields, t = theirs.data as unknown as Fields;
  const later = compareStamps((ours.data.stamp as Stamp | undefined) ?? ZERO_STAMP, (theirs.data.stamp as Stamp | undefined) ?? ZERO_STAMP) > 0 ? o : t;
  // `values`: die Werte einer Datenbankzeile, je Spalte
  const out = mergeFields(b, o, t, later, (key) => key === "props" || key === "values");
  if (!equal(o.text, t.text) && !equal(o.text, b.text) && !equal(t.text, b.text)) {
    const text = mergeConcurrentText(base.data.text, ours.data.text, theirs.data.text);
    if (text.length > 0) out.text = text;
    else delete out.text;
  }
  const place = PLACE.every((key) => equal(o[key], b[key])) ? t : PLACE.every((key) => equal(t[key], b[key])) ? o : later;
  for (const key of OWN) {
    const v = (key === "parent" || key === "sk" ? place : later)[key];
    if (v === undefined) delete out[key];
    else out[key] = v;
  }
  return { kind: "block", data: out } as unknown as WireRecord;
}
