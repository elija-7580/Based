// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei Fenster schreiben fast gleichzeitig im selben Block: der zweite Stand beruht dann auf einem, den es nicht mehr
// gibt. Statt ihn abzulehnen (alles Weitere in diesem Fenster bliebe ungespeichert), werden beide Änderungen gegen den
// gemeinsamen Ausgangsstand gelegt: je Feld, der Text je Stelle. Haben beide wirklich dieselbe Stelle geändert, gibt es
// kein Ergebnis – dann entscheidet ein Mensch. Werte einer Zeile gelten je Spalte, Relationen je Verweis. Rein, ohne Store.
import { isAtomic, normalize, runsOf, sameMarks, toRichText, type Run } from "../interop/runs.js";
import type { RichText, WireRecord } from "../model/records.js";

const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!equal(x[k], y[k])) return false;
  return true;
};

/** Läufe in einzelne Zeichen; Erwähnungen und Formeln bleiben ganz. */
const units = (t: RichText | undefined): Run[] => runsOf(t).flatMap((r) => (isAtomic(r) ? [r] : Array.from(r.t, (c) => ({ ...r, t: c }))));
const sameUnit = (a: Run, b: Run) => a.t === b.t && sameMarks(a.m, b.m) && a.eq === b.eq && equal(a.mention, b.mention);

interface Splice { from: number; to: number; insert: Run[] }

function spliceOf(base: readonly Run[], next: readonly Run[]): Splice {
  let from = 0;
  while (from < base.length && from < next.length && sameUnit(base[from]!, next[from]!)) from++;
  let end = 0;
  while (end < base.length - from && end < next.length - from && sameUnit(base[base.length - 1 - end]!, next[next.length - 1 - end]!)) end++;
  return { from, to: base.length - end, insert: next.slice(from, next.length - end) };
}

/** Beide Änderungen am Text; `undefined`, wenn sie sich überschneiden. An derselben Stelle eingefügt: erst `theirs`. */
export function mergeText(base: RichText | undefined, ours: RichText | undefined, theirs: RichText | undefined): RichText | undefined {
  const b = units(base);
  const o = spliceOf(b, units(ours)), t = spliceOf(b, units(theirs));
  const [first, second] = t.to <= o.from ? [t, o] : o.to <= t.from ? [o, t] : [];
  if (!first || !second) return undefined;
  return toRichText(normalize([...b.slice(0, first.from), ...first.insert, ...b.slice(first.to, second.from), ...second.insert, ...b.slice(second.to)]));
}

/** Verwaltungsfelder: der Schreibende bestimmt sie, sie machen keinen Widerspruch. */
const OWN = new Set(["stamp", "updatedAt", "updatedBy"]);

interface RelationCell { relation?: { _0?: unknown } }
type Replace = (propertyID: string, previous: string, next: string) => boolean;

/** Ziele einer Relation; eine leere Zelle hat keine, jeder andere Wert ist `undefined`. */
const targets = (v: unknown): string[] | undefined => {
  const ids = v === undefined ? [] : (v as RelationCell).relation?._0;
  return Array.isArray(ids) ? (ids as string[]) : undefined;
};

/** Die Werte einer Datenbankzeile. `single`: Relationen, die nur auf eine Seite zeigen dürfen. */
function mergeValues(base: Record<string, unknown>, ours: Record<string, unknown>, theirs: Record<string, unknown>, single?: (propertyID: string) => boolean, replace?: Replace): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    let v = equal(theirs[k], base[k]) ? ours[k] : theirs[k];
    if (!equal(ours[k], v) && !equal(ours[k], base[k])) {
      const b = targets(base[k]), o = targets(ours[k]), t = targets(theirs[k]);
      if (!b || !o || !t) return undefined;
      const inB = new Set(b), inO = new Set(o), inT = new Set(t);
      let ids = [...t.filter((id) => inO.has(id) || !inB.has(id)), ...o.filter((id) => !inT.has(id) && !inB.has(id))];
      if (ids.length > 1 && single?.(k)) {
        // Nur eine neue Wahl nach Rücknahme aus einer leeren Zelle. Ohne Zusage für die Gegenseite bleibt der Konflikt.
        if (b.length || t.length !== 1 || o.length !== 1 || !replace?.(k, t[0]!, o[0]!)) return undefined;
        ids = o;
      }
      // Angaben, die erst eine neuere Version kennt, bleiben stehen
      const ot = theirs[k] as RelationCell | undefined, oo = ours[k] as RelationCell | undefined;
      v = ids.length ? { ...ot, ...oo, relation: { ...ot?.relation, ...oo?.relation, _0: ids } } : undefined;
    }
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function mergeFields(base: Record<string, unknown>, ours: Record<string, unknown>, theirs: Record<string, unknown>, top: boolean, single?: (propertyID: string) => boolean, replace?: Replace): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    const b = base[k], o = ours[k], t = theirs[k];
    let v: unknown;
    if ((top ? OWN.has(k) : k === "isOpen") || equal(o, t) || equal(t, b)) v = o;
    else if (equal(o, b)) v = t;
    else if (top && k === "text") v = mergeText(b as RichText | undefined, o as RichText | undefined, t as RichText | undefined);
    else if (top && k === "values") {
      const values = mergeValues((b ?? {}) as Record<string, unknown>, (o ?? {}) as Record<string, unknown>, (t ?? {}) as Record<string, unknown>, single, replace);
      if (!values) return undefined;
      if (Object.keys(values).length) out[k] = values;
      continue;
    }
    else if (top && k === "props") v = mergeFields((b ?? {}) as Record<string, unknown>, (o ?? {}) as Record<string, unknown>, (t ?? {}) as Record<string, unknown>, false);
    if (v === undefined) {
      // Ein weggefallenes Feld ist ein Ergebnis, ein echter Widerspruch keins
      if (o !== undefined && t !== undefined) return undefined;
      if (o !== t && !equal(o, b) && !equal(t, b)) return undefined;
      continue;
    }
    out[k] = v;
  }
  return out;
}

/** Ein Block, den `ours` und `theirs` beide von `base` aus geändert haben. Der Stempel ist der von `ours`.
 * `replace` darf nur zustimmen, wenn der Aufrufer bei Erfolg die Gegenseite im selben Schritt korrigiert.
 */
export function mergeBlockEdit(base: WireRecord, ours: WireRecord, theirs: WireRecord, single?: (propertyID: string) => boolean, replace?: Replace): WireRecord | undefined {
  if (base.kind !== "block" || ours.kind !== "block" || theirs.kind !== "block") return undefined;
  const data = mergeFields(base.data, ours.data, theirs.data, true, single, replace);
  return data ? ({ kind: "block", data } as WireRecord) : undefined;
}
