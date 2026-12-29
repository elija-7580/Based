// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Zwei Geräte haben denselben Record geändert, ohne voneinander zu wissen: Spalte, Datenbank oder Workspace (Blöcke:
// merge-concurrent.ts). Optionen, Statusgruppen, Spalten (im alten Format), Teamspaces und Favoriten gelten je Eintrag:
// was eine Seite anlegt, bleibt; weg ist nur, was gegenüber dem gemeinsamen Stand entfernt wurde. Alles andere gilt je
// Feld, bei einem Widerspruch die spätere Änderung. Rein, ohne Store; das Ergebnis hängt nicht davon ab, welches Gerät
// zusammenführt.
import { compareStamps, ZERO_STAMP, type Stamp } from "../hlc.js";
import type { WireRecord } from "../model/records.js";
import { mergeConcurrentBlock } from "./merge-concurrent.js";
import { entries, fields, isFields, later, list, own, type Fields, type Merge } from "./merge-lists.js";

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
 * Stands; wer das Ergebnis speichert, stempelt neu. `single`: wie bei `mergeConcurrentBlock`.
 */
export function mergeConcurrentRecord(base: WireRecord | undefined, ours: WireRecord, theirs: WireRecord, single?: (propertyID: string) => boolean): WireRecord | undefined {
  if (ours.kind === "block") return base && mergeConcurrentBlock(base, ours, theirs, single);
  const how = HOW[ours.kind];
  if (!how || theirs.kind !== ours.kind || (base && base.kind !== ours.kind)) return undefined;
  const mine = compareStamps((ours.data.stamp as Stamp | undefined) ?? ZERO_STAMP, (theirs.data.stamp as Stamp | undefined) ?? ZERO_STAMP) > 0;
  const data = how(base?.data, ours.data, theirs.data, mine) as Fields, last = (mine ? ours : theirs).data as unknown as Fields;
  for (const key of ["stamp", "updatedAt"]) if (last[key] !== undefined) data[key] = last[key];
  return { kind: ours.kind, data } as unknown as WireRecord;
}

/**
 * Der gemeinsame Stand, wenn offen ist, ob `theirs` auf `base` beruht (Server aus einer Sicherung zurückgespielt): ohne die
 * Einträge, die `theirs` nicht hat. Vielleicht kannte es sie nie; als dort entfernt gelten sie deshalb nicht.
 */
export function sharedBase(base: WireRecord, theirs: WireRecord): WireRecord {
  const shared = (b: unknown, t: unknown): unknown => {
    if (Array.isArray(b)) {
      const x = entries(b), y = entries(t ?? []);
      return x && y ? [...x].filter(([id]) => y.has(id)).map(([id, v]) => shared(v, y.get(id))) : b;
    }
    return isFields(b) && isFields(t) ? Object.fromEntries(Object.entries(b).map(([k, v]) => [k, shared(v, own(t, k))])) : b;
  };
  return { ...base, data: shared(base.data, theirs.data) } as WireRecord;
}

/** IDs der Einträge, die irgendwo eigens angelegt wurden (Optionen, Spalten, Teamspaces): Wer eine davon hat, hat den Stand gesehen. */
export function listedIDs(r: WireRecord): Set<string> {
  const ids = (v: unknown) => [...(entries(v)?.keys() ?? [])];
  if (r.kind === "workspace") return new Set(ids(r.data.teamspaces));
  if (r.kind === "property") return new Set(ids(r.data.schema.options));
  if (r.kind === "database") return new Set(r.data.properties.flatMap((p) => [p.id, ...ids(p.options).map((id) => `${p.id}/${id}`)]));
  return new Set();
}
