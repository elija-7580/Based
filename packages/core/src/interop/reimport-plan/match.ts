// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zuordnung alt → neu. Reihenfolge der Belege: überlebende Notion-ID, gleicher Titel unter demselben Elternteil,
// gleicher Titel mit ähnlichem Inhalt oder gleichen Werten, zuletzt ähnlicher Inhalt allein (umbenannt). Es wird nie
// aus Reihenfolge oder Anzahl geraten: Bleiben mehrere Kandidaten oder mehrere Anwärter gleich gut, ist das Ergebnis
// `ambiguous`. Alle Suchen laufen über Indizes; Vergleiche Paar für Paar gibt es nur in kleinen Kandidatenlisten.
import type { Block, RichText } from "../../model/records.js";
import { notionIDInName, notionUUID } from "../importids.js";
import { loose, propertyHead, sameCell, type Cell, type Entity, type Snapshot } from "./snapshot.js";
import type { Confidence, MatchReason } from "./types.js";

export interface Match {
  confidence: Confidence;
  reasons: MatchReason[];
  id?: string;
  candidates: string[];
  candidateCount: number;
  coverage?: number;
  values?: number;
}

/** Kleinste Ähnlichkeit, ab der Inhalt als Beleg zählt, und Abstand zum Zweitbesten. */
const GOOD = 0.6, MARGIN = 0.15;
/** Mehr Kandidaten als das werden nur noch über gemeinsame seltene Zeilen eingegrenzt. */
const PAIRWISE = 400;
/** Ein Titelanfang, der so oft passt, ist keiner. */
const PREFIXES = 40;
/** Eine Zeile, die auf so vielen neuen Seiten steht, sagt nichts mehr über die Herkunft. */
const COMMON = 20;
const PASSES = 8;

type Pool = Map<string, string[]>;
const add = (m: Pool, k: string, v: string) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Wortpaare eines Textes (einzelne Wörter bei einwortigen Zeilen): unabhängig davon, wie er in Blöcke zerfällt. */
function grams(texts: Iterable<string>): Set<number> {
  const out = new Set<number>();
  for (const t of texts) for (const line of t.split("\n")) {
    const words = line.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu);
    if (!words) continue;
    if (words.length === 1) out.add(hash(words[0]!));
    for (let i = 1; i < words.length; i++) out.add(hash(words[i - 1] + " " + words[i]));
  }
  return out;
}

export interface Similarity { score: number | undefined; coverage: number | undefined; values: number | undefined; shared: number; size: number }

export class Matcher {
  readonly result = new Map<string, Match>();
  private byLoose: Pool = new Map();
  private byParent: Pool = new Map();
  private byID = new Map<string, string>();
  private features = new Map<string, string[]>();
  private sortedTitles: [string, string][] = [];
  /** Zeilentitel → neue Datenbanken, in denen er vorkommt. */
  private rowTitles = new Map<string, Set<string>>();
  private dbRows = new Map<Snapshot, Map<string, Set<string>>>();
  private gramCache = new Map<Entity, Set<number>>();
  private columnCache = new Map<string, Set<string>>();
  private headCache = new Map<string, ReturnType<typeof propertyHead>>();
  private taken = new Map<string, string>();
  private links: Pool = new Map();
  private oldTitleCount = new Map<string, number>();
  private pool: Entity[];

  constructor(private old: Snapshot, private fresh: Snapshot, eligible: (e: Entity) => boolean,
    /** In Based geänderte Zeilen: ihre Werte taugen nicht mehr als Beleg, welche von mehreren gleichnamigen sie sind. */
    private touched: (e: Entity) => boolean = () => false) {
    this.pool = [...old.entities.values()].filter((e) => !e.trashed && eligible(e));
    this.index();
  }

