// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Änderungen, die beim Schließen noch unterwegs waren (Journal in localStorage, client.ts). Gesichert wird je
// zusammenhängende Bearbeitung der Ausgangsstand, das Ergebnis und die Löschungen. Beim nächsten Start gilt sie nur dort,
// wo inzwischen nichts anderes geschehen ist; was sich widerspricht, kommt als Kopie auf eine eigene Seite.
import { cellText, compareStamps, derivedID, insertPage, isTrashed, keysBetween, mergeBlockEdit, plainText, QueryEngine, recordKey, runsOf, sameJSON, singleRelations, toRichText, WorkspaceStore, type Block, type RecordKeyString, type RichText, type Stamp, type WireRecord } from "@based/core";
import { sameText, withEdit } from "./apart.js";
import { stampKey, stampOf, versionKey, type UnsavedEdit } from "./unsavedEdits.js";

/** Eine Zeile der Kopie: ein Text oder ein Feld („Spalte: Wert“). */
export interface KeptLine { id: string; text: RichText }

/** Trägt nichts Eingegebenes: Verwaltung, Ort und Art des Blocks. Text, Werte und Eigenschaften werden einzeln geprüft. */
const PLAIN = new Set(["id", "type", "parent", "sk", "stamp", "createdAt", "updatedAt", "createdBy", "updatedBy", "origin", "author", "text", "values", "props"]);
/** Werte, die als Text vollständig sind. Dateien, Orte und Unbekanntes sind es nicht. */
const AS_TEXT = new Set(["number", "select", "status", "multiSelect", "person", "checkbox", "url", "email", "phone", "relation", "date"]);
const LABELS: Record<string, string> = { caption: "Caption", expression: "Formula", url: "Link", icon: "Icon" };

/**
 * Was eine Bearbeitung an diesem Record geschrieben hat und so nicht hier steht. `whole`: Mehr war es nicht. Sonst steckt
 * darin etwas, das die Zeilen nicht wiedergeben (Datei, Ansicht, Unbekanntes). `only`: nur diese Zellen (`Zeile:Spalte`).
 */
export function written(store: WorkspaceStore, r: WireRecord, base: WireRecord | undefined, only?: ReadonlySet<string>): { lines: KeptLine[]; whole: boolean } {
  const now = store.record(recordKey(r)), lines: KeptLine[] = [];
  if (r.kind !== "block") return { lines, whole: WorkspaceStore.sameContent(r, now) || WorkspaceStore.sameContent(r, base) };
  let whole = true;
  const b = r.data, before = base?.data as Block | undefined, there = now?.data as Block | undefined;
  const rich = (id: string, label: string, text: RichText | undefined, ...known: (RichText | undefined)[]) => {
    if (!runsOf(text).some((x) => x.t.trim() || x.mention || x.eq) || known.some((k) => sameText(text, k))) return;
    lines.push({ id: `${b.id}${id}`, text: label ? toRichText([{ t: `${label}: `, m: {} }, ...runsOf(text)]) : text! });
  };
  const changed = (from: "values" | "props", k: string) => { const [v, x, y] = [b, before, there].map((d) => (d?.[from] as Record<string, unknown> | undefined)?.[k]); return !sameJSON(v, x) && !sameJSON(v, y); };
  const db = b.parent.startsWith("d:") ? store.databases.get(b.parent.slice(2)) : undefined, engine = new QueryEngine(store);
  for (const [k, v] of Object.entries(b.values ?? {})) {
    const id = `:${k}`, p = db?.properties.find((x) => x.id === k), [kind, x] = Object.entries(v)[0] ?? [], value = (x as { _0?: unknown } | undefined)?._0;
    if (only ? !only.has(b.id + id) : !changed("values", k) || kind === "uniqueID") continue;
    if (p && kind === "text") { rich(id, p.name, value as RichText); continue; }
    const shown = p && AS_TEXT.has(kind!) && !(value as { remind?: boolean }).remind ? cellText(store, engine.value(b, p, db!)).trim() : "";
    if (shown) lines.push({ id: b.id + id, text: `${p!.name}: ${shown}` });
    // Zeigt eine Relation nur auf inzwischen Gelöschtes, ist nichts zu sichern.
    else if (!Array.isArray(value) || (value.length && kind !== "relation")) whole = false;
  }
  if (only) return { lines, whole };
  const own = lines.splice(0);
  rich("", "", b.text, before?.text, there?.text);
  lines.push(...own);
  for (const [k, v] of Object.entries(b.props ?? {})) {
    if (k === "isOpen" || v === undefined || !changed("props", k)) continue;
    if (k === "cells") (v as RichText[]).forEach((c, i) => rich(`/${i}`, "", c, before?.props?.cells?.[i], there?.props?.cells?.[i]));
    else if (LABELS[k] && (k === "caption" || typeof v === "string")) rich(`/${k}`, LABELS[k], v as RichText);
    else whole = false;
  }
  // Weggenommenes ist nur bei dem belanglos, was sonst als Zeile käme (geleert). Ein Häkchen oder Titelbild ist eine Eingabe.
  for (const k of Object.keys(before?.props ?? {})) if (k !== "isOpen" && k !== "cells" && !LABELS[k] && b.props?.[k] === undefined && changed("props", k)) whole = false;
  for (const k of new Set([...Object.keys(b), ...Object.keys(before ?? {})])) {
    const [v, x, y] = [b, before, there].map((d) => (d as Record<string, unknown> | undefined)?.[k]);
    if (!PLAIN.has(k) && !sameJSON(v, x) && !sameJSON(v, y)) whole = false;
  }
  return { lines, whole };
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
  const copied = (only?: ReadonlySet<string>) => edit.upserts.flatMap((r) => written(store, r, base.get(recordKey(r)), only).lines);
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
        // Tabellenzelle, Bildunterschrift: Der fremde Stand bleibt, das eigene liegt in der Kopie.
        if (written(store, r, before).lines.length) { lost.push(r.data); continue; }
      }
      if (newer(r, stampOf(now))) upserts.push(r);
      continue;
    }
    // Danach gelöscht: Das war die jüngere Entscheidung.
    if (!newer(r, store.persistence?.tombstone(key))) continue;
    const parent = r.kind === "block" && r.data.parent.startsWith("b:") ? (r.data.parent.slice(2)) : undefined;
    if (!before && (!parent || store.blocks.has(parent) || ours.has(`block:${parent}` as RecordKeyString))) { upserts.push(r); continue; }
    if (typed || written(store, r, before).lines.length) lost.push((r as { data: Block }).data);
  }
  if (lost.length > 0) {
    // Ein Teil ginge verloren: die ganze Bearbeitung bleibt draußen und liegt vollständig in der Kopie.
    return { upserts: [], deletions: [], lost: copied() };
  }
  const deletions = edit.deletions.filter((k) => { const now = store.record(k); return !!now && untouched(now, base.get(k)); });
  // Die Zeile hat seither jemand geändert: Dann bleibt sie mit allem, was auf sie zeigt.
  if (edit.discards && store.blocks.has(edit.discards) && !deletions.includes(`block:${edit.discards}`)) return { upserts: [], deletions: [], lost: [] };
  return { upserts, deletions, lost: refused.size ? copied(refused) : [] };
}

