// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abos je Block. Vorher hing jede Blockzeile mit eigenen Abos direkt am Store: Eine Taste rief auf einer Seite mit
// 2 000 Blöcken 8 000 Hörer, die alle nachsahen, ob sie gemeint sind. Hier hört je Store genau einer zu und ruft nur,
// wen die Änderung betrifft: den Block selbst und – wenn sich seine Stelle, sein Typ oder der Papierkorb geändert
// hat – die Kinderliste seines Elternteils.
import type { Block, StoreChange, WorkspaceStore } from "@based/core";

type Fn = () => void;
type Listeners = Map<string, Set<Fn>>;

/** Was eine Kinderliste zeigt: Reihenfolge, Typ (Nummerierung) und Papierkorb. Der Text gehört nicht dazu. */
const samePlace = (a: Block, b: Block) => a.parent === b.parent && a.sk === b.sk && a.type === b.type && a.trashedAt === b.trashedAt;
const parentBlock = (b: Block | undefined) => (b?.parent.startsWith("b:") ? b.parent.slice(2) : undefined);

function add(map: Listeners, id: string, fn: Fn): Fn {
  let set = map.get(id);
  if (!set) map.set(id, (set = new Set()));
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0 && map.get(id) === set) map.delete(id);
  };
}

export class BlockSubs {
  private readonly self: Listeners = new Map();
  private readonly kids: Listeners = new Map();
  /** Letzter Stand der Blöcke mit eigenem Abo: daran ist zu sehen, ob sich ihre Stelle geändert hat. */
  private readonly last = new Map<string, Block>();
  private off: Fn | undefined;
  private count = 0;

  constructor(private readonly store: WorkspaceStore) {}

  /** Der Record dieses Blocks hat sich geändert. */
  onBlock = (id: string, fn: Fn): Fn => {
    const b = this.store.blocks.get(id);
    if (b) this.last.set(id, b);
    const off = this.listen(add(this.self, id, fn));
    return () => {
      off();
      if (!this.self.has(id)) this.last.delete(id);
    };
  };
  /** Die Kinder dieses Blocks (Menge, Reihenfolge, Typ, Papierkorb) haben sich geändert. */
  onKids = (id: string, fn: Fn): Fn => this.listen(add(this.kids, id, fn));

  private listen(remove: Fn): Fn {
    this.count += 1;
    this.off ??= this.store.observe((c) => this.changed(c));
    let done = false;
    return () => {
      if (done) return;
      done = true;
      remove();
      this.count -= 1;
      if (this.count === 0) {
        this.off?.();
        this.off = undefined;
      }
    };
  }

  private changed(change: StoreChange) {
    const call = new Set<Fn>();
    const tell = (map: Listeners, id: string | undefined) => { if (id !== undefined) for (const fn of map.get(id) ?? []) call.add(fn); };
    let all = false;
    const moved = new Set(change.moved);
    for (const key of change.keys) {
      if (!key.startsWith("block:")) continue;
      const id = key.slice(6), now = this.store.blocks.get(id), before = this.last.get(id);
      // Auch das Löschen merken: kommt der Block an derselben Stelle zurück (Undo), muss die Liste es erfahren.
      if (now && this.self.has(id)) this.last.set(id, now);
      else if (!now) this.last.delete(id);
      tell(this.self, id);
      if (before && now && samePlace(before, now)) continue;
      tell(this.kids, parentBlock(now));
      tell(this.kids, parentBlock(before));
      // Gelöscht oder umgezogen und hier nicht gezeichnet (z. B. in einem zugeklappten Toggle): Der alte Elternteil ist
      // unbekannt – dann sehen alle Kinderlisten nach.
      if (!before && !change.created?.has(key) && (!now || moved.has(key))) all = true;
    }
    if (all) for (const set of this.kids.values()) for (const fn of set) call.add(fn);
    for (const fn of call) fn();
  }
}

const hubs = new WeakMap<WorkspaceStore, BlockSubs>();
export function blockSubs(store: WorkspaceStore): BlockSubs {
  let s = hubs.get(store);
  if (!s) hubs.set(store, (s = new BlockSubs(store)));
  return s;
}
