// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Gerät war länger ohne Verbindung, als der Server Löschungen aufhebt (90 Tage), und hat eine Seite geändert, die
// dort inzwischen gelöscht ist. Der Server kann ihm das nicht mehr sagen, er kennt sie einfach nicht. Schickte das
// Gerät seine Änderung wie sonst, käme Gelöschtes unbemerkt für alle zurück; räumte es auf, wäre die Änderung verloren.
// Darum bleiben solche Einträge auf dem Gerät, gehen nicht hinaus, und der Nutzer entscheidet (docs/sync-protocol.md,
// „Gelöscht, während ein Gerät weg war“).
import { isPageLike, keyOf, orphanedBlocks, parseKey, plainText, rescueOrphans, sortKeys, type RecordKeyString, type WorkspaceStore } from "@based/core";
import type { SqlitePersistence } from "./persistence.js";

/** `{ roots, keys, open? }` (JSON): worüber der Nutzer entscheiden soll, und was dazu auf diesem Gerät wartet. `open`: Der volle Abgleich danach ist noch nicht fertig. */
export const GONE_KEY = "sync.v2.goneOnServer";

/** Ein Teilbaum, den es am Server nicht mehr gibt: die oberste Seite, Datenbank oder Textstelle. */
export interface GoneItem {
  /** Schlüssel des obersten Eintrags. */
  key: RecordKeyString;
  kind: "page" | "database" | "text";
  title: string;
  /** Bei einer Textstelle: die Seite, in der sie steht. */
  page?: string;
}

const DEPTH = 10_000;

/** Worin der Eintrag liegt: Block im Block oder in der Datenbank, Datenbank und Ansicht in ihrem Block. */
function containerOf(store: WorkspaceStore, key: RecordKeyString): RecordKeyString | undefined {
  const r = store.record(key);
  switch (r?.kind) {
    case "block": {
      const id = r.data.parent.slice(2);
      return r.data.parent.startsWith("b:") ? keyOf("block", id) : r.data.parent.startsWith("d:") ? keyOf("database", id) : undefined;
    }
    case "database":
    case "view":
      return keyOf("block", r.data.blockID);
    case "property":
      return keyOf("database", r.data.databaseID);
    default:
      return undefined;
  }
}

/** Der Eintrag und alles darin. */
function within(store: WorkspaceStore, root: RecordKeyString): Set<RecordKeyString> {
  const views = new Map<string, RecordKeyString[]>();
  for (const v of store.views.values()) {
    for (const at of new Set([v.blockID, v.databaseID])) views.set(at, [...(views.get(at) ?? []), keyOf("view", v.id)]);
  }
  const databases = new Map<string, RecordKeyString[]>();
  for (const d of store.databases.values()) databases.set(d.blockID, [...(databases.get(d.blockID) ?? []), keyOf("database", d.id)]);
  const out = new Set<RecordKeyString>(), open = [root];
  for (let key = open.pop(); key !== undefined; key = open.pop()) {
    if (out.has(key) || !store.record(key)) continue;
    out.add(key);
    const { kind, id } = parseKey(key);
    if (kind === "block") {
      for (const c of store.children("b:" + id)) open.push(keyOf("block", c));
      for (const k of databases.get(id) ?? []) open.push(k);
      for (const k of views.get(id) ?? []) open.push(k);
    } else if (kind === "database") {
      for (const c of store.children("d:" + id)) open.push(keyOf("block", c));
      for (const p of store.propertyRecordsOf(id)) open.push(keyOf("property", p.id));
      for (const k of views.get(id) ?? []) open.push(k);
    }
  }
  return out;
}

export class GoneOnServer {
  private roots = new Set<RecordKeyString>();
  private keys = new Set<RecordKeyString>();
  /** Gefragt wird erst nach dem vollen Abgleich: Bricht er ab, sieht die nächste Runde neu nach. */
  private open = false;

  constructor(private readonly store: WorkspaceStore, private readonly persistence: SqlitePersistence) {
    this.load();
  }

  /** Aus der Datei; ein unlesbarer Wert gilt als leer. */
  load() {
    let v: unknown;
    try {
      v = JSON.parse(this.persistence.meta(GONE_KEY) ?? "null");
    } catch {
      // nichts gemerkt
    }
    const list = (x: unknown) => new Set((Array.isArray(x) ? x : []).filter((k): k is RecordKeyString => typeof k === "string" && k.includes(":")));
    const { roots, keys, open } = (v ?? {}) as { roots?: unknown; keys?: unknown; open?: unknown };
    this.roots = list(roots);
    this.keys = list(keys);
    this.open = open === true;
  }

  private save() {
    this.persistence.setMeta(GONE_KEY, this.keys.size > 0 ? JSON.stringify({ roots: [...this.roots], keys: [...this.keys], ...(this.open ? { open: true } : {}) }) : undefined);
  }

  get size(): number {
    return this.keys.size;
  }

  /** Wartet auf die Entscheidung: selbst, oder weil es in etwas liegt, das wartet. */
  holds(key: RecordKeyString): boolean {
    if (this.keys.size === 0) return false;
    let at: RecordKeyString | undefined = key;
    for (let n = 0; at !== undefined && n < DEPTH; n++) {
      if (this.keys.has(at)) return true;
      at = containerOf(this.store, at);
    }
    return false;
  }

