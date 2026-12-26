// BSD-163 / BSD-62: lokaler Index für „Suche nach Bedeutung“ und „Verwandte Seiten“. Seiten werden in Abschnitte
// (~800 Zeichen entlang der Blöcke) geteilt. Standard-Backend: TF-IDF-Vektoren (gestemmt, Stoppwörter weg,
// Kosinus) – deterministisch, ohne Modell, ohne Netz. Ein lokales Embedding-Modell (`TextEmbedder`) kann die
// Vektoren ersetzen, sobald es eines gibt, das ohne Laufzeit-Download auskommt (Produktfrage, siehe Bericht).
import { runAtOnce, type Work } from "@based/core";
import { termCounts, tokenize } from "./text.js";

/** Austauschbares lokales Embedding-Modell (gleiche Schnittstelle für Router und Suche). */
export interface TextEmbedder {
  /** Name des Modells: Vektoren verschiedener Modelle sind nicht vergleichbar. */
  readonly id: string;
  /** `kind`: Abschnitte („passage“, Standard) oder Suchanfragen („query“) – manche Modelle (E5) unterscheiden das. */
  embed(texts: readonly string[], signal?: AbortSignal, kind?: EmbedKind): Promise<Float32Array[]>;
}

export type EmbedKind = "query" | "passage";

export interface SemanticHit {
  pageID: string;
  score: number;
  snippet: string;
}

interface Chunk {
  pageID: string;
  text: string;
  tf: Map<string, number>;
}

export const SECTION_CHARS = 800;

/** Texte (je Block) zu Abschnitten von etwa `max` Zeichen zusammenfassen. */
export function chunkTexts(texts: readonly string[], max = SECTION_CHARS): string[] {
  const out: string[] = [];
  let cur = "";
  for (const t of texts) {
    const s = t.trim();
    if (!s) continue;
    if (cur && cur.length + s.length > max) {
      out.push(cur);
      cur = "";
    }
    cur = cur ? cur + "\n" + s : s;
  }
  if (cur) out.push(cur);
  return out;
}

/** So viele Seiten vergleicht eine Suche in einem Stück. */
const SEARCH_BATCH = 64;

/** Die Wörter einer ganzen Seite. */
function mergedTerms(chunks: readonly Chunk[]): ReadonlyMap<string, number> {
  if (chunks.length === 1) return chunks[0]!.tf;
  const m = new Map<string, number>();
  for (const c of chunks) for (const [t, f] of c.tf) m.set(t, (m.get(t) ?? 0) + f);
  return m;
}

export class LocalSemanticIndex {
  private pages = new Map<string, Chunk[]>();
  private titles = new Map<string, string>();
  private df = new Map<string, number>();
  private chunkCount = 0;

  get size() {
    return this.pages.size;
  }

  has(pageID: string) {
    return this.pages.has(pageID);
  }

