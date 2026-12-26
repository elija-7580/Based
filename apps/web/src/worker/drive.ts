// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Drive-Seite des Store-Hosts (Muster: worker/agents.ts). Dateien und Ordner liegen als Records im Store (DriveStore,
// @based/core); die Bytes legt `assetPut` vorher in den Dateispeicher. Jede Änderung (lokal, anderer Tab, Sync) geht
// als `drive`-Ereignis mit dem neuen Stand an alle Clients.
import { DRIVE_RECORD_TYPES, DriveStore, parseKey, type AssetRef, type DriveSnapshot, type StoreChange, type WorkspaceStore } from "@based/core";

export type DriveAction =
  | { op: "snapshot" }
  /** Eine mit `assetPut` gespeicherte Datei ins Drive legen. */
  | { op: "addFile"; asset: AssetRef; folderID?: string }
  /** Neuen Inhalt (mit `assetPut` gespeichert) für eine Datei eintragen; Name und Ordner bleiben. */
  /** `base`: nur, solange die Datei noch diesen Inhalt hat (Kennung im Dateispeicher); sonst ist die Antwort leer. */
  | { op: "replaceContent"; id: string; asset: AssetRef; base?: string }
  | { op: "createFolder"; name: string; parentID?: string }
  | { op: "rename"; id: string; name: string }
  /** `folderID` fehlt = oberste Ebene. */
  | { op: "move"; ids: string[]; folderID?: string }
  | { op: "star"; ids: string[]; on: boolean }
  | { op: "trash"; ids: string[] }
  | { op: "restore"; ids: string[] }
  | { op: "deleteForever"; ids: string[] }
  | { op: "emptyTrash" };

export class DriveHost {
  readonly drive: DriveStore;
  private dirty = false;
  /** IDs des letzten Stands: ein entfernter Record ist nur daran zu erkennen. */
  private known = new Set<string>();

  constructor(private readonly store: WorkspaceStore) {
    this.drive = new DriveStore(store);
  }

  handle(a: DriveAction): unknown {
    const d = this.drive;
    switch (a.op) {
      case "snapshot": return this.snapshot();
      case "addFile": return this.checked(() => d.addFile(a.asset, a.folderID ? { folderID: a.folderID } : {}));
      case "replaceContent":
        if (a.base !== undefined && this.drive.snapshot().files.find((f) => f.id === a.id)?.asset.id !== a.base) return undefined;
        return this.checked(() => d.replaceContent(a.id, a.asset));
      case "createFolder": return this.checked(() => d.createFolder(a.name, a.parentID ? { parentID: a.parentID } : {}));
      case "rename": return this.checked(() => d.rename(a.id, a.name));
      case "move": return this.checked(() => d.move(a.ids, a.folderID));
      case "star": return this.checked(() => d.star(a.ids, a.on));
      case "trash": return this.checked(() => d.trash(a.ids));
      case "restore": return this.checked(() => d.restore(a.ids));
      case "deleteForever": return this.checked(() => d.deleteForever(a.ids));
      case "emptyTrash": return this.checked(() => d.emptyTrash());
    }
  }

  /** Der Store weist Schreiben still ab, wenn er schreibgeschützt ist: als Fehler melden, nicht als Erfolg. */
  private checked<T>(body: () => T): T {
    const out = body();
    if (this.store.isReadOnly) throw new Error("read-only: " + (this.store.writeFailure?.message ?? ""));
    return out;
  }

  private snapshot(): DriveSnapshot {
    const s = this.drive.snapshot();
    this.known = new Set([...s.files, ...s.folders].map((x) => x.id));
    this.dirty = false;
    return s;
  }

  noteChange(change: StoreChange) {
    if (this.dirty) return;
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      const b = this.store.blocks.get(id);
      if (b ? DRIVE_RECORD_TYPES.has(b.type) : this.known.has(id)) {
        this.dirty = true;
        return;
      }
    }
  }

  /** Neuer Stand, falls sich seit dem letzten Aufruf etwas geändert hat. */
  takeSnapshot(): DriveSnapshot | undefined {
    return this.dirty ? this.snapshot() : undefined;
  }
}
