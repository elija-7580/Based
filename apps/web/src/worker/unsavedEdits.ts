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
  /** Zwischendurch gelöscht und wieder geholt: Das Löschen kann noch angekommen sein, das Zurückholen nicht. */
  restored?: RecordKeyString[];
  /** Stempel aller eigenen Fassungen: Steht eine davon schon im Store, war sie noch angekommen. */
  seen: string[];
  /**
   * Dieselben Fassungen mit Record und Inhalt (`versionKey`). Der Worker stempelt mit derselben Gerätekennung: In derselben
   * Millisekunde kann eine fremde Änderung denselben Stempel tragen. Fehlt im Journal einer älteren Version.
   */
  versions?: string[];
  /** Nimmt diese unberührte neue Zeile zurück (`applyLocal.discards`). */
  discards?: string;
  /** Kennung dieser Bearbeitung: die ihrer letzten Fassung (`applyLocal.edit`). Fehlt im Journal einer älteren Version. */
  id?: string;
}

/** Der gespeicherte Stand, an dem eine Eingabe scheiterte. */
export interface Aside { record: WireRecord }
/** Antwort auf Nachgeholtes: Die Seite mit dem, was hier nicht gilt, falls etwas übrig blieb. `record`: der gespeicherte Stand danach (nur mit `holds`). */
export interface Kept { page?: string; title?: string; record?: WireRecord }
/** Hinweis zu einer Bearbeitung aus dem Journal, die jetzt auf einer Seite steht. */
export const keptNotice = (title: string) => `Something you changed before closing was also changed somewhere else. Your version is on the page “${title}”.`;
export const REFUSED = "Changed in another window. This edit wasn’t saved. Copy your changes before reopening.";
/** Abgelehnt, und das Fenster hält die Eingabe noch: Es entscheidet, was daraus wird, und zeigt den Hinweis (`applyLocal.holds`). */
export class EditSetAside extends Error { constructor(readonly aside: Aside) { super(REFUSED); } }

export const recordKeyOf = (r: WireRecord): RecordKeyString => `${r.kind}:${r.data.id}`;
export const stampOf = (r: WireRecord | undefined) => r?.data.stamp as Stamp | undefined;
export const stampKey = (s: Stamp | undefined) => (s ? `${s.millis}:${s.counter}:${s.node}` : "");

/** JSON mit fester Reihenfolge der Schlüssel, ohne leere Felder. */
export const canonical = (v: unknown): string => JSON.stringify(sorted(v));
const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
  : typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;

