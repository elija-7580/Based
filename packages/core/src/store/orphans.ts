// BSD-104 (TS-Port von Swift Store/OrphanRescue.swift, BSD-437): Blöcke, deren Elternteil nach einem Sync fehlt (z. B. die
// Elternseite wurde auf einem Gerät endgültig gelöscht, während ein anderes Gerät ein Kind später bearbeitete: das
// neuere Kind gewinnt gegen den älteren Tombstone, das Elternteil nicht). So ein Block ist im Store, aber nirgends
// erreichbar. `rescueOrphans` macht ihn im Papierkorb sichtbar: Seiten (und Zeilen ohne Datenbank) kommen nach oben
// und in den Papierkorb; andere Blöcke in eine Sammelseite „Recovered blocks“, die selbst im Papierkorb liegt.
// Wiederherstellen bringt sie zurück. Nichts wird gelöscht.
import type { RecordKeyString, Tx, WorkspaceStore } from "./store.js";
import type { Block, WireRecord } from "../model/records.js";
import { isPageLike, sortKeys } from "./pages.js";

/** Feste ID der Sammelseite: Geräte, die dieselben Waisen retten, landen bei einer Seite (Last-Writer-Wins). */
export const RECOVERED_BLOCKS_PAGE_ID = "recovered-blocks";

/** Blöcke unter `candidates`, deren Elternblock bzw. Datenbank fehlt (Blöcke darin kommen mit, sind nicht gelistet). */
export function orphanedBlocks(store: WorkspaceStore, candidates: Iterable<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of candidates) {
    if (seen.has(id)) continue;
    seen.add(id);
    const b = store.blocks.get(id);
    if (!b || b.parent === "w") continue;
    if (b.parent.startsWith("b:") ? !store.blocks.has(b.parent.slice(2)) : !store.databases.has(b.parent.slice(2))) out.push(id);
  }
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Kandidaten nach einem Remote-Stapel: die angekommenen Blöcke und die Kinder angekommener Löschungen. */
export function orphanCandidates(store: WorkspaceStore, records: readonly WireRecord[], deletions: readonly RecordKeyString[]): string[] {
  const ids: string[] = [];
  for (const r of records) if (r.kind === "block") ids.push(r.data.id);
  for (const k of deletions) {
    const i = k.indexOf(":");
    const kind = k.slice(0, i), id = k.slice(i + 1);
    if (kind === "block") for (const c of store.children("b:" + id)) ids.push(c);
    else if (kind === "database") for (const c of store.children("d:" + id)) ids.push(c); // BSD-435: kein Spread bei 100 000 Zeilen
  }
  return ids;
}

/** Der Block über `b`: Elternblock oder, bei einer Zeile, der Block ihrer Datenbank. */
function above(store: WorkspaceStore, b: Block): string | undefined {
  if (b.parent.startsWith("b:")) return b.parent.slice(2);
  return b.parent.startsWith("d:") ? store.databases.get(b.parent.slice(2))?.blockID : undefined;
}

/**
 * Kreise über `candidates`: Zwei Geräte schieben ohne Verbindung Seite X in Y und Y in X. Jedes für sich ist erlaubt,
 * zusammen hängen beide nur noch aneinander und sind von oben nicht mehr erreichbar. Je Kreis kommt genau ein Block
 * zurück, auf jedem Gerät derselbe (Seite vor Inline-Datenbank vor anderem Block, dann die kleinste ID).
 */
export function cyclicBlocks(store: WorkspaceStore, candidates: Iterable<string>): string[] {
  const out: string[] = [];
  const checked = new Set<string>();
  const rank = (b: Block) => (b.parent.startsWith("d:") ? 3 : isPageLike(b) ? 0 : b.type === "databaseInline" ? 1 : 2);
  for (const start of candidates) {
    const path: Block[] = [];
    const at = new Map<string, number>();
    let b = checked.has(start) ? undefined : store.blocks.get(start);
    while (b && !checked.has(b.id)) {
      const first = at.get(b.id);
      if (first !== undefined) {
        out.push(path.slice(first).reduce((x, y) => (rank(y) - rank(x) || (y.id < x.id ? -1 : 1)) < 0 ? y : x).id);
        break;
      }
      at.set(b.id, path.length);
      path.push(b);
      const up = above(store, b);
      b = up === undefined ? undefined : store.blocks.get(up);
    }
    for (const p of path) checked.add(p.id);
  }
  return out;
}

