// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Seite „Recovered: …“ mit dem, was nicht gespeichert wurde. Sie gehört einem Fenster und einem Record, und ihre
// Kennung folgt daraus: Auch nach einem Neuladen oder im nächsten Worker ist es dieselbe Seite. Die Kennung einer Zeile
// folgt aus der Eingabe und ihrem Inhalt. So lässt sich ersetzen, was eine weitergetippte Eingabe überholt hat, und
// nichts anfassen, was inzwischen jemand geändert hat.
import { derivedID, insertPage, isTrashed, keysBetween, plainText, sameJSON, type Block, type RecordKeyString, type WorkspaceStore } from "@based/core";
import type { Line } from "./recoveredLines.js";
import { canonical } from "./unsavedEdits.js";

const TITLE_LENGTH = 60;
export interface RecoveredPage { page: string; title: string }

const titleFor = (line: Line | undefined): string => {
  const text = (plainText(line?.text) || ((line?.props?.asset as { name?: string } | undefined)?.name ?? "")).trim().replace(/\s+/g, " ");
  return `Recovered: ${text.length > TITLE_LENGTH ? text.slice(0, TITLE_LENGTH).trimEnd() + "…" : text}`;
};
const shape = ({ type, text, props }: Line) => canonical({ type, text, props });
const lineID = (page: string, version: string, line: Line) => derivedID("recovered-line", page, version, shape(line));

/** Liegt die Seite im Papierkorb oder ist sie gelöscht, kommt die nächste Eingabe auf eine neue. */
function pageOf(store: WorkspaceStore, owner: readonly string[]): { id: string; there: boolean } {
  for (let n = 0; ; n++) {
    const id = derivedID("recovered", ...owner, String(n));
    if (store.blocks.has(id)) { if (!isTrashed(store, id)) return { id, there: true }; }
    else if (!store.persistence?.tombstone(`block:${id}` as RecordKeyString)) return { id, there: false };
  }
}

export const hasPage = (store: WorkspaceStore, owner: readonly string[]): boolean => pageOf(store, owner).there;

/**
 * Danach steht `lines` auf der Seite. `versions`: die Eingaben, aus denen sie stammen, die letzte zuletzt. Zeilen früherer
 * davon, die niemand angefasst hat, gehen; ist die Seite dann leer und unverändert, geht auch sie. `undefined`: Es steht
 * nicht alles da (nichts zu sichern, oder der Speicher nimmt nichts an).
 */
export function keepOnPage(store: WorkspaceStore, owner: readonly string[], lines: readonly Line[], versions: readonly string[]): RecoveredPage | undefined {
  const { id, there } = pageOf(store, owner);
  if (!there && lines.length === 0) return undefined;
  const children = () => store.children("b:" + id).flatMap((child) => store.blocks.get(child) ?? []);
  const has = (line: Line) => children().some((b) => b.type === line.type && sameJSON(b.text, line.text) && sameJSON(b.props, line.props));
  const before = children(), wanted = new Set(lines.map(shape));
  const stale = before.filter((b) => !wanted.has(shape(b)) && versions.some((v) => lineID(id, v, b) === b.id) && store.children("b:" + b.id).length === 0);
  const missing = lines.filter((line, i) => !has(line) && lines.findIndex((other) => shape(other) === shape(line)) === i);
  const old = store.blocks.get(id), left = before.filter((b) => !stale.includes(b)), named = !!old && !old.props && plainText(old.text) === titleFor(before[0]);
  if (missing.length + stale.length > 0) {
    const at = store.now(), keys = keysBetween(missing.length, before.at(-1)?.sk), version = versions.at(-1) ?? "";
    store.transact("Keep unsaved text", (tx) => {
      if (!there) insertPage(store, tx, { id, title: titleFor(lines[0]) });
      for (const b of stale) tx.remove(`block:${b.id}`);
      missing.forEach((line, i) => {
        const own = lineID(id, version, line);
        tx.put({ kind: "block", data: { id: store.blocks.has(own) ? crypto.randomUUID().toUpperCase() : own, ...line, parent: "b:" + id, sk: keys[i]!, createdAt: at, updatedAt: at } as Block });
      });
      if (!there || !named) return;
      if (left.length + missing.length === 0) tx.remove(`block:${id}`);
      else if (stale.includes(before[0]!)) tx.update(id, (b) => { b.text = titleFor(left[0] ?? missing[0]); });
    }, { undoable: false });
  }
  // Nur was wirklich dort steht, darf jemand aufgeben.
  if (store.isReadOnly || lines.length === 0 || !lines.every(has)) return undefined;
  return { page: id, title: plainText(store.blocks.get(id)?.text) || "Untitled" };
}
