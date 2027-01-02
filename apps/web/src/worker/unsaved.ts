// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Änderungen, die beim Schließen noch unterwegs waren (Journal in localStorage, client.ts). Gesichert wird je
// zusammenhängende Bearbeitung der Ausgangsstand, das Ergebnis und die Löschungen. Beim nächsten Start gilt sie nur dort,
// wo inzwischen nichts anderes geschehen ist, Feld für Feld (splitEdit.ts); was sich widerspricht, kommt auf eine eigene
// Seite (recoveredPage.ts).
import { compareStamps, recordKey, relationsBetween, WorkspaceStore, type Block, type RecordKeyString, type Stamp, type WireRecord } from "@based/core";
import { sameText } from "./apart.js";
import { recoveredLines, type Line } from "./recoveredLines.js";
import { keepOnPage, type RecoveredPage } from "./recoveredPage.js";
import { splitEdit } from "./splitEdit.js";
import { stampKey, stampOf, versionKey, type UnsavedEdit } from "./unsavedEdits.js";

/** Was ein Record eingegeben bekam und hier nicht gilt. `text`: auch sein Text. */
interface Lost { key: RecordKeyString; lines: Line[]; text: boolean }
export interface StillValid {
  upserts: WireRecord[];
  deletions: RecordKeyString[];
  lost: Lost[];
  /** Zeilen, deren Relationen nur zum Teil gelten: Ihre Gegenseiten müssen danach wieder dazu passen. */
  links: string[];
}

const isRow = (r: WireRecord) => r.kind === "block" && r.data.parent.startsWith("d:");
/** Absätze geteilt, zusammengeführt oder neu: Gälte nur ein Teil davon, stünde Text doppelt oder gar nicht da. */
const changesStructure = (store: WorkspaceStore, edit: UnsavedEdit) => edit.deletions.length > 0
  || edit.upserts.some((r) => r.kind === "block" && !isRow(r) && !store.record(recordKey(r)));

/** Blöcke einer Bearbeitung, die auf Seiten stehen. Eine Datenbank mit ihren Zeilen steht für sich, samt dem, worin sie liegt. */
function paragraphs(edit: UnsavedEdit): Set<string> {
  const blocks = new Map(edit.upserts.flatMap((r) => (r.kind === "block" ? [[r.data.id, r.data] as const] : [])));
  const held = new Set([...blocks.values()].filter((b) => !b.parent.startsWith("d:") && !b.props?.databaseID).map((b) => b.id));
  for (const b of blocks.values()) {
    if (!b.props?.databaseID) continue;
    for (let up = blocks.get(b.parent.slice(2)); up && held.delete(up.id);) up = blocks.get(up.parent.slice(2));
  }
  return held;
}