/** Seiten und Blöcke, die in einem Block liegen (keine Datenbankzeilen): Ausgangspunkte für die Suche im ganzen Workspace. */
export function* nestedPages(store: WorkspaceStore): IterableIterator<string> {
  for (const b of store.skeletonBlocks()) if (b.parent.startsWith("b:")) yield b.id;
}

/**
 * Löst Kreise unter `candidates` auf: Eine Seite des Kreises kommt nach oben in den Workspace (nicht in den
 * Papierkorb, gelöscht hat sie niemand), ein Kreis nur aus Blöcken in „Recovered blocks“. Gibt die bewegten IDs zurück.
 */
export function breakCycles(store: WorkspaceStore, candidates: Iterable<string>, now = store.now()): string[] {
  if (store.isReadOnly) return [];
  const ids = cyclicBlocks(store, candidates);
  if (ids.length === 0) return [];
  const isTop = (id: string) => { const b = store.blocks.get(id); return isPageLike(b) || b?.type === "databaseInline"; };
  const tops = ids.filter(isTop), loose = ids.filter((id) => !isTop(id));
  store.transact("Separate pages moved into each other", (tx) => {
    const keys = sortKeys(store, "w", { kind: "end" }, tops.length + 1);
    tops.forEach((id, i) => tx.update(id, (b) => {
      b.parent = "w";
      b.sk = keys[i]!;
      if (b.type === "databaseInline") b.type = "databasePage";
    }));
    collectLoose(store, tx, loose, keys[tops.length]!, now);
  }, { undoable: false });
  return ids;
}

/** Blöcke ohne eigene Seite in die Sammelseite „Recovered blocks“ (im Papierkorb); legt sie bei Bedarf an. */
function collectLoose(store: WorkspaceStore, tx: Tx, loose: readonly string[], sk: string, now: number) {
  if (loose.length === 0) return;
  const holder = RECOVERED_BLOCKS_PAGE_ID;
  // Eine vorhandene Sammelseite bleibt, wo sie ist (im Papierkorb oder wohin der Nutzer sie geholt hat).
  if (!tx.block(holder)) {
    tx.put({ kind: "block", data: { id: holder, type: "page", parent: "w", sk, text: "Recovered blocks", createdAt: now, updatedAt: now,
      ...(store.userID != null ? { createdBy: store.userID } : {}), trashedAt: now } });
  }
  const keys = sortKeys(store, "b:" + holder, { kind: "end" }, loose.length);
  loose.forEach((id, i) => tx.update(id, (b) => { b.parent = "b:" + holder; b.sk = keys[i]!; }));
}

/**
 * Waisen unter `candidates` in den Papierkorb (siehe oben). Eine Transaktion, kein Undo, als lokale Änderung
 * gespeichert (andere Geräte bekommen denselben, sichtbaren Stand). Gibt die geretteten Block-IDs zurück.
 */
export function rescueOrphans(store: WorkspaceStore, candidates: Iterable<string>, now = store.now()): string[] {
  const orphans = orphanedBlocks(store, candidates);
  if (orphans.length === 0 || store.isReadOnly) return [];
  const pages = orphans.filter((id) => isPageLike(store.blocks.get(id)));
  const loose = orphans.filter((id) => !isPageLike(store.blocks.get(id)));
  store.transact("Recover orphaned blocks", (tx) => {
    const topKeys = sortKeys(store, "w", { kind: "end" }, pages.length + (loose.length > 0 && !tx.block(RECOVERED_BLOCKS_PAGE_ID) ? 1 : 0));
    pages.forEach((id, i) => {
      tx.update(id, (b) => {
        b.parent = "w";
        b.sk = topKeys[i]!;
        if (b.props?.teamspace !== undefined) {
          delete b.props.teamspace;
          if (Object.keys(b.props).length === 0) delete b.props;
        }
        if (b.trashedAt === undefined) b.trashedAt = now;
      });
    });
    collectLoose(store, tx, loose, topKeys[pages.length]!, now);
  }, { undoable: false });
  return orphans;
}
