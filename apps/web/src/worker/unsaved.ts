// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Änderungen, die beim Schließen noch unterwegs waren (Journal in localStorage, client.ts). Gesichert wird je
// zusammenhängende Bearbeitung der Ausgangsstand, das Ergebnis und die Löschungen. Beim nächsten Start gilt sie nur dort,
// wo inzwischen nichts anderes geschehen ist; was sich widerspricht, kommt als Kopie auf eine eigene Seite.
import { cellText, compareStamps, derivedID, insertPage, keysBetween, mergeBlockEdit, plainText, QueryEngine, recordKey, sameJSON, singleRelations, WorkspaceStore, type Block, type RecordKeyString, type RichText, type Stamp, type WireRecord } from "@based/core";
import { sameText, withEdit } from "./apart.js";
import { stampKey, stampOf, versionKey, type UnsavedEdit } from "./unsavedEdits.js";

/** Eine Zeile der Kopie: ein Text oder eine Zelle („Spalte: Wert“). */
export interface KeptLine { id: string; text: RichText }

/** Was eine Bearbeitung an Texten und Zellen geschrieben hat und so nicht hier steht. `only`: nur diese Zellen (`Zeile:Spalte`), keine Texte. */
export function writtenLines(store: WorkspaceStore, upserts: readonly WireRecord[], expected: readonly WireRecord[], only?: ReadonlySet<string>): KeptLine[] {
  const base = new Map(expected.map((r) => [recordKey(r), r.data as Block] as const)), engine = new QueryEngine(store);
  return upserts.flatMap((r): KeptLine[] => {
    if (r.kind !== "block") return [];
    const b = r.data, before = base.get(recordKey(r)), now = store.blocks.get(b.id), out: KeptLine[] = [];
    if (!only && b.text !== undefined && plainText(b.text).trim() && !sameText(b.text, before?.text) && !sameText(b.text, now?.text)) out.push({ id: b.id, text: b.text });
    const db = b.parent.startsWith("d:") ? store.databases.get(b.parent.slice(2)) : undefined;
    for (const p of db?.properties ?? []) {
      const v = b.values?.[p.id], id = `${b.id}:${p.id}`;
      if (v === undefined || (only ? !only.has(id) : sameJSON(v, before?.values?.[p.id]) || sameJSON(v, now?.values?.[p.id]))) continue;
      const shown = cellText(store, engine.value(b, p, db!)).trim();
      if (shown) out.push({ id, text: `${p.name}: ${shown}` });
    }
    return out;
  });
}

