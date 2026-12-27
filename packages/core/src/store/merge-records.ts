// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei Geräte haben denselben Record geändert, ohne voneinander zu wissen: Spalte, Datenbank oder Workspace (Blöcke:
// merge-concurrent.ts). Optionen, Statusgruppen, Spalten (im alten Format), Teamspaces und Favoriten gelten je Eintrag:
// was eine Seite anlegt, bleibt; weg ist nur, was gegenüber dem gemeinsamen Stand entfernt wurde. Alles andere gilt je
// Feld, bei einem Widerspruch die spätere Änderung. Rein, ohne Store; das Ergebnis hängt nicht davon ab, welches Gerät
// zusammenführt.
import { compareStamps, ZERO_STAMP, type Stamp } from "../hlc.js";
import type { WireRecord } from "../model/records.js";
import { sameJSON as equal } from "../same-json.js";
import { mergeConcurrentBlock } from "./merge-concurrent.js";

type Fields = Record<string, unknown>;
/** Beide Seiten haben den Wert verschieden geändert. `mine`: `ours` ist die spätere Änderung. */
type Merge = (base: unknown, ours: unknown, theirs: unknown, mine: boolean) => unknown;

const isFields = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (x: Fields, key: string): unknown => (Object.hasOwn(x, key) ? x[key] : undefined);
const later: Merge = (_, ours, theirs, mine) => (mine ? ours : theirs);

/** Je Feld; `how`: Felder, die bei einem Widerspruch selbst zusammengeführt werden. */
const fields = (how: Readonly<Record<string, Merge>> = {}): Merge => (base, ours, theirs, mine) => {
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
function entries(v: unknown): Map<string, unknown> | undefined {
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
const list = (each: Merge = later): Merge => (base, ours, theirs, mine) => {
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

/** Nach dem Zusammenführen steht jede Option in genau einer Statusgruppe (vorher eigens entfernte in keiner). */
function tidyGroups(schema: Fields, sides: readonly Fields[]): Fields {
  const groups = schema.statusGroups, options = entries(schema.options);
  if (!options || !Array.isArray(groups) || !groups.every((g): g is { id: string; optionIDs: string[] } => isFields(g) && Array.isArray(g.optionIDs))) return schema;
  const groupsOf = (s: Fields) => (Array.isArray(s.statusGroups) ? s.statusGroups as { id: string; optionIDs?: string[] }[] : []);
  const homes = (id: string) => sides.flatMap((s) => groupsOf(s).find((g) => g.optionIDs?.includes(id))?.id ?? []);
  const known = new Set(sides.flatMap((s) => [...(entries(s.options)?.keys() ?? [])]));
  const out = groups.map((g) => ({ ...g, optionIDs: g.optionIDs.filter((id) => options.has(id) || !known.has(id)) }));
  for (const id of options.keys()) {
    const at = out.filter((g) => g.optionIDs.includes(id)), wanted = homes(id);
    if (at.length === 1 || wanted.length === 0) continue;
    const home = wanted.map((w) => (at.length > 0 ? at : out).find((g) => g.id === w)).find((g) => g) ?? at[0] ?? out[0];
    for (const g of at) if (g !== home) g.optionIDs = g.optionIDs.filter((x) => x !== id);
    if (home && !home.optionIDs.includes(id)) home.optionIDs.push(id);
  }
  return { ...schema, statusGroups: out };
}

const schemaFields = fields({ options: list(fields()), statusGroups: list(fields({ optionIDs: list() })) });
/** Eine Spalte. Haben beide ihr eine andere Art gegeben, gehören die übrigen Felder dazu: dann gilt die spätere ganz. */
const schema: Merge = (base, ours, theirs, mine) => {
  if (!isFields(ours) || !isFields(theirs)) return mine ? ours : theirs;
  const type = isFields(base) ? base.type : undefined;
  if (ours.type !== theirs.type && ours.type !== type && theirs.type !== type) return mine ? ours : theirs;
  return tidyGroups(schemaFields(base, ours, theirs, mine) as Fields, mine ? [ours, theirs] : [theirs, ours]);
};

/** Der nächste freie Wert: der höhere, sonst bekäme eine neue Zeile eine schon vergebene Nummer. */
const highest: Merge = (base, ours, theirs, mine) => (typeof ours === "number" && typeof theirs === "number" ? Math.max(ours, theirs) : later(base, ours, theirs, mine));

const HOW: Partial<Record<WireRecord["kind"], Merge>> = {
  property: fields({ schema }),
  database: fields({ properties: list(schema), nextUniqueID: highest }),
  workspace: fields({ favorites: list(), teamspaces: list(fields()), authors: fields() }),
};

/**
 * Ein Record, den `ours` und `theirs` unabhängig voneinander von `base` aus geändert haben; `undefined`: Für diese Art gilt
 * weiter der spätere Stand ganz. Ohne `base` haben ihn beide selbst angelegt. Stempel und Zeit sind die des späteren
 * Stands; wer das Ergebnis speichert, stempelt neu.
 */
export function mergeConcurrentRecord(base: WireRecord | undefined, ours: WireRecord, theirs: WireRecord): WireRecord | undefined {
  if (ours.kind === "block") return base && mergeConcurrentBlock(base, ours, theirs);
  const how = HOW[ours.kind];
  if (!how || theirs.kind !== ours.kind || (base && base.kind !== ours.kind)) return undefined;
  const mine = compareStamps((ours.data.stamp as Stamp | undefined) ?? ZERO_STAMP, (theirs.data.stamp as Stamp | undefined) ?? ZERO_STAMP) > 0;
  const data = how(base?.data, ours.data, theirs.data, mine) as Fields, last = (mine ? ours : theirs).data as unknown as Fields;
  for (const key of ["stamp", "updatedAt"]) if (last[key] !== undefined) data[key] = last[key];
  return { kind: ours.kind, data } as unknown as WireRecord;
}

/** IDs der Einträge, die irgendwo eigens angelegt wurden (Optionen, Spalten, Teamspaces): Wer eine davon hat, hat den Stand gesehen. */
export function listedIDs(r: WireRecord): Set<string> {
  const ids = (v: unknown) => [...(entries(v)?.keys() ?? [])];
  if (r.kind === "workspace") return new Set(ids(r.data.teamspaces));
  if (r.kind === "property") return new Set(ids(r.data.schema.options));
  if (r.kind === "database") return new Set(r.data.properties.flatMap((p) => [p.id, ...ids(p.options).map((id) => `${p.id}/${id}`)]));
  return new Set();
}
