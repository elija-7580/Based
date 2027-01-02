// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Seite „Recovered: …“ mit dem, was von einer Bearbeitung nicht gespeichert wurde. Jede Bearbeitung bekommt ihre
// eigene, im privaten Bereich. Einmal geschrieben, fasst sie hier niemand mehr an: Sie kann inzwischen verschoben,
// freigegeben, gesperrt oder weitergeschrieben sein, auch auf einem anderen Gerät.
import { derivedID, insertPage, keysBetween, plainText, type Block, type RecordKeyString, type WorkspaceStore } from "@based/core";
import type { Line } from "./recoveredLines.js";

const TITLE_LENGTH = 60;
export interface RecoveredPage { page: string; title: string }

const titleFor = (line: Line | undefined): string => {
  const text = (plainText(line?.text) || ((line?.props?.asset as { name?: string } | undefined)?.name ?? "")).trim().replace(/\s+/g, " ");
  return `Recovered: ${text.length > TITLE_LENGTH ? text.slice(0, TITLE_LENGTH).trimEnd() + "…" : text}`;
};

/**
 * Die Seite der Bearbeitung `edit` mit `lines`. Gab es sie schon, auch im Papierkorb oder gelöscht, ist die Bearbeitung
 * gesichert, und nichts wird geschrieben. `undefined`: nichts zu sichern, oder der Speicher nimmt nichts an.
 */
export function keepOnPage(store: WorkspaceStore, edit: string, lines: readonly Line[]): RecoveredPage | undefined {
  if (lines.length === 0) return undefined;
  const id = derivedID("recovered", edit);
  if (!store.blocks.has(id) && !store.persistence?.tombstone(`block:${id}` as RecordKeyString)) {
    const at = store.now(), keys = keysBetween(lines.length);
    store.transact("Keep unsaved text", (tx) => {
      insertPage(store, tx, { id, title: titleFor(lines[0]) });
      lines.forEach((line, i) => tx.put({ kind: "block", data: { id: derivedID("recovered-line", id, String(i)), ...line, parent: "b:" + id, sk: keys[i]!, createdAt: at, updatedAt: at } as Block }));
    }, { undoable: false });
    if (store.isReadOnly) return undefined;
  }
  return { page: id, title: plainText(store.blocks.get(id)?.text) || titleFor(lines[0]) };
}