const newID = () => crypto.randomUUID().toUpperCase();

/** Die Kennung einer Zeile: Record oder Feld und der Stempel dessen, was geschrieben wurde. So findet sie das Nachholen wieder. */
const lineID = (l: KeptLine, stamp: string) => derivedID("unsaved-copy", l.id, stamp);

/** Eine Kopie in diesem Worker: die Seite und was er selbst darauf geschrieben hat, mit dem Stempel danach. */
export interface Copy { id: string; title: string; lines: Map<string, { id: string; stamp: string }> }

const stampHere = (store: WorkspaceStore, id: string) => stampKey(store.blocks.get(id)?.stamp);

/**
 * Das Geschriebene auf eine eigene Seite, oder auf die `copy` dieses Fensters: Wurde dort nur weitergetippt, ersetzt die
 * neue Fassung die alte. Was seither jemand angefasst hat, bleibt, und die neue Fassung kommt darunter.
 */
export function keepCopy(store: WorkspaceStore, lost: readonly (KeptLine & { stamp: string })[], copy?: Copy, pageID = newID()): Copy | undefined {
  if (lost.length === 0) return undefined;
  const again = copy && store.blocks.has(copy.id) && !isTrashed(store, copy.id) ? copy : undefined;
  const id = again?.id ?? pageID, at = store.now(), first = plainText(lost[0]!.text).trim().replace(/\s+/g, " ");
  const title = `Recovered: ${first.length > 60 ? first.slice(0, 60).trimEnd() + "…" : first}`;
  const lines = new Map(again?.lines), own = (l: KeptLine) => { const w = lines.get(l.id), b = w && store.blocks.get(w.id); return b && b.parent === "b:" + id && stampHere(store, b.id) === w.stamp ? b : undefined; };
  const added = lost.filter((l) => !own(l)).length, keys = keysBetween(added, again && store.blocks.get(store.children("b:" + id).at(-1) ?? "")?.sk);
  const retitle = again && lines.get("")?.stamp === stampHere(store, id) && own(lost[0]!)?.id === store.children("b:" + id)[0];
  const put = new Map<string, string>();
  store.transact("Keep unsaved text", (tx) => {
    if (!again) insertPage(store, tx, { id, title });
    else if (retitle) tx.update(id, (x) => { x.text = title; });
    for (const l of lost) {
      const old = own(l), derived = lineID(l, l.stamp);
      if (old && sameText(old.text, l.text)) continue;
      const line = store.blocks.has(derived) ? newID() : derived;
      if (old) tx.remove(`block:${old.id}` as RecordKeyString);
      tx.put({ kind: "block", data: { id: line, type: "text", parent: "b:" + id, sk: old?.sk ?? keys.shift()!, text: l.text, createdAt: at, updatedAt: at } as Block });
      put.set(l.id, line);
    }
  });
  if (!store.blocks.has(id)) return undefined;
  for (const [key, line] of put) lines.set(key, { id: line, stamp: stampHere(store, line) });
  if (!again || retitle) lines.set("", { id, stamp: stampHere(store, id) });
  return { id, title: plainText(store.blocks.get(id)!.text), lines };
}

/** Die Seite, auf der diese Zeile schon liegt: Der Worker hat sie abgelehnt, und das Fenster ging zu, bevor es davon wusste. */
export function keptAlready(store: WorkspaceStore, l: KeptLine, seen: readonly string[]): string | undefined {
  for (const s of seen) {
    const b = store.blocks.get(lineID(l, s));
    if (b && sameText(b.text, l.text) && !isTrashed(store, b.id)) return b.parent.slice(2);
  }
  return undefined;
}
