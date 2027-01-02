// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine abgelehnte Eingabe beiseitelegen. Der Worker lehnt ab wie immer; danach darf das Fenster seine Fassung nur
// aufgeben, wenn jeder Inhalt, den es zeigt und den es hier nicht gibt, vollständig auf einer eigenen Seite steht.
// Im Zweifel `undefined`: Dann bleibt alles im Fenster, und der Hinweis rät zum Kopieren.
import { insertPage, isTrashed, keysBetween, plainText, recordKey, sameJSON, WorkspaceStore, type Block, type RecordKeyString, type RichText, type WireRecord } from "@based/core";
import type { Aside } from "./unsavedEdits.js";

type Fields = Record<string, unknown>;
/** Verwaltung, die niemand eingibt. */
const MANAGED = new Set(["stamp", "updatedAt", "updatedBy", "origin", "author"]);
const LABELS: Record<string, string> = { caption: "Caption", expression: "Formula", url: "Link", icon: "Icon" };
const TITLE_LENGTH = 60;

/**
 * Was das Fenster (`ours`) anders zeigt als `now`, je Feld eine Zeile. Steht ein Feld noch wie in `before`, hat niemand es
 * eingegeben: `before` kam vom Worker. `undefined`: Etwas davon ist geleert oder gibt es nicht verlustfrei als Text.
 */
export function asideLines(store: WorkspaceStore, before: Block, ours: Block, now: Block): RichText[] | undefined {
  const lines: RichText[] = [];
  const typed = (at: (b: Block) => Fields | undefined, skip: (key: string) => boolean = () => false) =>
    Object.keys({ ...at(before), ...at(ours) }).filter((k) => !skip(k) && !sameJSON(at(ours)?.[k], at(before)?.[k]) && !sameJSON(at(ours)?.[k], at(now)?.[k]));
  /** Der Text bleibt, wie er ist, mit Formatierung, Links und allem, was erst eine neuere Version kennt. */
  const line = (text: unknown, label = "") => {
    if (plainText(text as RichText | undefined).trim() === "") return false;
    lines.push((label ? [{ t: `${label}: ` }, ...(typeof text === "string" ? [{ t: text }] : (text as object[]))] : text) as RichText);
    return true;
  };
  const block = (b: Block) => b as unknown as Fields;
  for (const k of typed(block, (key) => MANAGED.has(key) || key === "values" || key === "props")) if (k !== "text" || !line(ours.text)) return undefined;
  const schema = ours.parent.startsWith("d:") ? store.databases.get(ours.parent.slice(2))?.properties : undefined;
  for (const k of typed((b) => b.values)) {
    const property = schema?.find((p) => p.id === k), cases = Object.entries(ours.values?.[k] ?? {});
    const [kind, inner] = (cases[0] ?? []) as [string?, Fields?], value = inner?._0;
    if (!property || cases.length !== 1 || Object.keys(inner ?? {}).length !== 1) return undefined;
    const shown = kind === "number" ? String(value)
      : kind === "select" || kind === "status" ? property.options?.find((o) => o.id === value)?.name
      : kind === "text" || kind === "url" || kind === "email" || kind === "phone" ? value : undefined;
    if (!line(shown, property.name)) return undefined;
  }
  for (const k of typed((b) => b.props, (key) => key === "isOpen")) {
    const value = ours.props?.[k];
    if (k === "cells") {
      const [was, mine, there] = [before, ours, now].map((b) => b.props?.cells ?? []) as [RichText[], RichText[], RichText[]];
      if (mine.length !== was.length || mine.length !== there.length) return undefined;
      for (const [i, cell] of mine.entries()) if (!sameJSON(cell, was[i]) && !sameJSON(cell, there[i]) && !line(cell)) return undefined;
    } else if (!LABELS[k] || (k !== "caption" && typeof value !== "string") || !line(value, LABELS[k])) return undefined;
  }
  return lines;
}

/**
 * Legt die abgelehnte Fassung auf die Seite, die dieses Fenster für diesen Record hat (`pages`), oder auf eine neue. Es
 * kommen nur Zeilen dazu: Was auf der Seite steht, kann inzwischen jemand geändert haben, auch auf einem anderen Gerät.
 */
export function setAside(store: WorkspaceStore, pages: Map<string, string>, window: number, before: WireRecord | undefined, ours: WireRecord | undefined): Aside | undefined {
  const key = ours && recordKey(ours), record = key && store.record(key);
  if (before?.kind !== "block" || ours?.kind !== "block" || record?.kind !== "block") return undefined;
  const lines = asideLines(store, before.data, ours.data, record.data);
  if (!lines?.length) return undefined;
  const title = writeLines(store, pages, `${window}|${key}`, lines, (there) => lines.filter((text) => !there.some((t) => sameJSON(t, text))));
  return title === undefined ? undefined : { title, record };
}

