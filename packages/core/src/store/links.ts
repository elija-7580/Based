// Backlinks: welche Seiten erwähnen oder verlinken eine Seite? Portiert aus Swift Store/PageOps.swift
// (`linkedPages`, `reindexLinks`, `backlinks(to:)`): ein Index Block → Zielseiten und Zielseite → Blöcke, der
// inkrementell nachgeführt wird. Der Store-Host hält ihn im Worker (nie ein Scan aller Blöcke im Hauptthread).
import { titleOf } from "../query/rows.js";
import { isTrashed } from "./trashed.js";
import type { Block, RichText } from "../model/records.js";
import { pageIDFromLink } from "../interop/page-link.js";
import { objectLink, parseObjectLink } from "../model/objectLink.js";
import { readMentions } from "../model/mentionText.js";
import { isPageLike } from "./pages.js";
import { liveScan } from "./live.js";
import { parseKey, type RecordKeyString, type StoreChange, type WorkspaceStore } from "./store.js";

/** Ziel einer Adresse `based:…` in die Menge legen. */
function addLinked(link: string, into: Set<string>): void {
  // Seiten-Links wie bisher (alte Formen, Notion-IDs ohne Striche); andere Arten mit ihrer ID
  const obj = parseObjectLink(link);
  const id = obj?.type === "notion" ? "notion:" + obj.id : obj && obj.type !== "page" ? obj.id : pageIDFromLink(link);
  if (id) into.add(id);
  // Abnahme G-3: `pageIDFromLink` schreibt eine UUID klein (Notion), eigene Seiten tragen sie groß. Die Kennung, wie
  // sie in der Adresse steht, zählt deshalb auch – sonst fände eine Seite ihre Erwähnung nicht.
  if (obj?.type === "page" && obj.id !== id) into.add(obj.id);
}

/**
 * Seiten und Dinge, die ein Text erwähnt: Seiten-Erwähnungen, `based://page/<id>`-Links und (Objekt-Vertrag, Etappe 3,
 * 12.12.2026) jede Adresse `based://<art>/<id>` – als Link oder als Link-Erwähnung. Personen, Calls, Dateien und
 * Agenten sind Blöcke; so findet „Erwähnt in“ sie mit demselben Index wie Seiten.
 */
export function mentionedPages(t: RichText | undefined, into: Set<string> = new Set()): Set<string> {
  if (t === undefined || typeof t === "string") return into;
  for (const run of t) {
    const m = run.mention as { page?: { _0?: unknown }; link?: { _0?: unknown } } | undefined;
    if (m?.page && typeof m.page._0 === "string") into.add(m.page._0);
    for (const link of [run.m?.link, m?.link?._0]) {
      if (typeof link === "string" && link.startsWith("based:")) addLinked(link, into);
    }
  }
  return into;
}

/** Seiten, auf die ein Block verweist (Erwähnungen, Link-to-page, Tabellenzellen, Text-Eigenschaften). */
export function linkedPages(b: Block): Set<string> {
  const out = mentionedPages(b.text);
  const target = b.props?.linkTarget;
  if (typeof target === "string" && target !== "") out.add(target);
  for (const c of b.props?.cells ?? []) mentionedPages(c as RichText, out);
  if (b.props?.caption !== undefined) mentionedPages(b.props.caption as RichText, out);
  for (const v of Object.values(b.values ?? {})) {
    const text = (v as { text?: { _0?: RichText } } | undefined)?.text;
    if (!text || text._0 === undefined) continue;
    // Abnahme G-3: Eine Textzelle nennt ein Ding auch in der Klartextform `[Titel](based://<art>/<id>)` (Wert als
    // String, z. B. von einem Agenten geschrieben); die Zelle selbst schreibt Läufe mit Link.
    if (typeof text._0 === "string") { for (const m of readMentions(text._0)) addLinked(objectLink(m.ref), out); }
    else mentionedPages(text._0, out);
  }
  return out;
}

/** Die Seite, auf der ein Block steht (er selbst, wenn er eine Seite ist); Zeilen-Inhalte gehören zur Zeile. */
export function containingPage(store: WorkspaceStore, id: string): string | undefined {
  let cur = store.blocks.get(id);
  for (let n = 0; cur && n < 10_000; n++) {
    if (isPageLike(cur)) return cur.id;
    if (!cur.parent.startsWith("b:")) return undefined;
    cur = store.blocks.get(cur.parent.slice(2));
  }
  return undefined;
}