/** Record, Stempel und Prüfsumme des Inhalts (was `WorkspaceStore.sameContent` vergleicht). Nur Blöcke: Andere Records speichert der Worker in anderer Form. */
export function versionKey(r: WireRecord): string {
  const key = `${recordKeyOf(r)}|${stampKey(stampOf(r))}`;
  if (r.kind !== "block") return key;
  const { isOpen: _, ...props } = (r.data.props ?? {}) as Record<string, unknown>;
  const text = canonical({ ...r.data, stamp: undefined, updatedAt: undefined, updatedBy: undefined, props: Object.values(props).some((v) => v !== undefined) ? props : undefined });
  // Zwei 32-Bit-Hälften genügen: Verglichen wird nur bei gleichem Record und gleichem Stempel.
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13); }
  return `${key}|${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** Eine abgelehnte Fassung samt ihrem Fenster (die Kennung einer Bearbeitung ohne die laufende Nummer). */
export const refusedKey = (edit: string | undefined, r: WireRecord): string => `${edit?.slice(0, edit.lastIndexOf("-")) ?? ""}|${versionKey(r)}`;

/** Erkennt genau diese Bearbeitung wieder: ihre Kennung und was darin steht. Im Journal kann unter derselben Kennung mehr zusammengefasst sein. */
export const editName = (e: Pick<UnsavedEdit, "id" | "upserts" | "deletions">): string => [e.id ?? "", ...e.upserts.map(versionKey), ...e.deletions].join();

type Sent = Pick<Apply, "expected" | "upserts" | "deletions" | "discards" | "edit">;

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
    const later = out.slice(i + 1).flatMap((x) => x.upserts.filter((r) => keys.has(recordKeyOf(r)) && stampOf(r)));
    return later.length ? { ...e, seen: [...new Set([...e.seen, ...later.map((r) => stampKey(stampOf(r)))])], versions: [...new Set([...(e.versions ?? []), ...later.map(versionKey)])] } : e;
  });
}

/** Im Journal: `upserts` je Record die letzte Fassung (liest auch eine ältere Fassung der App), `edits` nennt davon den Schlüssel. Frühere Fassungen stehen ganz darin. */
export function packEdits(edits: readonly UnsavedEdit[]) {
  const last = new Map(edits.flatMap((e) => e.upserts.map((r) => [recordKeyOf(r), r] as const)));
  return { upserts: [...last.values()], edits: edits.map((e) => ({ ...e, upserts: e.upserts.map((r) => (last.get(recordKeyOf(r)) === r ? recordKeyOf(r) : r)) })) };
}

/**
 * Nur das Geschriebene, ohne Ausgangsstand und Löschungen. Eine zurückgenommene Zeile bleibt dann stehen, also auch die
 * Verweise auf sie, die schon aus den anderen Zeilen verschwunden sind.
 */
export function writtenOnly(edits: readonly UnsavedEdit[]): WireRecord[] {
  const ids = (r: WireRecord | undefined, p: string): string[] => {
    const list = r?.kind === "block" ? (r.data.values?.[p] as { relation?: { _0?: unknown } } | undefined)?.relation?._0 : undefined;
    return Array.isArray(list) ? (list as string[]) : [];
  };
  const kept = packEdits(edits.filter((e) => !e.discards)).upserts;
  return edits.filter((e) => e.discards).reduce<WireRecord[]>((records, e) => records.map((r) => {
    const before = e.expected.find((x) => recordKeyOf(x) === recordKeyOf(r));
    if (r.kind !== "block" || before?.kind !== "block") return r;
    const back = Object.keys(before.data.values ?? {}).filter((p) => ids(before, p).includes(e.discards!) && !ids(r, p).includes(e.discards!));
    if (back.length === 0) return r;
    return { kind: "block", data: { ...r.data, values: { ...r.data.values, ...Object.fromEntries(back.map((p) => [p, { relation: { _0: [...ids(r, p), e.discards!] } }])) } } } as WireRecord;
  }), kept);
}

export function unpackEdits(upserts: readonly WireRecord[], edits: readonly (Omit<UnsavedEdit, "upserts"> & { upserts: (string | WireRecord)[] })[]): UnsavedEdit[] {
  const byKey = new Map(upserts.map((r) => [recordKeyOf(r) as string, r]));
  return edits.map((e) => ({ ...e, upserts: e.upserts.flatMap((r) => (typeof r === "string" ? byKey.get(r) ?? [] : [r])) }));
}

function grouped(requests: readonly Sent[]): UnsavedEdit[] {
  interface Group { base: Map<RecordKeyString, WireRecord | undefined>; now: Map<RecordKeyString, WireRecord | undefined>; seen: Set<string>; versions: Set<string>; /** mit Stempel geschrieben */ stamped: Set<RecordKeyString>; restored: Set<RecordKeyString>; id?: string | undefined }
  let groups: Group[] = [];
  for (const req of requests) {
    const expected = new Map((req.expected ?? []).map((r) => [recordKeyOf(r), r] as const));
    const next: [RecordKeyString, WireRecord | undefined][] = [...req.upserts.map((r) => [recordKeyOf(r), r] as [RecordKeyString, WireRecord]), ...req.deletions.map((k): [RecordKeyString, undefined] => [k, undefined])];
    if (next.length === 0) continue;
    const joined = groups.filter((g) => next.some(([k]) => g.now.has(k)));
    const group: Group = joined[0] ?? { base: new Map(), now: new Map(), seen: new Set(), versions: new Set(), stamped: new Set(), restored: new Set() };
    for (const g of joined.slice(1)) {
      for (const [k, r] of g.base) group.base.set(k, r);
      for (const [k, r] of g.now) group.now.set(k, r);
      for (const s of g.seen) group.seen.add(s);
      for (const v of g.versions) group.versions.add(v);
      for (const k of g.stamped) group.stamped.add(k);
      for (const k of g.restored) group.restored.add(k);
    }
    group.id = req.edit ?? group.id;
    for (const [k, r] of next) {
      if (!group.base.has(k)) group.base.set(k, expected.get(k));
      if (r && group.now.has(k) && !group.now.get(k)) group.restored.add(k);
      group.now.set(k, r);
      if (r && stampOf(r)) { group.seen.add(stampKey(stampOf(r))); group.versions.add(versionKey(r)); group.stamped.add(k); }
    }
    groups = [...groups.filter((g) => !joined.includes(g)), group];
  }
  return groups.map((g) => ({
    expected: [...g.base.values()].filter((r) => r !== undefined),
    upserts: [...g.now.values()].filter((r) => r !== undefined),
    // Auch, was erst in dieser Bearbeitung entstand und wieder weg ist: Das Anlegen kann noch angekommen sein, das Löschen nicht.
    deletions: [...g.now].flatMap(([k, r]) => (!r && (g.base.get(k) || g.stamped.has(k)) ? [k] : [])),
    ...(g.restored.size ? { restored: [...g.restored] } : {}),
    seen: [...g.seen],
    versions: [...g.versions],
    ...(g.id === undefined ? {} : { id: g.id }),
  })).filter((e) => e.upserts.length + e.deletions.length > 0);
}