  private index() {
    for (const s of [this.old, this.fresh]) {
      const rows = new Map<string, Set<string>>();
      for (const e of s.entities.values()) {
        if (e.kind !== "row" || e.trashed || e.loose === "") continue;
        const l = rows.get(e.databaseID!);
        if (l) l.add(e.loose); else rows.set(e.databaseID!, new Set([e.loose]));
      }
      this.dbRows.set(s, rows);
    }
    for (const e of this.fresh.entities.values()) {
      if (e.trashed) continue;
      this.byID.set(e.id.toLowerCase(), e.id);
      if (e.loose !== "") add(this.byLoose, e.loose, e.id);
      add(this.byParent, (e.parent ?? "") + "\u0000" + e.loose, e.id);
      if (e.loose.length >= 12) this.sortedTitles.push([e.loose, e.id]);
      if (e.kind === "row" && e.loose !== "") {
        const l = this.rowTitles.get(e.loose);
        if (l) l.add(e.databaseID!); else this.rowTitles.set(e.loose, new Set([e.databaseID!]));
      }
      for (const f of this.featuresOf(e)) add(this.features, f, e.id);
    }
    this.sortedTitles.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (const e of this.pool) if (e.loose !== "") this.oldTitleCount.set(e.loose, (this.oldTitleCount.get(e.loose) ?? 0) + 1);
    for (const b of this.old.blocks.values()) this.collectLinks(b);
  }

  /** Unterscheidende Merkmale: ganze Zeilen und Werte. */
  private featuresOf(e: Entity): Set<string> {
    const out = new Set<string>();
    for (const l of e.lines) { const k = loose(l.text); if (k.length >= 8) out.add(k); }
    for (const [name, c] of e.cells) if (c.key.length >= 4) out.add(name + "=" + c.key);
    return out;
  }

  /** Stehen gebliebene Notion-Adressen und Dateinamen: „Titel“ → Notion-ID. */
  private collectLinks(b: Block) {
    const note = (label: string, target: string) => {
      const id = notionIDInName(target);
      const at = id === undefined ? undefined : this.byID.get(id);
      if (at === undefined) return;
      const slug = target.slice(target.lastIndexOf("/") + 1).replace(/[?#].*$/, "").replace(/\.(?:md|csv|html)$/i, "").replace(/(?:%20|[\s_-])*[0-9a-f-]{32,36}$/i, "");
      let name = slug;
      try { name = decodeURIComponent(slug); } catch { /* Name bleibt kodiert */ }
      for (const t of new Set([loose(label), loose(name)])) if (t !== "" && !this.links.get(t)?.includes(at)) add(this.links, t, at);
    };
    const scan = (t: RichText | undefined) => {
      if (t === undefined) return;
      const whole = typeof t === "string" ? t : t.map((r) => r.t ?? "").join("");
      if (typeof t !== "string") for (const r of t) if (r.m?.link !== undefined && /[0-9a-f]{12}/i.test(r.m.link)) note(r.t ?? "", r.m.link);
      if (whole.includes("(")) for (const m of whole.matchAll(/([^,()\n]+?)\s*\(([^()\s]+[0-9a-f]{32}\.(?:md|csv|html))\)/gi)) note(m[1]!, m[2]!);
    };
    scan(b.text);
    scan(b.props?.caption);
    for (const c of b.props?.cells ?? []) scan(c);
    for (const v of Object.values(b.values ?? {})) scan((v as { text?: { _0?: RichText } }).text?._0);
  }

  private gramsOf(e: Entity, lines = e.lines): Set<number> {
    const whole = lines === e.lines;
    const known = whole ? this.gramCache.get(e) : undefined;
    if (known) return known;
    // Dateien heißen im Export anders als in der API: nur Text zählt.
    const g = grams(lines.filter((l) => !l.key.startsWith("[") && l.block.props?.asset === undefined).map((l) => l.text));
    if (whole) this.gramCache.set(e, g);
    return g;
  }

  private columns(databaseID: string): Set<string> {
    let c = this.columnCache.get(databaseID);
    if (!c) this.columnCache.set(databaseID, c = new Set(this.fresh.databases.get(databaseID)?.properties.map((p) => loose(p.name)) ?? []));
    return c;
  }

  /** Eigenschaften am Anfang einer losen Zeilenseite, gelesen mit den Spalten der neuen Zeile. */
  head(o: Entity, f: Entity): ReturnType<typeof propertyHead> {
    if (o.kind !== "page" || f.databaseID === undefined || f.kind === "database") return { cells: new Map(), from: new Map(), rest: 0 };
    const k = o.id + "\u0000" + f.databaseID;
    let h = this.headCache.get(k);
    if (!h) this.headCache.set(k, h = propertyHead(o.lines, this.columns(f.databaseID)));
    return h;
  }

  similarity(o: Entity, f: Entity): Similarity {
    const head = this.head(o, f);
    const cells: Map<string, Cell> = head.rest > 0 ? head.cells : o.cells;
    let both = 0, equal = 0;
    for (const [name, c] of cells) {
      const x = f.cells.get(name);
      if (!x) continue;
      both += 1;
      if (sameCell(c, x, this.fresh.propertyNamed(f.databaseID, name), this.fresh)) equal += 1;
    }
    const a = head.rest > 0 ? this.gramsOf(o, o.lines.slice(head.rest)) : this.gramsOf(o), b = this.gramsOf(f);
    let shared = 0;
    for (const g of a) if (b.has(g)) shared += 1;
    const values = both > 0 ? equal / both : undefined;
    const coverage = a.size > 0 ? shared / a.size : undefined;
    const dice = a.size > 0 && b.size > 0 ? (2 * shared) / (a.size + b.size) : a.size > 0 ? 0 : undefined;
    const parts = [dice, values].filter((x): x is number => x !== undefined);
    return { score: parts.length ? parts.reduce((x, y) => x + y, 0) / parts.length : undefined, coverage, values, shared, size: a.size };
  }

  private prefixed(o: Entity): string[] {
    // Dateinamen kürzt Notion; der volle Titel beginnt dann mit dem alten.
    if (o.loose.length < 16) return [];
    let lo = 0, hi = this.sortedTitles.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.sortedTitles[mid]![0] < o.loose) lo = mid + 1; else hi = mid; }
    const out: string[] = [];
    for (let i = lo; i < this.sortedTitles.length && this.sortedTitles[i]![0].startsWith(o.loose) && out.length <= PREFIXES; i++) out.push(this.sortedTitles[i]![1]);
    return out;
  }

