// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Abgeleitete Stände, die dem Store folgen: beim ersten Gebrauch gebaut, danach nur mit den geänderten Records
// nachgeführt. Damit liest ein Werkzeug „alle Dateien“, „alle Calls“ oder „wer verlinkt mich“, ohne je Aufruf über
// alle Blöcke zu laufen. Nichts davon wird gespeichert oder synchronisiert; jeder Stand ist jederzeit neu berechenbar.
import { rowsOf } from "../query/engine.js";
import type { Block } from "../model/records.js";
import { parseKey, type StoreChange, type WorkspaceStore } from "./store.js";

/**
 * Ein Stand je Store, solange der Store lebt. `undefined` innerhalb einer offenen Transaktion (`atomic`, Probelauf):
 * Dort sieht man Änderungen, die noch zurückgedreht werden können und die kein Beobachter meldet – der Aufrufer
 * rechnet dann direkt.
 */
export function liveState<T extends { apply(store: WorkspaceStore, change: StoreChange): void }>(build: (store: WorkspaceStore) => T): (store: WorkspaceStore) => T | undefined {
  const states = new WeakMap<WorkspaceStore, T>();
  return (store) => {
    if (store.inAtomic) return undefined;
    let state = states.get(store);
    if (!state) {
      const made = (state = build(store));
      states.set(store, made);
      store.observe((change) => made.apply(store, change));
    }
    return state;
  };
}

/** Was `pick` aus jedem Block liest, je Block-ID, in der Reihenfolge der Blöcke im Store. */
export class LiveBlocks<T> {
  private items = new Map<string, T>();
  private ordered = true;

  constructor(store: WorkspaceStore, hints: readonly string[], private readonly pick: (b: Block) => T | undefined) {
    store.scanBlocks(hints, (b) => { const v = pick(b); if (v !== undefined) this.items.set(b.id, v); });
  }

  apply(store: WorkspaceStore, change: StoreChange): void {
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      const b = store.blocks.get(id);
      const v = b && this.pick(b);
      if (v === undefined) { this.items.delete(id); continue; }
      // Ein neuer Block steht im Store am Ende, hier auch. Bekommt ein alter Block erst jetzt etwas, liegt er davor.
      if (!this.items.has(id) && !change.created?.has(key)) this.ordered = false;
      this.items.set(id, v);
    }
  }

  entries(store: WorkspaceStore): ReadonlyMap<string, T> {
    if (!this.ordered) {
      const next = new Map<string, T>();
      for (const b of store.blocks.loaded()) { const v = this.items.get(b.id); if (v !== undefined) next.set(b.id, v); }
      // Mit Laden nach Bedarf liegt nicht jeder Block im Speicher: die übrigen behalten ihre Reihenfolge dahinter.
      if (next.size < this.items.size) for (const [id, v] of this.items) if (!next.has(id)) next.set(id, v);
      this.items = next;
      this.ordered = true;
    }
    return this.items;
  }
}

/** Zahl der sichtbaren Zeilen je Datenbank; gezählt wird nur neu, was sich geändert hat. */
class RowCounts {
  readonly counts = new Map<string, number>();

  apply(store: WorkspaceStore, change: StoreChange): void {
    if (this.counts.size === 0) return;
    // Aus welcher Datenbank eine Zeile kam, die verschoben oder gelöscht wurde, sagt die Änderung nicht.
    if (change.moved?.length) return this.counts.clear();
    for (const key of change.keys) {
      const { kind, id } = parseKey(key);
      if (kind !== "block") continue;
      const b = store.blocks.peek(id);
      if (!b) return this.counts.clear();
      if (b.parent.startsWith("d:")) this.counts.delete(b.parent.slice(2));
    }
  }
}
const rowCounts = liveState(() => new RowCounts());

/** Wie `rowsOf(store, databaseID).length`. */
export function rowCount(store: WorkspaceStore, databaseID: string): number {
  const counts = rowCounts(store)?.counts;
  let n = counts?.get(databaseID);
  if (n === undefined) {
    n = rowsOf(store, databaseID).length;
    counts?.set(databaseID, n);
  }
  return n;
}

const isMeeting = (b: Block) => (b.type === "meeting" ? true : undefined);
const MEETING_HINTS = ['"meeting"'] as const;
const heldMeetings = liveState((store) => new LiveBlocks(store, MEETING_HINTS, isMeeting));

/** Alle Meeting-Blöcke (auch im Papierkorb) in der Reihenfolge der Blöcke. */
export function meetingBlocks(store: WorkspaceStore): Block[] {
  const held = heldMeetings(store);
  const out: Block[] = [];
  if (held) for (const id of held.entries(store).keys()) { const b = store.blocks.get(id); if (b) out.push(b); }
  else store.scanBlocks(MEETING_HINTS, (b) => { if (isMeeting(b)) out.push(b); });
  return out;
}