  /**
   * Was hier noch nicht hinausging und am Server in etwas liegt, das es dort einmal gab und nicht mehr gibt.
   * `known`: was der Server nannte (vorhanden, mit bekanntem Zeitpunkt gelöscht oder nicht lesbar); dort entscheidet
   * der Abgleich wie immer. `waiting`: eigene Änderungen, die noch nicht beim Server sind. `sent`: Der Server hatte diesen Eintrag schon.
   */
  find(known: ReadonlySet<RecordKeyString>, waiting: Iterable<RecordKeyString>, sent: (key: RecordKeyString) => boolean): void {
    const roots = new Set([...this.roots].filter((k) => !known.has(k) && this.store.record(k)));
    for (const key of waiting) {
      let top: RecordKeyString | undefined;
      let at: RecordKeyString | undefined = key;
      for (let n = 0; at !== undefined && n < DEPTH && !known.has(at) && this.store.record(at); n++) {
        if (this.keys.has(at) || sent(at)) top = at;
        at = containerOf(this.store, at);
      }
      if (top !== undefined) roots.add(top);
    }
    // Nur die obersten: Liegt eine Stelle in einer anderen, wird einmal nach der äußeren gefragt.
    this.roots = new Set([...roots].filter((k) => {
      let at = containerOf(this.store, k);
      for (let n = 0; at !== undefined && n < DEPTH; n++) {
        if (roots.has(at)) return false;
        at = containerOf(this.store, at);
      }
      return true;
    }));
    this.keys = new Set([...this.keys].filter((k) => !known.has(k)));
    for (const root of this.roots) for (const k of within(this.store, root)) if (!known.has(k)) this.keys.add(k);
    this.open = this.keys.size > 0;
    this.save();
  }

  /** Der volle Abgleich ist durch: Jetzt kann der Nutzer entscheiden. */
  settled(): void {
    if (!this.open) return;
    this.open = false;
    this.save();
  }

  /** Der Server hat diese Einträge doch (wieder): ein anderes Gerät hat sie zurückgeholt. Gibt zurück, was gewartet hatte. */
  arrived(keys: Iterable<RecordKeyString>): RecordKeyString[] {
    const back = [...keys].filter((k) => this.keys.delete(k));
    if (back.length === 0) return back;
    for (const k of back) this.roots.delete(k);
    // Was darin noch fehlt, bekommt seine eigene Frage.
    for (const k of this.keys) {
      const up = containerOf(this.store, k);
      if (this.store.record(k) && (up === undefined || !this.keys.has(up))) this.roots.add(k);
    }
    this.save();
    return back;
  }

  /** Für die Frage an den Nutzer. Was es auch hier nicht mehr gibt, fehlt. */
  items(): GoneItem[] {
    const out: GoneItem[] = [];
    if (this.open) return out;
    for (const key of this.roots) {
      const r = this.store.record(key);
      if (r?.kind === "block") {
        const b = r.data, database = b.type === "databasePage" || b.type === "databaseInline";
        if (isPageLike(b) || database) {
          const db = b.props?.databaseID ? this.store.databases.get(b.props.databaseID) : undefined;
          out.push({ key, kind: database ? "database" : "page", title: plainText(b.text) || plainText(db?.title) });
        } else {
          const page = this.store.containingPage(b.id), home = page === undefined ? undefined : this.store.blocks.get(page);
          out.push({ key, kind: "text", title: plainText(b.text), ...(home ? { page: plainText(home.text) } : {}) });
        }
      } else if (r?.kind === "database") out.push({ key, kind: "database", title: plainText(r.data.title) });
      else if (r) out.push({ key, kind: "text", title: "" });
    }
    return out;
  }

  /**
   * Die Entscheidung. `keep`: alles darin gilt als neue eigene Änderung und geht mit der nächsten Runde hinaus.
   * Sonst wird hier entfernt, was am Server fehlt; was erst danach hineinkam, wird gerettet wie sonst auch.
   */
  decide(chosen: readonly RecordKeyString[], keep: boolean): void {
    const now = chosen.filter((k) => this.roots.has(k));
    if (now.length === 0) return;
    const out = new Set<RecordKeyString>(), remove: RecordKeyString[] = [];
    for (const root of now) {
      this.roots.delete(root);
      for (const k of within(this.store, root)) {
        if (keep || !this.keys.has(k)) out.add(k);
        else remove.push(k);
      }
    }
    const gone = new Set(remove);
    const left = new Set<RecordKeyString>();
    for (const root of this.roots) for (const k of within(this.store, root)) left.add(k);
    // Wurde es inzwischen woandershin geschoben, soll es offenbar bleiben.
    for (const k of this.keys) if (!gone.has(k) && !left.has(k)) out.add(k);
    if (remove.length > 0) this.store.applyRemote([], remove);
    this.release(out, keep);
    this.keys = new Set([...this.keys].filter((k) => left.has(k)));
    this.save();
  }

  /** Als eigene Änderung vormerken; was dabei ohne Ort bliebe, kommt in den Papierkorb, behaltene Seiten nach oben. */
  private release(keys: ReadonlySet<RecordKeyString>, keep: boolean) {
    const here = [...keys].filter((k) => this.store.record(k));
    if (here.length === 0) return;
    const blocks = here.flatMap((k) => (k.startsWith("block:") ? [k.slice(6)] : []));
    this.store.transact("Keep pages", (tx) => {
      for (const k of here) tx.restamp(k);
      if (!keep) return;
      const pages = orphanedBlocks(this.store, blocks).filter((id) => isPageLike(this.store.blocks.get(id)));
      const sk = sortKeys(this.store, "w", { kind: "end" }, pages.length);
      pages.forEach((id, i) => tx.update(id, (b) => { b.parent = "w"; b.sk = sk[i]!; }));
    }, { undoable: false });
    rescueOrphans(this.store, blocks);
  }
}
