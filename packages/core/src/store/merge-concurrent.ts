// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei Geräte haben denselben Block geändert, ohne voneinander zu wissen. Anders als `mergeBlockEdit` (zwei Fenster,
// bei einem Widerspruch entscheidet ein Mensch) gibt es hier immer ein Ergebnis: Beim Abgleich ist niemand da, den man
// fragen könnte. Am Text bleibt, was beide geschrieben haben, auch an derselben Stelle (wie beim Echtzeit-Text); in
// jedem anderen Feld gilt bei einem Widerspruch wie bisher die spätere Änderung. Rein, ohne Store.
import { isAtomic, MARK_KEYS, normalize, PLAIN, runsOf, sameMarks, toRichText, type Marks, type Run } from "../interop/runs.js";
import { compareStamps, ZERO_STAMP, type Stamp } from "../hlc.js";
import type { RichText, WireRecord } from "../model/records.js";
import { canonicalStringify } from "../json.js";
import { derivedID } from "../interop/importids.js";

type Fields = Record<string, unknown>;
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
 * Rest als gemeinsamem Stand zusammenführte, hielte nie Angekommenes für dort gelöscht.
 */
export function arrivedText(known: RichText | undefined, sent: RichText | undefined, theirs: RichText | undefined): RichText {
  const x = units(sent), k = units(known), t = units(theirs), split = x.length + Math.max(k.length, t.length) <= 2 * EXACT_DISTANCE ? (u: readonly Run[]) => u.map((r) => [r]) : words;
  const pieces = split(x), inKnown = align(pieces, split(k)), inTheirs = align(pieces, split(t));
  return toRichText(normalize(pieces.filter((_, i) => inKnown[i]! >= 0 || inTheirs[i]! >= 0).flat()));
}

const isPlainObject = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
/** Die Stelle im Baum: Elternteil und Sortierschlüssel gehören zusammen. */
const PLACE = ["parent", "sk"] as const;
const OWN = new Set(["stamp", "updatedAt", "updatedBy", ...PLACE]);

const own = (x: Fields, key: string): unknown => (Object.hasOwn(x, key) ? x[key] : undefined);

/** `later`: die Seite, deren Wert bei einem Widerspruch gilt. `deep`: Felder, die selbst Feld für Feld gelten. */
function mergeFields(base: Fields, ours: Fields, theirs: Fields, later: Fields, deep: (key: string) => boolean): Fields {
  const out: Fields = {};
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    const b = own(base, key), o = own(ours, key), t = own(theirs, key);
    let v: unknown;
    if (equal(o, t) || equal(t, b)) v = o;
    else if (equal(o, b)) v = t;
    else if (deep(key) && [o, t].every((x) => x === undefined || isPlainObject(x))) {
      // Fehlt das Feld auf einer Seite, hat sie den letzten Eintrag darin gelöscht
      const x = (o ?? {}) as Fields, y = (t ?? {}) as Fields, both = mergeFields(isPlainObject(b) ? b : {}, x, y, later === ours ? x : y, () => false);
      v = Object.keys(both).length > 0 ? both : undefined;
    }
    else v = own(later, key);
    // Nicht `out[key] =`: Eine Spalte darf auch „__proto__“ heißen
    if (v !== undefined) Object.defineProperty(out, key, { value: v, writable: true, enumerable: true, configurable: true });
  }
  return out;
}

/** Wann ein Termin ist: Beginn vom einen und Ende vom anderen Gerät ergäbe eine Zeit, die niemand gewählt hat. */
const EVENT_TIME = ["startMs", "endMs", "allDay", "zone", "day", "endDay", "recurrence"] as const;

/**
 * Ein Termin steht als ein Objekt im Block. Ort hier und Notiz dort geändert: beides bleibt (Astra, 27.12.2026, M223).
 * Die Zeit gilt als Ganzes von einer Seite, geänderte Tage einer Serie je Tag. Kommt etwas heraus, das keine Seite so
 * hatte, bekommt es eine eigene Revision, auf jedem Gerät dieselbe: Ein offener Editor merkt, dass sein Stand alt ist.
 */
function mergeEvent(base: Fields, ours: Fields, theirs: Fields, later: Fields): Fields {
  const out = mergeFields(base, ours, theirs, later, (key) => key === "exceptions");
  const same = (x: Fields) => EVENT_TIME.every((key) => equal(own(x, key), own(base, key)));
  const time = same(ours) ? theirs : same(theirs) ? ours : later;
  for (const key of EVENT_TIME) {
    const v = own(time, key);
    if (v === undefined) delete out[key];
    else out[key] = v;
  }
  delete out.revision;
  const { revision: a, ...x } = ours, { revision: b, ...y } = theirs;
  const revision = equal(out, x) ? a : equal(out, y) ? b : derivedID("event-merge", ...[String(a), String(b)].sort());
  return revision === undefined ? out : { ...out, revision };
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
  const event = (x: Fields) => { const v = isPlainObject(x.props) ? own(x.props, "calendarEvent") : undefined; return isPlainObject(v) ? v : undefined; };
  const [be, oe, te] = [event(b), event(o), event(t)];
  if (own(o, "type") === "calendarEvent" && be && oe && te && !equal(oe, te) && !equal(oe, be) && !equal(te, be)) {
    const both = mergeEvent(be, oe, te, later === o ? oe : te);
    out.props = { ...(out.props as Fields), calendarEvent: both };
    // Der Text ist der Titel noch einmal (Suche, Listen); zeichenweise gemischt stünden dort beide Titel
    if (typeof both.title === "string") out.text = both.title;
  }
  const place = PLACE.every((key) => equal(o[key], b[key])) ? t : PLACE.every((key) => equal(t[key], b[key])) ? o : later;
  for (const key of OWN) {
    const v = (key === "parent" || key === "sk" ? place : later)[key];
    if (v === undefined) delete out[key];
    else out[key] = v;
  }
  return { kind: "block", data: out } as unknown as WireRecord;
}