/** Was im JSON eines Blocks stehen muss, damit `linkedPages` etwas finden kann (Erwähnung, based:-Link, Link-to-page). */
export const LINK_HINTS = ['"mention"', "based:", '"linkTarget"'] as const;

export class LinkIndex {
  private targets = new Map<string, Set<string>>(); // Block → Zielseiten
  private sources = new Map<string, Set<string>>(); // Zielseite → Blöcke

  static fromStore(store: WorkspaceStore): LinkIndex {
    const idx = new LinkIndex();
    // Nur Blöcke, die überhaupt verweisen können – mit Laden nach Bedarf direkt aus der Datei, ohne den Workspace
    // in den Speicher zu holen (ADR 0017 Stufe B). `linkedPages` prüft genau; die Texte hier sind nur der Vorfilter.
    store.scanBlocks(LINK_HINTS, (b) => idx.reindex(b.id, b));
    return idx;
  }

  /** Einen Block neu einordnen (`undefined` = gelöscht). */
  reindex(id: string, b: Block | undefined): void {
    const next = b ? linkedPages(b) : new Set<string>();
    const prev = this.targets.get(id);
    if (prev) {
      for (const t of prev) {
        if (next.has(t)) continue;
        const s = this.sources.get(t);
        s?.delete(id);
        if (s && s.size === 0) this.sources.delete(t);
      }
    }
    for (const t of next) {
      if (prev?.has(t)) continue;
      let s = this.sources.get(t);
      if (!s) this.sources.set(t, (s = new Set()));
      s.add(id);
    }
    if (next.size) this.targets.set(id, next);
    else this.targets.delete(id);
  }

  /** Geänderte Records nachführen (Schlüssel aus `StoreChange.keys`). */
  apply(store: WorkspaceStore, keys: Iterable<RecordKeyString>): void {
    for (const key of keys) {
      const { kind, id } = parseKey(key);
      if (kind === "block") this.reindex(id, store.blocks.get(id));
    }
  }

  /** Alle Blöcke, die auf irgendetwas verweisen. */
  linkingBlocks(): string[] {
    return [...this.targets.keys()];
  }

  /** Blöcke, die auf `pageID` verweisen. */
  sourcesOf(pageID: string): ReadonlySet<string> {
    return this.sources.get(pageID) ?? new Set();
  }

  /**
   * Seiten, die `pageID` erwähnen oder verlinken: ohne die Seite selbst, ohne Papierkorb, nach Titel sortiert
   * (wie Swift `backlinks(to:)`).
   */
  backlinks(store: WorkspaceStore, pageID: string): string[] {
    const pages = new Set<string>();
    for (const src of this.sourcesOf(pageID)) {
      const b = store.blocks.get(src);
      if (!b || b.trashedAt !== undefined) continue;
      // Verbindung zwischen zwei Seitenkarten auf einem Board: die Quelle ist die Seite der ersten Karte.
      const from = (b.props as { linkSource?: unknown } | undefined)?.linkSource;
      const page = typeof from === "string" && from !== "" ? from : containingPage(store, src);
      if (!page || page === pageID || pages.has(page) || isTrashed(store, page)) continue;
      pages.add(page);
    }
    return [...pages].sort((a, b) => titleOf(store, a).localeCompare(titleOf(store, b), undefined, { sensitivity: "base" }) || (a < b ? -1 : 1));
  }
}

export const heldLinks = liveScan(LINK_HINTS, () => {
  const index = new LinkIndex();
  return { index, apply: (s: WorkspaceStore, change: StoreChange) => index.apply(s, change.keys) };
}, (s, b) => s.index.reindex(b.id, b));

/** Wie `backlinksTo`, mit einem Index, der dem Store folgt: für alles, was wiederholt fragt (Werkzeuge der Agenten). */
export function heldBacklinks(store: WorkspaceStore, pageID: string): string[] {
  return heldLinks(store)?.index.backlinks(store, pageID) ?? backlinksTo(store, pageID);
}

/** Backlinks ohne gehaltenen Index (kleine Stores, Tests). */
export function backlinksTo(store: WorkspaceStore, pageID: string): string[] {
  return LinkIndex.fromStore(store).backlinks(store, pageID);
}
