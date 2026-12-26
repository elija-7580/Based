// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Text, den dieses Gerät an Yjs vorbei ändert, während eine Seite mit Echtzeit-Text offen ist: Agenten, Rückgängig aus
// dem Worker, ein Fenster ohne Verbindung. Das Fenster leitet seinen Text aus dem Y.Doc ab und schriebe den alten Stand
// darüber. Deshalb schreibt genau ein verbundenes Fenster die Änderung noch einmal, als wäre sie dort getippt.
import { mergeConcurrentText, runsOf, toRichText, type RichText, type StoreChange, type WorkspaceStore } from "@based/core";
import type { ApartEdit } from "./protocol.js";

/** Stand des Sync: Nummer der letzten Änderung eines Blocks, und bis wohin alles gesendet ist. */
export interface PushedUpTo { seqOf(id: string): number; pushed(): number }

interface Entry extends ApartEdit { at: number; seq: number; taken?: ReturnType<typeof setTimeout> }

/** So lange kann ein Fenster eine Änderung noch übernehmen; danach war keines verbunden. */
const KEEP_MS = 60_000;
/** Meldet sich ein Fenster so lange nicht (geschlossen, abgestürzt), darf ein anderes. */
const TAKE_MS = 5000;
const MAX = 500;

export const sameText = (a: RichText | undefined, b: RichText | undefined) => JSON.stringify(toRichText(runsOf(a))) === JSON.stringify(toRichText(runsOf(b)));

/** `text` mit der Änderung von `before` nach `after`; unverändert, wenn sie schon darin steht. */
export function withEdit(edit: Pick<ApartEdit, "before" | "after">, text: RichText | undefined): RichText | undefined {
  const both = mergeConcurrentText(edit.before, edit.after, text);
  return sameText(both, text) ? text : both === "" ? undefined : both;
}

export class ApartText {
  private readonly entries = new Map<number, Entry>();
  private next = 1;

  /** `offer`: Fenster fragen, wer die Änderungen übernimmt. */
  constructor(private readonly store: WorkspaceStore, private readonly sync: PushedUpTo, private readonly offer: (edits: { key: number; id: string }[]) => void) {}

  /** Eine Änderung in diesem Worker. `live`: Blöcke, deren Text ein Fenster selbst über Yjs schickt. */
  note(change: StoreChange, live: ReadonlySet<string>) {
    if ((change.origin !== "local" && change.origin !== "undo" && change.origin !== "redo") || change.name === "Merge") return;
    const now = Date.now(), found: Entry[] = [];
    for (const key of change.keys) {
      const before = key.startsWith("block:") ? change.before?.get(key) : undefined;
      const after = before && this.store.record(key);
      if (before?.kind !== "block" || after?.kind !== "block" || live.has(after.data.id) || sameText(before.data.text, after.data.text)) continue;
      found.push({ key: this.next++, id: after.data.id, before: before.data.text, after: after.data.text, at: now, seq: this.sync.seqOf(after.data.id) });
    }
    if (found.length === 0 || found.length > MAX) return; // so viel auf einmal ist ein Import oder „Ersetzen“ in vielen Seiten
    for (const e of found) this.entries.set(e.key, e);
    for (const [key, e] of this.entries) if (!e.taken && (this.entries.size > MAX || now - e.at > KEEP_MS)) this.entries.delete(key);
    this.offer(found.map(({ key, id }) => ({ key, id })));
  }

  /** Ein Fenster hat diese Blöcke eben aus dem Y.Doc überschrieben: Es ist verbunden und kann übernehmen. */
  overwritten(ids: readonly string[]) {
    if (this.entries.size === 0) return;
    this.forgetPushed();
    const again = [...this.entries.values()].filter((e) => !e.taken && ids.includes(e.id));
    if (again.length > 0) this.offer(again.map(({ key, id }) => ({ key, id })));
  }

  /** Als Record schon beim Server: Dort steht die Änderung auch im Y.Doc, ein zweites Mal wäre sie doppelt da. */
  private forgetPushed() {
    const pushed = this.sync.pushed();
    for (const [key, e] of this.entries) if (!e.taken && e.seq <= pushed) this.entries.delete(key);
  }

  /** Nur das erste Fenster bekommt eine Änderung. */
  take(keys: readonly number[]): ApartEdit[] {
    return keys.flatMap((key) => {
      const e = this.entries.get(key);
      if (!e || e.taken) return [];
      e.taken = setTimeout(() => {
        delete e.taken;
        this.forgetPushed();
        if (this.entries.has(key)) this.offer([{ key, id: e.id }]);
      }, TAKE_MS);
      return [{ key, id: e.id, before: e.before, after: e.after }];
    });
  }

  /** Das Fenster hat sie übernommen (oder sie stand dort schon). */
  done(keys: readonly number[]): ApartEdit[] {
    return keys.flatMap((key) => {
      const e = this.entries.get(key);
      if (!e) return [];
      clearTimeout(e.taken);
      this.entries.delete(key);
      return [e];
    });
  }

  close() {
    for (const e of this.entries.values()) clearTimeout(e.taken);
    this.entries.clear();
  }
}