  /** Neue Einträge, die seltene Zeilen oder Werte mit `o` teilen, beste zuerst. */
  private votes(o: Entity, within?: ReadonlySet<string>): string[] {
    const n = new Map<string, number>();
    for (const f of this.featuresOf(o)) {
      const at = this.features.get(f);
      if (!at || (at.length > COMMON && !within)) continue;
      const hits = within ? at.filter((id) => within.has(id)) : at;
      if (hits.length <= COMMON) for (const id of hits) n.set(id, (n.get(id) ?? 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 8).map((x) => x[0]);
  }

  /** Lose Seite, Zeile, Vorlage und Datenbank belegen ein Ziel getrennt: Zeile und Zeilenseite gehören zum selben. */
  private slot = (o: Entity, id: string) => o.kind + "\u0000" + id;
  private fits(o: Entity, id: string): boolean {
    const k = this.fresh.entities.get(id)!.kind;
    return o.kind === "page" ? k === "page" || k === "row" : o.kind === k;
  }
  private parentMatch(o: Entity): Match | undefined {
    const m = o.parent === undefined ? undefined : this.result.get(o.parent);
    return m?.id === undefined ? undefined : m;
  }

  private byIdentity(o: Entity): Match | undefined {
    const sure = (id: string, reason: MatchReason): Match => ({ confidence: "sure", reasons: [reason], id, candidates: [], candidateCount: 1 });
    const same = this.byID.get(o.id.toLowerCase());
    if (same !== undefined && this.fits(o, same)) return sure(same, "sameID");
    const ids = new Set<string>(o.titleID !== undefined ? [o.titleID] : []);
    for (const holder of [o.block, o.block.props ?? {}] as Record<string, unknown>[]) for (const [k, v] of Object.entries(holder)) {
      // Nur Felder, die Herkunft benennen; `importFingerprint` ist ein Hash derselben Länge.
      if (typeof v !== "string" || k === "importFingerprint" || !/notion|source|import/i.test(k)) continue;
      const id = notionUUID(v) ?? notionIDInName(v);
      if (id !== undefined) ids.add(id);
    }
    const found = [...ids].flatMap((id) => this.byID.get(id) ?? []).filter((id) => this.fits(o, id));
    return found.length === 1 ? sure(found[0]!, "notionID") : undefined;
  }

  private evaluateDatabase(o: Entity): Match {
    const mine = this.dbRows.get(this.old)!.get(o.databaseID ?? "") ?? new Set<string>();
    const votes = new Map<string, number>();
    for (const t of mine) {
      const at = this.rowTitles.get(t);
      if (at && at.size <= COMMON) for (const d of at) votes.set(d, (votes.get(d) ?? 0) + 1);
    }
    const names = new Set(this.old.databases.get(o.databaseID ?? "")?.properties.map((p) => loose(p.name)) ?? []);
    const ids = new Set<string>(o.loose === "" ? [] : (this.byLoose.get(o.loose) ?? []).filter((id) => this.fits(o, id)));
    for (const [d] of [...votes].sort((a, b) => b[1] - a[1]).slice(0, 8)) { const id = this.fresh.owner.get(d); if (id !== undefined) ids.add(id); }
    const parent = this.parentMatch(o)?.id;
    const rated = [...ids].filter((id) => !this.taken.has(this.slot(o, id))).map((id) => {
      const f = this.fresh.entities.get(id)!;
      const theirs = this.dbRows.get(this.fresh)!.get(f.databaseID ?? "")?.size ?? 0;
      const columns = this.columns(f.databaseID ?? "");
      let shared = 0;
      for (const n of names) if (columns.has(n)) shared += 1;
      const cols = names.size === 0 || columns.size === 0 ? 0 : shared / Math.min(names.size, columns.size);
      const rows = mine.size > 0 && theirs > 0 ? (votes.get(f.databaseID ?? "") ?? 0) / Math.min(mine.size, theirs) : undefined;
      const title = o.loose !== "" && f.loose === o.loose;
      const at = parent !== undefined && f.parent === parent;
      const base = rows === undefined ? 0.5 * cols + 0.5 * Number(title) : 0.5 * rows + 0.3 * cols + 0.2 * Number(title);
      return { id, base, score: base + (at ? 0.15 : 0), rows, cols, title, at };
    }).filter((x) => x.score >= 0.5).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    const best = rated[0];
    if (!best) return { confidence: "none", reasons: [], candidates: [...ids], candidateCount: ids.size };
    if (rated[1] && best.score - rated[1].score < 0.1) return { confidence: "ambiguous", reasons: ["sameTitleTwice"], candidates: rated.map((x) => x.id), candidateCount: rated.length };
    const reasons: MatchReason[] = [];
    if (best.title) reasons.push("title");
    if (best.at) reasons.push("parent");
    if ((best.rows ?? 0) >= 0.5) reasons.push("rowTitles");
    if (best.cols >= 0.5) reasons.push("columns");
    const sure = best.base >= 0.7 && (best.title || ((best.rows ?? 0) >= 0.8 && mine.size >= 5));
    if (!sure) reasons.push("lowOverlap");
    return { confidence: sure ? "sure" : "likely", reasons, id: best.id, candidates: [], candidateCount: 1 };
  }

  private evaluate(o: Entity, last: boolean): Match {
    const none: Match = { confidence: "none", reasons: [], candidates: [], candidateCount: 0 };
    const above = this.parentMatch(o);
    const reasons: MatchReason[] = [];
    let found: string[] = [];
    const under = above ? (this.byParent.get(above.id! + "\u0000" + o.loose) ?? []).filter((id) => this.fits(o, id)) : [];
    let atParent = under.length > 0;
    if (atParent) { found = under; reasons.push(...(o.loose === "" ? [] : ["title" as const]), o.kind === "row" ? "database" : "parent"); }
    else if (o.loose !== "") {
      // Eine Zeile wartet, bis ihre Datenbank zugeordnet ist; erst zuletzt zählt der Titel im ganzen Workspace.
      if (o.kind === "row" && !above && !last) return none;
      found = (this.byLoose.get(o.loose) ?? []).filter((id) => this.fits(o, id));
      if (found.length > 0) reasons.push("title");
      else {
        found = this.prefixed(o).filter((id) => this.fits(o, id));
        if (found.length > 0) reasons.push("titlePrefix");
      }
    }
    const titled = found.length > 0;
    if (!titled) {
      found = this.votes(o).filter((id) => this.fits(o, id));
      reasons.push("content");
    }
    const all = found;
    found = all.filter((id) => !this.taken.has(this.slot(o, id)));
    const eliminated = found.length < all.length;
    const several = (reason: MatchReason, ids: string[]): Match => ({ confidence: "ambiguous", reasons: [reason], candidates: ids.slice(0, 10), candidateCount: ids.length });
    if (found.length === 0) return titled ? several("candidatesTaken", all) : none;
    const linked = titled && this.oldTitleCount.get(o.loose) === 1 ? this.links.get(o.loose) ?? [] : [];

    let short = found;
    if (found.length > PAIRWISE) {
      short = this.votes(o, new Set(found));
      if (short.length === 0) return several("tooManyCandidates", found);
    }
    const rated = short.map((id) => ({ id, s: this.similarity(o, this.fresh.entities.get(id)!) }))
      .sort((a, b) => (b.s.score ?? -1) - (a.s.score ?? -1) || (a.id < b.id ? -1 : 1));
    let best = rated[0]!;
    let byLink = false;
    const clear = (best.s.score ?? 0) >= GOOD && (best.s.score ?? 0) - (rated[1]?.s.score ?? 0) >= MARGIN;
    if (titled && found.length > 1 && !clear) {
      const hit = found.filter((id) => linked.includes(id));
      if (hit.length !== 1) return several("sameTitleTwice", found);
      byLink = true;
      best = { id: hit[0]!, s: this.similarity(o, this.fresh.entities.get(hit[0]!)!) };
      atParent = false;
    }
    if (!titled && !clear) return (best.s.score ?? 0) >= GOOD ? several("content", rated.filter((x) => (x.s.score ?? 0) >= GOOD).map((x) => x.id)) : none;

    const { s } = best;
    const f = this.fresh.entities.get(best.id)!;
    const strong = (s.score ?? 0) >= GOOD;
    if (linked.includes(best.id)) reasons.push("notionLink");
    if ((s.coverage ?? 0) >= GOOD && titled) reasons.push("content");
    if ((s.values ?? 0) >= GOOD) reasons.push("values");
    // Inhalt oder Werte, die widersprechen: dann ist ein gleicher Titel kein sicherer Beleg mehr.
    const against = (s.coverage !== undefined && s.coverage < 0.5) || (s.values !== undefined && s.values < 0.5);
    let sure: boolean;
    if (!titled) sure = (s.score ?? 0) >= 0.9 && s.size >= 40 && s.shared >= 40;
    else if (against || byLink) sure = false;
    else if (atParent && o.loose !== "") sure = above!.confidence === "sure" || strong;
    else if (strong) sure = true;
    else {
      const unique = this.byLoose.get(o.loose)?.length === 1 && this.oldTitleCount.get(o.loose) === 1;
      // Eindeutiger Titel ohne Gegenprobe: nur sicher, wenn die alte Seite nichts enthält, was fehlen könnte.
      sure = reasons[0] === "title" && ((unique && o.kind === f.kind && o.kind !== "row" && o.lines.every((l) => l.key === "") && o.loose.length >= 4) || linked.includes(best.id) || (s.coverage ?? 0) >= 0.8);
      if (unique) reasons.push("uniqueTitle");
      if (!sure) reasons.push("noEvidence");
    }
    if (against) reasons.push("lowOverlap");
    if (all.length > 1 && (s.coverage ?? 0) < GOOD && this.touched(o)) { sure = false; if (!reasons.includes("noEvidence")) reasons.push("noEvidence"); }
    if (eliminated && !strong) { sure = false; reasons.push("elimination"); }
    if (!strong && atParent && above!.confidence !== "sure") reasons.push("parentUncertain");
    const m: Match = { confidence: sure ? "sure" : "likely", reasons, id: best.id, candidates: [], candidateCount: 1 };
    if (s.coverage !== undefined) m.coverage = s.coverage;
    if (s.values !== undefined) m.values = s.values;
    return m;
  }

  run(): this {
    const commit = (o: Entity, m: Match) => { this.result.set(o.id, m); if (m.id !== undefined) this.taken.set(this.slot(o, m.id), o.id); };
    const claims = (pairs: [Entity, Match][]): number => {
      const by = new Map<string, [Entity, Match][]>();
      for (const p of pairs) if (p[1].id !== undefined) { const k = this.slot(p[0], p[1].id); const l = by.get(k); if (l) l.push(p); else by.set(k, [p]); }
      let n = 0;
      for (const l of by.values()) {
        if (l.length === 1) { commit(...l[0]!); n += 1; continue; }
        // Mehrere alte wollen dasselbe neue: nur ein klar Besserer bekommt es.
        const f = this.fresh.entities.get(l[0]![1].id!)!;
        const placed = l.filter(([, m]) => m.reasons.includes("parent") || m.reasons.includes("database") || m.reasons.includes("sameID") || m.reasons.includes("notionID"));
        const field = placed.length > 0 ? placed : l;
        if (field.length === 1) { commit(...field[0]!); n += 1; continue; }
        if (field.length > PAIRWISE * 2) continue;
        const proof = (o: Entity) => { const s = this.similarity(o, f); return (s.coverage ?? 0) < GOOD && this.touched(o) ? 0 : s.score ?? 0; };
        const rated = field.map((p) => ({ p, s: proof(p[0]) })).sort((a, b) => b.s - a.s);
        if (rated[0]!.s >= GOOD && rated[0]!.s - rated[1]!.s >= MARGIN) { commit(...rated[0]!.p); n += 1; }
      }
      return n;
    };
    claims(this.pool.flatMap((o): [Entity, Match][] => { const m = this.byIdentity(o); return m ? [[o, m]] : []; }));
    // Oben zuerst: ein zugeordneter Elternteil macht gleiche Titel darunter eindeutig.
    const levels: Entity[][] = [];
    const depth = new Map<string, number>();
    const depthOf = (e: Entity): number => {
      const trail: string[] = [];
      let cur: Entity | undefined = e;
      while (cur && !depth.has(cur.id) && !trail.includes(cur.id) && trail.length < 200) { trail.push(cur.id); cur = cur.parent === undefined ? undefined : this.old.entities.get(cur.parent); }
      let d = cur ? depth.get(cur.id) ?? 0 : -1;
      for (const id of trail.reverse()) depth.set(id, ++d);
      return depth.get(e.id) ?? 0;
    };
    for (const e of this.pool) (levels[depthOf(e)] ??= []).push(e);
    const judge = (o: Entity, last: boolean) => (o.kind === "database" ? this.evaluateDatabase(o) : this.evaluate(o, last));
    // Erst alles Sichere, dann Vermutungen: ein schwacher Anwärter soll einem belegten das Ziel nicht wegnehmen.
    for (const guesses of [false, true]) for (let pass = 0; pass < PASSES; pass++) {
      let n = 0;
      for (const level of levels) if (level) n += claims(level.filter((o) => !this.result.has(o.id)).map((o): [Entity, Match] => [o, judge(o, false)]).filter(([, m]) => guesses || m.confidence === "sure"));
      if (n === 0) break;
    }
    // Zuletzt Zeilen ohne zugeordnete Datenbank über den ganzen Workspace; was jetzt noch streitet, bleibt mehrdeutig.
    const open = this.pool.filter((o) => !this.result.has(o.id)).map((o): [Entity, Match] => [o, judge(o, true)]);
    claims(open);
    for (const [o, first] of open) {
      if (this.result.has(o.id)) continue;
      const m = first.id === undefined ? first : { confidence: "ambiguous" as const, reasons: ["sameTitleTwice" as const], candidates: [first.id], candidateCount: 1 };
      this.result.set(o.id, m);
    }
    return this;
  }

  /** Mögliche Gegenstücke ohne Zuordnung: gleicher Titel in der neuen Fassung (für Gelöschtes und in Based Angelegtes). */
  sameTitle(o: Entity): string[] {
    return o.loose === "" ? [] : (this.byLoose.get(o.loose) ?? []).filter((id) => this.fits(o, id));
  }
}
