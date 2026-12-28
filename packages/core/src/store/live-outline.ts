// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Die Gliederung der Seitenleiste für Werkzeuge, die sie blätternd lesen (`get_workspace view=tree`): gebaut mit
// `buildOutline`, danach behalten, bis sich etwas ändert, das sie ausmacht. Text in Seiten, Zeilen und Werte gehören
// nicht dazu. Im Zweifel wird neu gebaut, nie geraten.
import type { Block } from "../model/records.js";
import { liveState } from "./live.js";
import { buildOutline, structureSignature, type Outline, type OutlineNode } from "./outline.js";
import { isPageLike } from "./pages.js";
import { parseKey, type StoreChange, type WorkspaceStore } from "./store.js";

/** Ohne Papierkorb und ohne Art der Datenbank: beide hängen an mehr (Zeilen, Titel, Properties) und stehen hier nicht. */
export interface SidebarTree extends Pick<Outline, "workspaceName" | "sections" | "children" | "favorites"> {
  nodes: Record<string, Omit<OutlineNode, "libraryType">>;
}

const isRowBlock = (b: Block) => b.parent.startsWith("d:");
/** Was die Gliederung von einem Block liest: seine Lage und seine Datenbank (gehört sie ihm?). */
const signature = (b: Block) => `${isRowBlock(b) ? `${b.type}\u0001${b.trashedAt ?? ""}` : structureSignature(b)}\u0001${b.props?.databaseID ?? ""}`;
const isEntry = (b: Block) => isPageLike(b) || b.type === "databaseInline";

class LiveTree {
  private tree: Outline | undefined;
  /** Seiten, Datenbanken und die Blöcke über ihnen (Toggles, Spalten …), wie sie beim Bauen waren. */
  private readonly seen = new Map<string, Block>();

  get(store: WorkspaceStore): SidebarTree {
    if (this.tree) return this.tree;
    this.seen.clear();
    for (const b of store.skeletonBlocks()) {
      if (isRowBlock(b) || this.seen.has(b.id)) continue;
      this.seen.set(b.id, b);
      for (let p = b.parent; p.startsWith("b:") && !this.seen.has(p.slice(2)); ) {
        const above = store.blocks.get(p.slice(2));
        if (!above) break;
        this.seen.set(above.id, above);
        p = above.parent;
      }
    }
    // Ein Favorit kann eine Datenbankzeile sein (oder in einer liegen): dann zählt auch der Weg über ihr.
    for (const id of store.workspace.favorites) {
      let b = store.blocks.get(id);
      for (let n = 0; b && n < 1000; n++) {
        this.seen.set(b.id, b);
        const above: string | undefined = b.parent.startsWith("d:") ? store.databases.get(b.parent.slice(2))?.blockID : b.parent.startsWith("b:") ? b.parent.slice(2) : undefined;
        b = above === undefined ? undefined : store.blocks.get(above);
      }
    }
    return (this.tree = buildOutline(store));
  }

  apply(store: WorkspaceStore, change: StoreChange): void {
    if (this.tree && this.touches(store, change)) this.tree = undefined;
  }

  private touches(store: WorkspaceStore, change: StoreChange): boolean {
    if (change.moved?.length) return true;
    for (const key of change.keys) {
      if (change.notified?.includes(key)) continue;
      const { kind, id } = parseKey(key);
      if (kind === "view" || kind === "property") continue;
      if (kind !== "block") return true;
      const now = store.blocks.get(id), before = this.seen.get(id);
      if (!now) { if (before) return true; continue; }
      if (before) { if (signature(before) !== signature(now)) return true; continue; }
      if (store.workspace.favorites.includes(id)) return true;
      // Neuer Eintrag, oder ein Block, der über schon vorhandenen Seiten liegt (seine Kinder kamen vor ihm an).
      if ((isEntry(now) && !isRowBlock(now)) || (change.created?.has(key) && store.children("b:" + id).length > 0)) return true;
    }
    return false;
  }
}

const heldTree = liveState(() => new LiveTree());

/** Wie `buildOutline`, ohne Papierkorb und Datenbank-Art; ungeänderte Workspaces bauen nur einmal. Nur lesen. */
export function sidebarTree(store: WorkspaceStore): SidebarTree {
  return heldTree(store)?.get(store) ?? buildOutline(store);
}
