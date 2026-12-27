// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bausteine beider Seiten des Zusammenführens (merge-concurrent.ts für Blöcke, merge-records.ts für den Rest): Felder
// einzeln, Listen je Eintrag. Rein; das Ergebnis hängt nicht davon ab, welches Gerät zusammenführt.
import { sameJSON as equal } from "../same-json.js";

export type Fields = Record<string, unknown>;
/** Beide Seiten haben den Wert verschieden geändert. `mine`: `ours` ist die spätere Änderung. */
export type Merge = (base: unknown, ours: unknown, theirs: unknown, mine: boolean) => unknown;

export const isFields = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
export const own = (x: Fields, key: string): unknown => (Object.hasOwn(x, key) ? x[key] : undefined);
export const later: Merge = (_, ours, theirs, mine) => (mine ? ours : theirs);

/** Je Feld; `how`: Felder, die bei einem Widerspruch selbst zusammengeführt werden. */
export const fields = (how: Readonly<Record<string, Merge>> = {}): Merge => (base, ours, theirs, mine) => {
  if (![ours, theirs].every((x) => x === undefined || isFields(x))) return mine ? ours : theirs;
  const b = isFields(base) ? base : {}, o = (ours ?? {}) as Fields, t = (theirs ?? {}) as Fields, out: Fields = {};
  for (const key of new Set([...Object.keys(t), ...Object.keys(o)])) {
    const x = own(b, key), y = own(o, key), z = own(t, key);
    const v = equal(y, z) || equal(z, x) ? y : equal(y, x) ? z : (Object.hasOwn(how, key) ? how[key]! : later)(x, y, z, mine);
    // Nicht `out[key] =`: Ein Schlüssel darf auch „__proto__“ heißen
    if (v !== undefined) Object.defineProperty(out, key, { value: v, writable: true, enumerable: true, configurable: true });
  }
  return out;
};

/** Einträge nach ID in ihrer Reihenfolge; `undefined`: keine solche Liste (oder eine ID steht zweimal darin). */
export function entries(v: unknown): Map<string, unknown> | undefined {
  if (v === undefined) return new Map();
  if (!Array.isArray(v)) return undefined;
  const out = new Map<string, unknown>();
  for (const x of v as unknown[]) {
    const id = isFields(x) ? x.id : x;
    if (typeof id !== "string" || out.has(id)) return undefined;
    out.set(id, x);
  }
  return out;
}

/** Liste aus Einträgen mit `id` oder aus IDs. `each`: derselbe Eintrag, auf beiden Seiten geändert. */
export const list = (each: Merge = later): Merge => (base, ours, theirs, mine) => {
  const b = entries(base) ?? new Map<string, unknown>(), o = entries(ours), t = entries(theirs);
  if (!o || !t) return mine ? ours : theirs;
  const kept = new Map<string, unknown>();
  for (const id of new Set([...o.keys(), ...t.keys()])) {
    const x = b.get(id), y = o.get(id), z = t.get(id);
    if (y !== undefined && z !== undefined) kept.set(id, equal(y, z) || equal(z, x) ? y : equal(y, x) ? z : each(x, y, z, mine));
    // Fehlt hier oder dort: neu angelegt bleibt. Entfernt und zugleich geändert: was später war
    else if (x === undefined || (!equal(y ?? z, x) && (y !== undefined) === mine)) kept.set(id, y ?? z);
  }
  // Reihenfolge der Seite, die umsortiert hat, sonst der späteren; was nur die andere hat, steht dort hinter demselben Nachbarn
  const moved = (side: Map<string, unknown>) => !equal([...b.keys()].filter((id) => side.has(id)), [...side.keys()].filter((id) => b.has(id)));
  const first = moved(o) === moved(t) ? mine : moved(o);
  const [lead, rest] = first ? [o, t] : [t, o];
  const order = [...lead.keys()].filter((id) => kept.has(id));
  const placed = new Set(order);
  let before: string | undefined;
  for (const id of rest.keys()) {
    if (!kept.has(id)) continue;
    if (!placed.has(id)) {
      order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
      placed.add(id);
    }
    before = id;
  }
  if (order.length === 0 && (mine ? ours : theirs) === undefined) return undefined;
  return order.map((id) => kept.get(id));
};
