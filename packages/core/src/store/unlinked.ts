// BSD-90: unverlinkte Erwähnungen (wie Obsidian/Swift UnlinkedMentions): Stellen, an denen der Titel einer Seite als
// reiner Text vorkommt (ganze Wörter, Groß/klein egal, Titel ab 3 Zeichen), außerhalb der Seite selbst und nicht in
// schon verlinkten Läufen; `linkUnlinkedMention` macht aus der Stelle eine Seiten-Erwähnung (ein Undo-Schritt).
import { runAtOnce, type Work } from "../backup/steps.js";
import type { Block, RichText } from "../model/records.js";
import { isTrashed, titleOf } from "../query/engine.js";
import { containingPage } from "./links.js";
import type { WorkspaceStore } from "./store.js";

export interface UnlinkedMention {
  blockID: string;
  /** Seite, in der die Stelle steht. */
  pageID: string;
  /** Ausschnitt um die Fundstelle. */
  snippet: string;
  /** Lage im reinen Text des Blocks. */
  start: number;
  length: number;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type Run = { t?: string; mention?: unknown; [k: string]: unknown };
const runsOf = (t: RichText | undefined): Run[] => (t === undefined ? [] : typeof t === "string" ? [{ t }] : (t as Run[]));
const PAGE_TYPES = new Set(["page", "databasePage", "databaseInline", "meeting", "transcript"]);

export function unlinkedMentions(store: WorkspaceStore, pageID: string, limit?: number): UnlinkedMention[] {
  return runAtOnce(unlinkedMentionSteps(store, pageID, limit));
}

export function* unlinkedMentionSteps(store: WorkspaceStore, pageID: string, limit = 50): Work<UnlinkedMention[]> {
  const title = titleOf(store, pageID).trim();
  // Ohne eigenen Titel heißt eine Seite nur in der Anzeige „Untitled“: Danach zu suchen fände jedes solche Wort (28.12.2026).
  if (title.length < 3 || title === "Untitled") return [];
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escape(title)}(?![\\p{L}\\p{N}_])`, "giu");
  const out: UnlinkedMention[] = [];
  // ADR 0017 Stufe B: Mit Laden nach Bedarf sucht SQLite die Datei nach einem Stück des Titels ab (das längste aus
  // ASCII-Buchstaben, Ziffern und Leerzeichen – steht unverändert im JSON, Groß/Klein egal); geprüft wird wie immer
  // hier. Hat der Titel kein solches Stück, laufen alle Blöcke durch.
  const piece = (title.match(/[A-Za-z0-9 ]{3,}/g) ?? []).map((s) => s.trim()).filter((s) => s.length >= 3).sort((a, b) => b.length - a.length)[0];
  const matched = new Set<string>();
  yield* store.scanSteps(piece ? [piece] : [], (b) => {
    if (out.length >= limit || matched.has(b.id)) return;
    if (!b.text || PAGE_TYPES.has(b.type) || b.parent.startsWith("d:")) return;
    let offset = 0;
    const full = runsOf(b.text).map((r) => r.t ?? "").join("");
    if (!full.toLowerCase().includes(title.toLowerCase())) return;
    if (!b.parent.startsWith("b:") || b.trashedAt !== undefined) return;
    const parent = b.parent.slice(2), page = containingPage(store, parent);
    if (!page || page === pageID || isTrashed(store, parent)) return;
    for (const r of runsOf(b.text)) {
      const t = r.t ?? "";
      if (!r.mention) {
        for (const m of t.matchAll(re)) {
          matched.add(b.id);
          const start = offset + m.index!;
          out.push({ blockID: b.id, pageID: page, start, length: m[0].length, snippet: snippet(full, start, m[0].length) });
        }
      }
      offset += t.length;
    }
  }, { ignoreCase: true });
  return out.slice(0, limit);
}

function snippet(text: string, start: number, length: number, around = 40): string {
  const a = Math.max(0, start - around), z = Math.min(text.length, start + length + around);
  return (a > 0 ? "…" : "") + text.slice(a, z).replace(/\s+/g, " ") + (z < text.length ? "…" : "");
}

/** Stelle `start`/`length` im Block zu einer Erwähnung von `pageID` machen. Falsch, wenn sie nicht (mehr) passt. */
export function linkUnlinkedMention(store: WorkspaceStore, blockID: string, start: number, length: number, pageID: string): boolean {
  const b = store.blocks.get(blockID);
  if (!b || !store.blocks.has(pageID)) return false;
  const runs = runsOf(b.text);
  const out: Run[] = [];
  let offset = 0, done = false;
  for (const r of runs) {
    const t = r.t ?? "";
    const end = offset + t.length;
    if (!done && !r.mention && start >= offset && start + length <= end) {
      const a = start - offset;
      const { t: _t, ...rest } = r;
      if (a > 0) out.push({ ...rest, t: t.slice(0, a) });
      out.push({ ...rest, t: t.slice(a, a + length), mention: { page: { _0: pageID } } });
      if (a + length < t.length) out.push({ ...rest, t: t.slice(a + length) });
      done = true;
    } else out.push(r);
    offset = end;
  }
  if (!done) return false;
  store.transact("Link mention", (tx) => tx.update(blockID, (x: Block) => { x.text = out as RichText; }));
  return true;
}