/** Was von einer Bearbeitung jetzt noch gilt. */
export function stillValid(store: WorkspaceStore, edit: UnsavedEdit): StillValid {
  const base = new Map(edit.expected.map((r) => [recordKey(r), r] as const)), seen = new Set(edit.seen), versions = edit.versions && new Set(edit.versions);
  const own = (now: WireRecord) => (versions ? versions.has(versionKey(now)) : seen.has(stampKey(stampOf(now))));
  const ours = new Set(edit.upserts.map(recordKey));
  const untouched = (now: WireRecord, before: WireRecord | undefined) => own(now) || (before !== undefined && WorkspaceStore.sameContent(now, before));
  const newer = (r: WireRecord, than: Stamp | undefined) => !than || (!!stampOf(r) && compareStamps(stampOf(r)!, than) > 0);
  /** ⌘Z holt auch den Stempel von früher zurück: Älter als der Stand hier nähme ihn kein Fenster und kein Gerät an. */
  const latest = (r: WireRecord, now: WireRecord) => (newer(r, stampOf(now)) ? r : ({ ...r, data: { ...r.data, stamp: store.clock.now() } } as WireRecord));
  const blockOf = (r: WireRecord | undefined): Block | undefined => (r?.kind === "block" ? r.data : undefined);
  const upserts: WireRecord[] = [], lost: Lost[] = [], links: string[] = [];
  for (const r of edit.upserts) {
    const key = recordKey(r), now = store.record(key), before = base.get(key);
    if (now) {
      if (WorkspaceStore.sameContent(now, r)) continue;
      // Hier steht schon eine spätere eigene Fassung: Diese kam an, und danach ging es weiter.
      if (own(now) && stampOf(r) && compareStamps(stampOf(now)!, stampOf(r)!) > 0) continue;
      if (untouched(now, before)) { upserts.push(latest(r, now)); continue; }
      if (r.kind !== "block" || now.kind !== "block") { if (newer(r, stampOf(now))) upserts.push(r); continue; }
      const split = splitEdit(store, blockOf(before), r.data, now.data), lines = recoveredLines(store, blockOf(before), split.rest, now.data, false)!;
      if (!WorkspaceStore.sameContent({ kind: "block", data: split.saved }, now)) upserts.push({ kind: "block", data: { ...split.saved, stamp: store.clock.now() } });
      if (lines.length > 0) lost.push({ key, lines, text: split.text });
      const apart = relationsBetween({ kind: "block", data: split.rest }, now);
      if (apart.length > 0) links.push(r.data.id, ...apart);
      continue;
    }
    // Danach gelöscht: Das war die jüngere Entscheidung.
    if (!newer(r, store.persistence?.tombstone(key))) continue;
    const parent = r.kind === "block" && r.data.parent.startsWith("b:") ? (r.data.parent.slice(2)) : undefined;
    if (!before && (!parent || store.blocks.has(parent) || ours.has(`block:${parent}` as RecordKeyString))) { upserts.push(r); continue; }
    if (r.kind !== "block") continue;
    const lines = recoveredLines(store, blockOf(before), r.data, undefined, false)!;
    if (lines.length > 0) lost.push({ key, lines, text: !sameText(blockOf(before)?.text, r.data.text) });
  }
  if (lost.some((l) => l.text) && changesStructure(store, edit)) {
    // Ein Teil ginge verloren: Alle Absätze der Bearbeitung bleiben draußen und liegen vollständig auf der Seite.
    const held = paragraphs(edit);
    const whole = edit.upserts.flatMap((r): Lost[] => {
      const key = recordKey(r);
      if (r.kind !== "block" || !held.has(r.data.id)) return lost.filter((l) => l.key === key);
      const lines = recoveredLines(store, blockOf(base.get(key)), r.data, store.blocks.get(r.data.id), false)!;
      return lines.length > 0 ? [{ key, lines, text: true }] : [];
    });
    return { upserts: upserts.filter((r) => r.kind !== "block" || !held.has(r.data.id)), deletions: [], lost: whole, links };
  }
  const deletions = edit.deletions.filter((k) => { const now = store.record(k); return !!now && untouched(now, base.get(k)); });
  // Die Zeile hat seither jemand geändert: Dann bleibt sie mit allem, was auf sie zeigt.
  if (edit.discards && store.blocks.has(edit.discards) && !deletions.includes(`block:${edit.discards}`)) return { upserts: [], deletions: [], lost, links: [] };
  return { upserts, deletions, lost, links };
}

/**
 * Danach steht `lost` auf einer Seite. Hatte der Worker davon schon etwas für dieses Fenster beiseitegelegt, und es erfuhr
 * das nicht mehr, ist es dieselbe; was die letzte Fassung überholt hat, geht. Zweimal dieselbe Bearbeitung ergibt dieselbe Seite.
 */
export function keepLost(store: WorkspaceStore, edit: UnsavedEdit, lost: readonly Lost[]): RecoveredPage | undefined {
  const versions = edit.versions ?? edit.seen, { window } = edit, owner = (key: RecordKeyString) => (window === undefined ? ["edit", ...edit.seen] : [String(window), key]);
  const home = lost[0]?.key ?? edit.upserts.map(recordKey)[0];
  if (home === undefined) return undefined;
  if (window !== undefined) for (const key of new Set([...edit.upserts.map(recordKey), ...edit.deletions])) if (key !== home) keepOnPage(store, owner(key), [], versions);
  return keepOnPage(store, owner(home), lost.flatMap((l) => l.lines), versions);
}
