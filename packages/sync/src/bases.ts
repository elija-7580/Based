// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ausgangsstände für das Zusammenführen: Form und Kennungen, wie sie in der Datei stehen (docs/data-format.md,
// „Ausgangsstände“). Wann sie entstehen und vergehen, entscheidet `persistence.ts`.
import { keyOf, safeParseRecord, type RecordKeyString, type WireRecord } from "@based/core";

/** Ein Stand eines Records (Block, Spalte, Datenbank, Workspace), den der Server hatte. `at`: ab wann ihn ein anderes Gerät haben konnte (ms, wie im Stempel). */
export interface BlockBase {
  at: number;
  record: WireRecord;
  /** Eigener Push, auf den noch keine Antwort kam: Ob der Server diesen Stand hatte, ist offen. */
  open?: boolean;
  /** Von vor dem Zurückspielen des Servers: Was er heute hat, beruht nicht von selbst darauf. */
  before?: boolean;
}

/**
 * Ein eigener Stand, von dem offen ist, ob er je beim Server ankam, und vor dem kein gemeinsamer bekannt ist (`at: 0`).
 * Ausgangsstand ist er nur für eine fremde Fassung, zu der der Server ihn in `had` nennt. Ohne diesen Beleg sähe ein
 * älterer Stand dort aus wie eine Änderung, die die eigene zurücknimmt; dann gilt der spätere Stand ganz.
 */
export const needsProof = (b: BlockBase): boolean => b.open === true && b.at === 0 && b.record.data.stamp !== undefined;

/** Arten, deren Änderungen zusammengeführt werden (`mergeConcurrentRecord`). */
const MERGED_KINDS = new Set<string>(["block", "property", "database", "workspace"]);
/** Kennung der Ausgangsstände: bei Blöcken die Block-ID, sonst der ganze Schlüssel. `undefined`: Diese Art führt niemand zusammen. */
export const baseID = (kind: string, id: string): string | undefined => (kind === "block" ? id : MERGED_KINDS.has(kind) ? `${kind}:${id}` : undefined);
export const baseIDOfKey = (key: string): string | undefined => baseID(key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1));
/** Zurück zum Record-Schlüssel. */
export const baseKey = (id: string): RecordKeyString => (/^(property|database|workspace):/.test(id) ? (id as RecordKeyString) : keyOf("block", id));

/** Form der Liste in der Datei. */
export const encodeBaseList = (list: readonly BlockBase[]): object[] => list.map((b) => ({ at: b.at, data: b.record.data, ...(b.open ? { open: true } : {}), ...(b.before ? { before: true } : {}) }));
export const encodeBases = (list: readonly BlockBase[]): string | undefined => (list.length > 0 ? JSON.stringify(encodeBaseList(list)) : undefined);

/** Der Record zu einer Kennung; `undefined`, wenn diese Version ihn nicht lesen kann. */
export function decodeBaseRecord(id: string, data: unknown): WireRecord | undefined {
  const parsed = safeParseRecord({ kind: baseKey(id).split(":", 1)[0], data });
  return parsed.ok ? parsed.record : undefined;
}

export function decodeBaseList(id: string, list: unknown): BlockBase[] {
  return (Array.isArray(list) ? (list as ({ at?: unknown; data?: unknown; open?: unknown; before?: unknown } | null)[]) : []).flatMap((b) => {
    const record = decodeBaseRecord(id, b?.data);
    return record && typeof b?.at === "number" ? [{ at: b.at, record, ...(b.open === true ? { open: true } : {}), ...(b.before === true ? { before: true } : {}) }] : [];
  });
}

export function decodeBases(id: string, text: string): BlockBase[] {
  try {
    return decodeBaseList(id, JSON.parse(text));
  } catch {
    return [];
  }
}