/** Was von einer Bearbeitung jetzt noch gilt. `lost`: Texte und Zellen, die sonst verschwänden. */
export function stillValid(store: WorkspaceStore, edit: UnsavedEdit): { upserts: WireRecord[]; deletions: RecordKeyString[]; lost: KeptLine[] } {
  const base = new Map(edit.expected.map((r) => [recordKey(r), r] as const)), seen = new Set(edit.seen), versions = edit.versions && new Set(edit.versions);
  const own = (now: WireRecord) => (versions ? versions.has(versionKey(now)) : seen.has(stampKey(stampOf(now))));
  const ours = new Set(edit.upserts.map(recordKey));
  const untouched = (now: WireRecord, before: WireRecord | undefined) => own(now) || (before !== undefined && WorkspaceStore.sameContent(now, before));
  const newer = (r: WireRecord, than: Stamp | undefined) => !than || (!!stampOf(r) && compareStamps(stampOf(r)!, than) > 0);
  const upserts: WireRecord[] = [], lost: Block[] = [], refused = new Set<string>();
  /** Zellen, die auch jemand anderes geändert hat, bleiben; alles Übrige der Zeile gilt. */
  const merge = (before: WireRecord, r: WireRecord, now: WireRecord) => {
    const cells = new Set<string>(), both = mergeBlockEdit(before, r, now, singleRelations(store, r.data.id), cells);
    if (both) for (const p of cells) refused.add(`${r.data.id}:${p}`);
    return both;
  };
  for (const r of edit.upserts) {
    const key = recordKey(r), now = store.record(key), before = base.get(key);
    const typed = r.kind === "block" && plainText(r.data.text).trim() !== "" && !(before?.kind === "block" && sameText(before.data.text, r.data.text));
    if (now) {
      if (WorkspaceStore.sameContent(now, r)) continue;
      // Hier steht schon eine spätere eigene Fassung: Diese kam an, und danach ging es weiter.
      if (own(now) && stampOf(r) && compareStamps(stampOf(now)!, stampOf(r)!) > 0) continue;
      if (untouched(now, before)) { upserts.push(r); continue; }
      if (r.kind === "block" && now.kind === "block" && before?.kind === "block") {
        const old = before.data.text;
        // Steht das Getippte schon darin, war es angekommen, und danach ging es weiter.
        if (typed && !sameText(withEdit({ before: old, after: r.data.text }, now.data.text), now.data.text)) {
          const both = merge(before, r, now);
          if (both) upserts.push({ ...both, data: { ...both.data, stamp: store.clock.now() } } as WireRecord);
          else lost.push(r.data);
          continue;
        }
        const both = merge({ kind: "block", data: { ...before.data, text: now.data.text } } as WireRecord, { kind: "block", data: { ...r.data, text: now.data.text } } as WireRecord, now);
        if (both) { if (!WorkspaceStore.sameContent(both, now)) upserts.push({ ...both, data: { ...both.data, stamp: store.clock.now() } } as WireRecord); continue; }
      }
      if (newer(r, stampOf(now))) upserts.push(r);
      continue;
    }
    // Danach gelöscht: Das war die jüngere Entscheidung.
    if (!newer(r, store.persistence?.tombstone(key))) continue;
    const parent = r.kind === "block" && r.data.parent.startsWith("b:") ? (r.data.parent.slice(2)) : undefined;
    if (!before && (!parent || store.blocks.has(parent) || ours.has(`block:${parent}` as RecordKeyString))) { upserts.push(r); continue; }
    if (typed) lost.push((r as { data: Block }).data);
  }
  if (lost.length > 0) {
    // Ein Teil ginge verloren: die ganze Bearbeitung bleibt draußen und liegt vollständig in der Kopie.
    return { upserts: [], deletions: [], lost: writtenLines(store, edit.upserts, edit.expected) };
  }
  const deletions = edit.deletions.filter((k) => { const now = store.record(k); return !!now && untouched(now, base.get(k)); });
  // Die Zeile hat seither jemand geändert: Dann bleibt sie mit allem, was auf sie zeigt.
  if (edit.discards && store.blocks.has(edit.discards) && !deletions.includes(`block:${edit.discards}`)) return { upserts: [], deletions: [], lost: [] };
  return { upserts, deletions, lost: refused.size ? writtenLines(store, edit.upserts, edit.expected, refused) : [] };
}

/**
 * Die Kopie: eine Seite mit dem Geschriebenen. Dieselbe Kennung ergibt dieselbe Seite; `update` bringt sie auf den
 * letzten Stand (es wurde weitergetippt, bevor die Ablehnung ankam), sonst bleibt sie, wie sie ist.
 */
export function keepCopy(store: WorkspaceStore, id: string, lost: readonly KeptLine[], update = false): { id: string; title: string } | undefined {
  const first = plainText(lost[0]?.text).trim().replace(/\s+/g, " "), title = `Recovered: ${first.length > 60 ? first.slice(0, 60).trimEnd() + "…" : first}`;
  const exists = store.blocks.has(id);
  if (lost.length === 0 || (exists && !update) || store.persistence?.tombstone(`block:${id}` as RecordKeyString)) return undefined;
  const lineID = (l: KeptLine) => derivedID("unsaved-copy", id, l.id), at = store.now();
  const fresh = lost.filter((l) => !store.blocks.has(lineID(l)));
  const keys = keysBetween(fresh.length, store.blocks.get(store.children("b:" + id).at(-1) ?? "")?.sk);
  store.transact("Keep unsaved text", (tx) => {
    if (!exists) insertPage(store, tx, { id, title });
    else for (const l of lost) { const b = store.blocks.get(lineID(l)); if (b && !sameText(b.text, l.text)) tx.update(b.id, (x) => { x.text = l.text; }); }
    fresh.forEach((l, i) => tx.put({ kind: "block", data: { id: lineID(l), type: "text", parent: "b:" + id, sk: keys[i]!, text: l.text, createdAt: at, updatedAt: at } as Block }));
    if (exists && lineID(lost[0]!) === store.children("b:" + id)[0]) tx.update(id, (x) => { x.text = title; });
  });
  return store.blocks.has(id) ? { id, title: plainText(store.blocks.get(id)!.text) } : undefined;
}