/** Der Text aller geschriebenen Blöcke in ihrer Reihenfolge auf der Seite. `undefined`: Die Bearbeitung ändert mehr als Text. */
function unitLines(before: ReadonlyMap<RecordKeyString, Block>, upserts: readonly WireRecord[]): RichText[] | undefined {
  const blocks: Block[] = [], known = [...before.values()], skip = new Set([...MANAGED, "text", "props"]);
  for (const r of upserts) {
    if (r.kind !== "block") return undefined;
    const was = before.get(recordKey(r)), ours = r.data;
    if (was) {
      const { text: _, ...data } = was;
      if (!WorkspaceStore.sameContent({ kind: "block", data: ours.text === undefined ? data : { ...data, text: ours.text } } as WireRecord, r)) return undefined;
    } else {
      // Neu ist nur der abgetrennte Text: Art und Eigenschaften hat er von einem der Blöcke, oder er ist ein Absatz.
      if (ours.type !== "text" && !known.some((b) => b.type === ours.type)) return undefined;
      if (ours.parent.startsWith("d:") || Object.keys(ours).some((k) => !skip.has(k) && !["id", "type", "parent", "sk", "createdAt", "createdBy"].includes(k))) return undefined;
      if (Object.entries(ours.props ?? {}).some(([k, v]) => v !== undefined && k !== "isOpen" && !known.some((b) => sameJSON((b.props as Fields | undefined)?.[k], v)))) return undefined;
    }
    blocks.push(ours);
  }
  // Ein Block unter dem anderen kommt nach ihm, sonst gilt die Reihenfolge der Seite.
  const inside = (a: Block, b: Block) => a.parent === `b:${b.id}`;
  return blocks.sort((a, b) => (inside(a, b) ? 1 : inside(b, a) ? -1 : a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0))
    .flatMap((b) => (b.text !== undefined && plainText(b.text).trim() !== "" ? [b.text] : []));
}

/**
 * Dasselbe für eine Bearbeitung über mehrere Blöcke (geteilt, verbunden). Sie gilt ganz oder gar nicht: Alle Teile liegen
 * zusammen auf einer Seite, auch die, die hier schon so stehen. Sonst `undefined`.
 */
export function setAllAside(store: WorkspaceStore, pages: Map<string, string>, window: number, edit: { expected: readonly WireRecord[]; upserts: readonly WireRecord[]; deletions: readonly RecordKeyString[] }): Aside | undefined {
  const before = new Map(edit.expected.flatMap((r) => (r.kind === "block" ? [[recordKey(r), r.data] as const] : [])));
  const lines = unitLines(before, edit.upserts), keys = [...edit.upserts.map(recordKey), ...edit.deletions];
  const first = edit.upserts.map(recordKey).find((k) => before.has(k) && store.record(k)), record = first && store.record(first);
  if (!lines?.length || !record) return undefined;
  const together = (there: readonly (RichText | undefined)[]) => there.some((_, at) => lines.every((text, i) => sameJSON(there[at + i], text)));
  const title = writeLines(store, pages, `${window}|${first}`, lines, (there) => (together(there) ? [] : lines));
  if (title === undefined) return undefined;
  const others = keys.filter((k) => k !== first);
  return { title, record, rest: { records: others.flatMap((k) => store.record(k) ?? []), gone: others.filter((k) => !store.record(k)) } };
}

/** Schreibt, was `missing` noch vermisst, auf die Seite `name`. Der Titel nur, wenn danach wirklich alles dort steht. */
function writeLines(store: WorkspaceStore, pages: Map<string, string>, name: string, lines: readonly RichText[], missing: (there: readonly (RichText | undefined)[]) => readonly RichText[]): string | undefined {
  const known = pages.get(name), there = known !== undefined && store.blocks.has(known) && !isTrashed(store, known);
  const id = there ? known : crypto.randomUUID().toUpperCase();
  const left = () => missing(store.children("b:" + id).map((child) => store.blocks.get(child)?.text)), add = left();
  if (add.length > 0) {
    const first = plainText(lines[0]).trim().replace(/\s+/g, " "), at = store.now();
    const keys = keysBetween(add.length, store.blocks.get(store.children("b:" + id).at(-1) ?? "")?.sk);
    store.transact("Keep unsaved text", (tx) => {
      if (!there) insertPage(store, tx, { id, title: `Recovered: ${first.length > TITLE_LENGTH ? first.slice(0, TITLE_LENGTH).trimEnd() + "…" : first}` });
      add.forEach((text, i) => tx.put({ kind: "block", data: { id: crypto.randomUUID().toUpperCase(), type: "text", parent: "b:" + id, sk: keys[i]!, text, createdAt: at, updatedAt: at } as Block }));
    });
  }
  // Nur was wirklich dort steht, darf das Fenster aufgeben.
  if (store.isReadOnly || left().length > 0) return undefined;
  pages.set(name, id);
  return plainText(store.blocks.get(id)?.text) || "Untitled";
}
