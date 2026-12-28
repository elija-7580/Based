// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Änderungen, die beim Schließen noch unterwegs waren (Journal in localStorage, client.ts). Gesichert wird je
// zusammenhängende Bearbeitung der Ausgangsstand, das Ergebnis und die Löschungen. Beim nächsten Start gilt sie nur dort,
// wo inzwischen nichts anderes geschehen ist; was sich widerspricht, kommt als Kopie auf eine eigene Seite.
import { compareStamps, derivedID, insertPage, keysBetween, mergeBlockEdit, plainText, recordKey, WorkspaceStore, type Block, type RecordKeyString, type Stamp, type WireRecord } from "@based/core";
import { sameText, withEdit } from "./apart.js";
import type { Request } from "./protocol.js";

type Apply = Extract<Request, { type: "applyLocal" }>;

/** Eine Bearbeitung: Records, die zusammengehören (zwei Absätze zusammengeführt, einer geteilt). */
export interface UnsavedEdit {
  expected: WireRecord[];
  upserts: WireRecord[];
  deletions: RecordKeyString[];
  /** Stempel aller eigenen Fassungen: Steht eine davon schon im Store, war sie noch angekommen. */
  seen: string[];
}

const stampOf = (r: WireRecord | undefined) => r?.data.stamp as Stamp | undefined;
const stampKey = (s: Stamp | undefined) => (s ? `${s.millis}:${s.counter}:${s.node}` : "");

/** Unbestätigte Änderungen in der Reihenfolge des Sendens, zu ihrem Endstand zusammengefasst. */
export function unsavedEdits(requests: readonly Pick<Apply, "expected" | "upserts" | "deletions">[]): UnsavedEdit[] {
  interface Group { base: Map<RecordKeyString, WireRecord | undefined>; now: Map<RecordKeyString, WireRecord | undefined>; seen: Set<string> }
  let groups: Group[] = [];
  for (const req of requests) {
    const expected = new Map((req.expected ?? []).map((r) => [recordKey(r), r] as const));
    const next: [RecordKeyString, WireRecord | undefined][] = [...req.upserts.map((r) => [recordKey(r), r] as [RecordKeyString, WireRecord]), ...req.deletions.map((k): [RecordKeyString, undefined] => [k, undefined])];
    if (next.length === 0) continue;
    const joined = groups.filter((g) => next.some(([k]) => g.now.has(k)));
    const group: Group = joined[0] ?? { base: new Map(), now: new Map(), seen: new Set() };
    for (const g of joined.slice(1)) {
      for (const [k, r] of g.base) group.base.set(k, r);
      for (const [k, r] of g.now) group.now.set(k, r);
      for (const s of g.seen) group.seen.add(s);
    }
    for (const [k, r] of next) {
      if (!group.base.has(k)) group.base.set(k, expected.get(k));
      group.now.set(k, r);
      if (r && stampOf(r)) group.seen.add(stampKey(stampOf(r)));
    }
    groups = [...groups.filter((g) => !joined.includes(g)), group];
  }
  return groups.map((g) => ({
    expected: [...g.base.values()].filter((r) => r !== undefined),
    upserts: [...g.now.values()].filter((r) => r !== undefined),
    // Erst in dieser Bearbeitung entstanden und wieder weg: davon weiß sonst niemand.
    deletions: [...g.now].flatMap(([k, r]) => (!r && g.base.get(k) ? [k] : [])),
    seen: [...g.seen],
  })).filter((e) => e.upserts.length + e.deletions.length > 0);
}

/** Was von einer Bearbeitung jetzt noch gilt. `lost`: Blöcke, deren Text sonst verschwände. */
export function stillValid(store: WorkspaceStore, edit: UnsavedEdit): { upserts: WireRecord[]; deletions: RecordKeyString[]; lost: Block[] } {
  const base = new Map(edit.expected.map((r) => [recordKey(r), r] as const)), seen = new Set(edit.seen);
  const ours = new Set(edit.upserts.map(recordKey));
  const untouched = (now: WireRecord, before: WireRecord | undefined) => seen.has(stampKey(stampOf(now))) || (before !== undefined && WorkspaceStore.sameContent(now, before));
  const newer = (r: WireRecord, than: Stamp | undefined) => !than || (!!stampOf(r) && compareStamps(stampOf(r)!, than) > 0);
  const upserts: WireRecord[] = [], lost: Block[] = [];
  for (const r of edit.upserts) {
    const key = recordKey(r), now = store.record(key), before = base.get(key);
    const typed = r.kind === "block" && plainText(r.data.text).trim() !== "" && !(before?.kind === "block" && sameText(before.data.text, r.data.text));
    if (now) {
      if (WorkspaceStore.sameContent(now, r)) continue;
      if (untouched(now, before)) { upserts.push(r); continue; }
      if (r.kind === "block" && now.kind === "block" && before?.kind === "block") {
        const old = before.data.text;
        // Steht das Getippte schon darin, war es angekommen, und danach ging es weiter.
        if (typed && !sameText(withEdit({ before: old, after: r.data.text }, now.data.text), now.data.text)) {
          const both = mergeBlockEdit(before, r, now);
          if (both) upserts.push({ ...both, data: { ...both.data, stamp: store.clock.now() } } as WireRecord);
          else lost.push(r.data);
          continue;
        }
        const both = mergeBlockEdit({ kind: "block", data: { ...before.data, text: now.data.text } } as WireRecord, { kind: "block", data: { ...r.data, text: now.data.text } } as WireRecord, now);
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