  /** Eine Seite (neu) aufnehmen: Titel zählt im ersten Abschnitt mit. */
  setPage(pageID: string, title: string, sections: readonly string[]) {
    this.removePage(pageID);
    const texts = sections.length > 0 ? sections : [""];
    const chunks = texts.map((text, i) => {
      const tf = termCounts(tokenize((i === 0 ? title + " " + title + "\n" : "") + text));
      return { pageID, text, tf };
    }).filter((c) => c.tf.size > 0);
    if (chunks.length === 0) return;
    this.weights.clear();
    this.pages.set(pageID, chunks);
    this.titles.set(pageID, title);
    for (const c of chunks) for (const t of c.tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    this.chunkCount += chunks.length;
  }

  /** Abschnitte einer Seite (für das Neuordnen mit einem Embedding-Modell, BSD-231 Teil 3b). */
  chunks(pageID: string): string[] {
    return (this.pages.get(pageID) ?? []).map((c) => c.text);
  }

  removePage(pageID: string) {
    const old = this.pages.get(pageID);
    if (!old) return;
    this.weights.clear();
    for (const c of old) {
      for (const t of c.tf.keys()) {
        const n = (this.df.get(t) ?? 1) - 1;
        if (n <= 0) this.df.delete(t);
        else this.df.set(t, n);
      }
    }
    this.chunkCount -= old.length;
    this.pages.delete(pageID);
    this.titles.delete(pageID);
  }

  /** Gewichte der Wörter; gilt bis zur nächsten Änderung am Index. */
  private weights = new Map<string, number>();

  private idf(t: string): number {
    let w = this.weights.get(t);
    if (w === undefined) this.weights.set(t, w = Math.log(1 + this.chunkCount / (1 + (this.df.get(t) ?? 0))));
    return w;
  }

  private weight(t: string, f: number): number {
    return (f === 1 ? 1 : 1 + Math.log(f)) * this.idf(t);
  }

  /** Gewichteter, normierter Vektor (sublineare TF × IDF). */
  private vector(tf: ReadonlyMap<string, number>): Map<string, number> {
    const v = new Map<string, number>();
    let norm = 0;
    for (const [t, f] of tf) {
      const w = this.weight(t, f);
      v.set(t, w);
      norm += w * w;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [t, w] of v) v.set(t, w / norm);
    return v;
  }

  /** `dot(v, vector(tf))`, ohne den zweiten Vektor zu bauen: das liefe je Suche für jeden Abschnitt des Workspace. */
  private similarity(v: ReadonlyMap<string, number>, tf: ReadonlyMap<string, number>): number {
    let d = 0;
    if (v.size <= tf.size) for (const [t, w] of v) { const f = tf.get(t); if (f) d += w * this.weight(t, f); }
    else for (const [t, f] of tf) { const w = v.get(t); if (w) d += w * this.weight(t, f); }
    if (d === 0) return 0;
    let norm = 0;
    for (const [t, f] of tf) { const w = this.weight(t, f); norm += w * w; }
    return d / (Math.sqrt(norm) || 1);
  }

  /** Seiten nach Bedeutung (bester Abschnitt je Seite). */
  search(query: string, limit = 10, exclude?: ReadonlySet<string>): SemanticHit[] {
    return runAtOnce(this.searchSteps(query, limit, exclude));
  }

  /** Wie `search`, in Stücken; Änderungen dazwischen zählen ab der Stelle, an der sie den Durchlauf treffen. */
  *searchSteps(query: string, limit = 10, exclude?: ReadonlySet<string>): Work<SemanticHit[]> {
    const q = tokenize(query);
    if (q.length === 0) return [];
    const qv = this.vector(termCounts(q));
    const best = new Map<string, SemanticHit>();
    let n = 0;
    for (const [pageID, chunks] of this.pages) {
      if (++n % SEARCH_BATCH === 0) yield;
      if (exclude?.has(pageID)) continue;
      for (const c of chunks) {
        const s = this.similarity(qv, c.tf);
        if (s <= 0) continue;
        const cur = best.get(pageID);
        if (!cur || s > cur.score) best.set(pageID, { pageID, score: s, snippet: snippetOf(c.text) });
      }
    }
    return [...best.values()].sort((a, b) => b.score - a.score || (a.pageID < b.pageID ? -1 : 1)).slice(0, limit);
  }

  /** Verwandte Seiten: Ähnlichkeit des ganzen Seitenvektors (ohne die Seite selbst). */
  related(pageID: string, limit = 5, minScore = 0.05): SemanticHit[] {
    return runAtOnce(this.relatedSteps(pageID, limit, minScore));
  }

  /** Wie `related`, in Stücken. */
  *relatedSteps(pageID: string, limit = 5, minScore = 0.05): Work<SemanticHit[]> {
    const chunks = this.pages.get(pageID);
    if (!chunks) return [];
    const pv = this.vector(mergedTerms(chunks));
    const out: SemanticHit[] = [];
    let n = 0;
    // Über die Kennungen von jetzt: Eine Seite, die sich in einer Pause ändert, wandert in `pages` ans Ende und käme doppelt.
    for (const other of [...this.pages.keys()]) {
      if (++n % SEARCH_BATCH === 0) yield;
      const cs = this.pages.get(other);
      if (!cs || other === pageID) continue;
      const s = this.similarity(pv, mergedTerms(cs));
      if (s >= minScore) out.push({ pageID: other, score: s, snippet: snippetOf(cs[0]!.text) });
    }
    return out.sort((a, b) => b.score - a.score || (a.pageID < b.pageID ? -1 : 1)).slice(0, limit);
  }
}

const snippetOf = (s: string) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > 160 ? flat.slice(0, 159) + "…" : flat;
};

export { EmbeddingCache, relatedByMeaning, rerankByMeaning, type RerankCandidate } from "./rerank.js";
