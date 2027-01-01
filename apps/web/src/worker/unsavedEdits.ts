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

type Sent = Pick<Apply, "expected" | "upserts" | "deletions" | "discards">;

/**
 * Unbestätigte Änderungen in der Reihenfolge des Sendens, zu ihrem Endstand zusammengefasst. Eine zurückgenommene Zeile
 * bleibt für sich, und was davor und danach kam, getrennt: Ob sie gehen darf, entscheidet erst der Worker, und lehnt er
 * ab, darf nichts davon in einer anderen Bearbeitung stecken.
 */
export function unsavedEdits(requests: readonly Sent[]): UnsavedEdit[] {
  const out: UnsavedEdit[] = [];
  let open: Sent[] = [];
  for (const req of requests) {
    if (!req.discards) { open.push(req); continue; }
    out.push(...grouped(open), ...grouped([req]).map((e) => ({ ...e, discards: req.discards! })));
    open = [];
  }
  out.push(...grouped(open));
  // Derselbe Record in mehreren Bearbeitungen: Die frühere muss auch die späteren Fassungen als eigene erkennen.
  return out.map((e, i) => {
    const keys = new Set(e.upserts.map(recordKeyOf));
    const later = out.slice(i + 1).flatMap((x) => x.upserts.flatMap((r) => (keys.has(recordKeyOf(r)) && stampOf(r) ? [stampKey(stampOf(r))] : [])));
    return later.length ? { ...e, seen: [...new Set([...e.seen, ...later])] } : e;
  });
}

/** Im Journal: `upserts` je Record die letzte Fassung (liest auch eine ältere Fassung der App), `edits` nennt davon den Schlüssel. Frühere Fassungen stehen ganz darin. */
export function packEdits(edits: readonly UnsavedEdit[]) {
  const last = new Map(edits.flatMap((e) => e.upserts.map((r) => [recordKeyOf(r), r] as const)));
  return { upserts: [...last.values()], edits: edits.map((e) => ({ ...e, upserts: e.upserts.map((r) => (last.get(recordKeyOf(r)) === r ? recordKeyOf(r) : r)) })) };
}

export function unpackEdits(upserts: readonly WireRecord[], edits: readonly (Omit<UnsavedEdit, "upserts"> & { upserts: (string | WireRecord)[] })[]): UnsavedEdit[] {
  const byKey = new Map(upserts.map((r) => [recordKeyOf(r) as string, r]));
  return edits.map((e) => ({ ...e, upserts: e.upserts.flatMap((r) => (typeof r === "string" ? byKey.get(r) ?? [] : [r])) }));
}

function grouped(requests: readonly Sent[]): UnsavedEdit[] {
  interface Group { base: Map<RecordKeyString, WireRecord | undefined>; now: Map<RecordKeyString, WireRecord | undefined>; seen: Set<string>; /** mit Stempel geschrieben */ stamped: Set<RecordKeyString> }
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
    }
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
  })).filter((e) => e.upserts.length + e.deletions.length > 0);
}
