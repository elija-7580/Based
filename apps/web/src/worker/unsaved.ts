// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Änderungen, die beim Schließen noch unterwegs waren (Journal in localStorage, client.ts). Gesichert wird je
// zusammenhängende Bearbeitung der Ausgangsstand, das Ergebnis und die Löschungen. Beim nächsten Start gilt sie nur dort,
// wo inzwischen nichts anderes geschehen ist; was sich widerspricht, kommt als Kopie auf eine eigene Seite.
import { arrivedText, compareStamps, derivedID, insertPage, keysBetween, mergeBlockEdit, mergeSeparateBlock, plainText, recordKey, singleRelations, WorkspaceStore, type Block, type RecordKeyString, type Stamp, type WireRecord } from "@based/core";
import { sameText, withEdit } from "./apart.js";
import { stampKey, stampOf, versionKey, type UnsavedEdit } from "./unsavedEdits.js";

/** So viele angenommene Blöcke merkt sich der Worker: weit mehr, als beim Neuladen eines Fensters noch offen sind. */
const TAKEN_KEPT = 500;

/**
 * Was der Worker zuletzt von Fenstern angenommen hat, so wie sie es schickten. Lädt eines neu, bevor es die Antwort
 * hört, steht dieselbe Eingabe auch im Journal. Am Text allein ist das nicht zu erkennen, wenn andere daneben schreiben.
 */
export class TakenEdits {
  private readonly records = new Map<string, WireRecord>();

  note(upserts: readonly WireRecord[]) {
    for (const r of upserts) if (r.kind === "block" && stampOf(r)) this.records.set(versionKey(r), r);
    for (const key of this.records.keys()) { if (this.records.size <= TAKEN_KEPT) break; this.records.delete(key); }
  }

  /** Die letzte angenommene Fassung eines Records aus dieser Bearbeitung. */
  latest(edit: UnsavedEdit, key: RecordKeyString): WireRecord | undefined {
    return (edit.versions ?? []).flatMap((v) => (v.startsWith(`${key}|`) ? this.records.get(v) ?? [] : [])).at(-1);
  }
}

/** Steht etwas, das `after` gegenüber `before` hinzufügt, schon in `now`? Nur ein Hinweis: Jemand anderes kann dasselbe getippt haben. */
const partlyThere = (before: Block["text"], after: Block["text"], now: Block["text"]) => !sameText(arrivedText(before, after, now, true), arrivedText(before, after, before, true));

/** Was von einer Bearbeitung jetzt noch gilt. `lost`: Blöcke, deren Text sonst verschwände. */
export function stillValid(store: WorkspaceStore, edit: UnsavedEdit, taken?: TakenEdits): { upserts: WireRecord[]; deletions: RecordKeyString[]; lost: Block[] } {
  const base = new Map(edit.expected.map((r) => [recordKey(r), r] as const)), seen = new Set(edit.seen), versions = edit.versions && new Set(edit.versions);
  const own = (now: WireRecord) => (versions ? versions.has(versionKey(now)) : seen.has(stampKey(stampOf(now))));
  const ours = new Set(edit.upserts.map(recordKey));
  const untouched = (now: WireRecord, before: WireRecord | undefined) => own(now) || (before !== undefined && WorkspaceStore.sameContent(now, before));
  const newer = (r: WireRecord, than: Stamp | undefined) => !than || (!!stampOf(r) && compareStamps(stampOf(r)!, than) > 0);
  const upserts: WireRecord[] = [], lost: Block[] = [];
  for (const r of edit.upserts) {
    const key = recordKey(r), now = store.record(key), arrived = taken?.latest(edit, key), before = arrived ?? base.get(key);
    // Kam diese oder eine spätere eigene Fassung an, ist hier nichts nachzuholen.
    if (arrived && (WorkspaceStore.sameContent(arrived, r) || (stampOf(r) && compareStamps(stampOf(arrived)!, stampOf(r)!) >= 0))) continue;
    const typed = r.kind === "block" && plainText(r.data.text).trim() !== "" && !(before?.kind === "block" && sameText(before.data.text, r.data.text));
    if (now) {
      if (WorkspaceStore.sameContent(now, r)) continue;
      // Hier steht schon eine spätere eigene Fassung: Diese kam an, und danach ging es weiter.
      if (own(now) && stampOf(r) && compareStamps(stampOf(now)!, stampOf(r)!) > 0) continue;
      if (untouched(now, before)) { upserts.push(r); continue; }
      if (r.kind === "block" && now.kind === "block" && before?.kind === "block") {
        const old = before.data.text, single = singleRelations(store, r.data.id);
        // Steht das Getippte schon darin, war es angekommen, und danach ging es weiter.
        if (typed && (arrived || !sameText(withEdit({ before: old, after: r.data.text }, now.data.text), now.data.text))) {
          // Ohne zu wissen, was ankam, stünde ein Teil sonst zweimal im Absatz: dann lieber auf die Seite.
          const both = arrived ? mergeSeparateBlock(before, r, now, single) ?? mergeBlockEdit(before, r, now, single)
            : partlyThere(old, r.data.text, now.data.text) ? undefined : mergeBlockEdit(before, r, now, single);
          if (both) upserts.push({ ...both, data: { ...both.data, stamp: store.clock.now() } } as WireRecord);
          else lost.push(r.data);
          continue;
        }
        const both = mergeBlockEdit({ kind: "block", data: { ...before.data, text: now.data.text } } as WireRecord, { kind: "block", data: { ...r.data, text: now.data.text } } as WireRecord, now, single);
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
    const texts = edit.upserts.flatMap((r) => (r.kind === "block" && plainText(r.data.text).trim() && !sameText(store.blocks.get(r.data.id)?.text, r.data.text) ? [r.data] : []));
    return { upserts: [], deletions: [], lost: texts };
  }
  const deletions = edit.deletions.filter((k) => { const now = store.record(k); return !!now && untouched(now, base.get(k)); });
  // Die Zeile hat seither jemand geändert: Dann bleibt sie mit allem, was auf sie zeigt.
  if (edit.discards && store.blocks.has(edit.discards) && !deletions.includes(`block:${edit.discards}`)) return { upserts: [], deletions: [], lost };
  return { upserts, deletions, lost };
}

/** Die Kopie: eine Seite mit dem Text. Zweimal dieselbe Bearbeitung ergibt dieselbe Seite. */
export function keepCopy(store: WorkspaceStore, edit: UnsavedEdit, lost: readonly Block[]): { id: string; title: string } | undefined {
  const id = derivedID("unsaved-copy", ...edit.seen);
  const first = plainText(lost[0]?.text).trim().replace(/\s+/g, " "), title = `Recovered: ${first.length > 60 ? first.slice(0, 60).trimEnd() + "…" : first}`;
  if (store.blocks.has(id) || store.persistence?.tombstone(`block:${id}` as RecordKeyString)) return undefined;
  const keys = keysBetween(lost.length), at = store.now();
  store.transact("Keep unsaved text", (tx) => {
    insertPage(store, tx, { id, title });
    lost.forEach((b, i) => tx.put({ kind: "block", data: { id: derivedID("unsaved-copy", id, b.id), type: "text", parent: "b:" + id, sk: keys[i]!, text: b.text, createdAt: at, updatedAt: at } as Block }));
  });
  return store.blocks.has(id) ? { id, title } : undefined;
}
