// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Unbestätigte Änderungen zu Bearbeitungen zusammenfassen (Fenster, client.ts). Eigene Datei ohne feste Importe aus dem
// Store: Der gehört dem Worker und lüde sonst mit dem Startskript (scripts/bundle-budget.mjs). Anwenden: unsaved.ts.
import type { RecordKeyString, Stamp, WireRecord } from "@based/core";
import type { Request } from "./protocol.js";

type Apply = Extract<Request, { type: "applyLocal" }>;

/** Eine Bearbeitung: Records, die zusammengehören (zwei Absätze zusammengeführt, einer geteilt). */
export interface UnsavedEdit {
  expected: WireRecord[];
  upserts: WireRecord[];
  deletions: RecordKeyString[];
  /** Stempel aller eigenen Fassungen: Steht eine davon schon im Store, war sie noch angekommen. */
  seen: string[];
  /** Nimmt diese unberührte neue Zeile zurück (`applyLocal.discards`). */
  discards?: string;
}

export const recordKeyOf = (r: WireRecord): RecordKeyString => `${r.kind}:${r.data.id}`;
export const stampOf = (r: WireRecord | undefined) => r?.data.stamp as Stamp | undefined;
export const stampKey = (s: Stamp | undefined) => (s ? `${s.millis}:${s.counter}:${s.node}` : "");

/** Unbestätigte Änderungen in der Reihenfolge des Sendens, zu ihrem Endstand zusammengefasst. */
export function unsavedEdits(requests: readonly Pick<Apply, "expected" | "upserts" | "deletions" | "discards">[]): UnsavedEdit[] {
  interface Group { base: Map<RecordKeyString, WireRecord | undefined>; now: Map<RecordKeyString, WireRecord | undefined>; seen: Set<string>; /** mit Stempel geschrieben */ stamped: Set<RecordKeyString>; discards?: string | undefined }
  let groups: Group[] = [];
  for (const req of requests) {
    const expected = new Map((req.expected ?? []).map((r) => [recordKeyOf(r), r] as const));
    const next: [RecordKeyString, WireRecord | undefined][] = [...req.upserts.map((r) => [recordKeyOf(r), r] as [RecordKeyString, WireRecord]), ...req.deletions.map((k): [RecordKeyString, undefined] => [k, undefined])];
    if (next.length === 0) continue;
    const joined = groups.filter((g) => next.some(([k]) => g.now.has(k)));
    const group: Group = joined[0] ?? { base: new Map(), now: new Map(), seen: new Set(), stamped: new Set() };
    for (const g of joined.slice(1)) {
      for (const [k, r] of g.base) group.base.set(k, r);
      for (const [k, r] of g.now) group.now.set(k, r);
      for (const s of g.seen) group.seen.add(s);
      for (const k of g.stamped) group.stamped.add(k);
      group.discards ??= g.discards;
    }
    group.discards = req.discards ?? group.discards;
    for (const [k, r] of next) {
      if (!group.base.has(k)) group.base.set(k, expected.get(k));
      group.now.set(k, r);
      if (r && stampOf(r)) { group.seen.add(stampKey(stampOf(r))); group.stamped.add(k); }
    }
    groups = [...groups.filter((g) => !joined.includes(g)), group];
  }
  return groups.map((g) => ({
    expected: [...g.base.values()].filter((r) => r !== undefined),
    upserts: [...g.now.values()].filter((r) => r !== undefined),
    // Auch, was erst in dieser Bearbeitung entstand und wieder weg ist: Das Anlegen kann noch angekommen sein, das Löschen nicht.
    deletions: [...g.now].flatMap(([k, r]) => (!r && (g.base.get(k) || g.stamped.has(k)) ? [k] : [])),
    seen: [...g.seen],
    ...(g.discards ? { discards: g.discards } : {}),
  })).filter((e) => e.upserts.length + e.deletions.length > 0);
}
