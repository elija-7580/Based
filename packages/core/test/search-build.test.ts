// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Suchindex entsteht schneller (Falten und Zerlegen ohne reguläre Ausdrücke, Umgebung je Elternteil einmal) und in
// Stücken (`beginLoad`/`continueLoad`). Das Ergebnis bleibt dasselbe: verglichen mit der Rechnung Block für Block, wie
// sie vorher im Index stand, und mit einem Aufbau in einem Zug, während sich der Workspace ändert.
import { describe, expect, it } from "vitest";
import { blockExtraText, contentText, fold, keyOf, MemoryPersistence, rowExtraText, rowText, SearchIndex, searchDeltaFrom, searchTitle, WorkspaceStore, type Block, type Database, type SearchDelta, type WireRecord } from "../src/index.js";
import { eachWord } from "../src/search/search.js";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

const foldRef = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase().replaceAll("ß", "ss");
const wordsRef = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

describe("Falten und Zerlegen", () => {
  it("jedes Zeichen der Grundebene für sich und neben Buchstaben: wie über Unicode-Normalisierung", () => {
    for (let c = 0; c < 0x10000; c++) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      const s = "Aß" + String.fromCharCode(c) + "Éo";
      if (fold(s) !== foldRef(s)) expect(fold(s), "U+" + c.toString(16)).toBe(foldRef(s));
    }
  });

  it("gemischte Texte: Umlaute, kombinierende Zeichen, andere Schriften, Emoji", () => {
    const rnd = rng(3);
    const parts = ["a", "Z", "9", " ", "-", "ä", "Ö", "ß", "ẞ", "İ", "ı", "ſ", "é", "e\u0301", "\u0308", "…", "„", "€", "Σ", "ς", "ΑΣ", "Я", "й", "漢", "한", "\u1112\u1161\u11ab", "🙂", "👨‍👩‍👧", "𝒜", "٣", "½", "²", "_", "\n", "\u00a0", "\u00ad", "ﬁ", "ʼn", "µ"];
    for (let i = 0; i < 20_000; i++) {
      const s = Array.from({ length: Math.floor(rnd() * 9) }, () => parts[Math.floor(rnd() * parts.length)]!).join("");
      const f = fold(s);
      if (f !== foldRef(s)) expect(f, JSON.stringify(s)).toBe(foldRef(s));
      const words: string[] = [];
      eachWord(f, (w, hasDigit) => {
        words.push(w);
        if (hasDigit !== /\p{N}/u.test(w)) expect(hasDigit, w).toBe(!hasDigit);
      });
      if (words.join("|") !== wordsRef(f).join("|")) expect(words, JSON.stringify(f)).toEqual(wordsRef(f));
    }
  });
});

// MARK: Aufbau

const TEXTS = ["Budget Übersicht", "garden lantern", "Straße 12", "Café résumé", "roadmap v2", "", "Notizen 🙂 Treffen", "ΑΣ Σίσυφος", "budget budget lantern", "Rechnungen 2026"];
const blk = (id: string, type: string, parent: string, sk: string, extra: Partial<Block> = {}): Block =>
  ({ id, type, parent, sk, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "s" }, ...extra }) as Block;

/** Kleiner Workspace mit allem, was der Index unterscheidet: Papierkorb, Waisen, Kreise, Zeilen, Erwähnungen, Dateien. */
function world(seed: number): WireRecord[] {
  const rnd = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const out: WireRecord[] = [];
  const put = (b: Block) => { out.push({ kind: "block", data: b }); return b.id; };
  const holders: string[] = ["w"];
  for (let i = 0; i < 25; i++) holders.push("b:" + put(blk("P" + i, "page", pick(holders), "a" + (i % 7), { text: pick(TEXTS) || "Seite", ...(rnd() < 0.12 ? { trashedAt: 4 } : {}) })));
  for (let d = 0; d < 3; d++) {
    const owner = put(blk("DB" + d, d === 1 ? "databaseInline" : "databasePage", pick(holders), "b" + d, { props: { databaseID: "D" + d } }));
    out.push({ kind: "database", data: { id: "D" + d, blockID: owner, title: pick(TEXTS), createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "s" },
      properties: [{ id: "s", name: "Status", type: "select", options: [{ id: "o1", name: "Größe", color: "red" }] }, { id: "r", name: "Rel", type: "relation" }] } as Database });
    for (let i = 0; i < 12; i++) holders.push("b:" + put(blk(`R${d}-${i}`, "page", "d:D" + d, "a" + i, { text: pick(TEXTS), values: {
      t: { text: { _0: pick(TEXTS) } }, s: { select: { _0: "o1" } }, n: { number: { _0: i } }, r: { relation: { _0: ["P" + Math.floor(rnd() * 25)] } }, u: { url: { _0: "https://example.org/" + i } } } as Block["values"], ...(rnd() < 0.1 ? { trashedAt: 2 } : {}) })));
  }
  holders.push("b:missing", "d:missing");
  for (let i = 0; i < 260; i++) {
    const id = "B" + i, x = rnd();
    const text: Block["text"] = x < 0.2 ? [{ t: pick(TEXTS) + " " }, { mention: { page: { _0: "P" + Math.floor(rnd() * 25) } } } as never] : pick(TEXTS);
    put(blk(id, x > 0.9 ? "file" : x > 0.8 ? "toggle" : "text", pick(holders), "a" + Math.floor(rnd() * 40), { text, ...(x > 0.9 ? { props: { asset: { id: "x", name: "Scan_Übersicht.pdf" }, url: "https://example.org/a" } } : {}), ...(rnd() < 0.05 ? { trashedAt: 3 } : {}) }));
    if (rnd() < 0.3) holders.push("b:" + id);
  }
  // Kreis ohne Seite
  put(blk("K1", "toggle", "b:K2", "a0", { text: "kreis" }));
  put(blk("K2", "toggle", "b:K1", "a0", { text: "kreis" }));
  return out;
}

/** Alle Einträge eines Index in vergleichbarer Form (auch die, die nur `run` sieht). */
function dump(index: SearchIndex) {
  const x = index as unknown as Record<string, Map<string, unknown>>;
  const sorted = (m: Map<string, unknown>) => [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const entries = (m: Map<string, unknown>) => sorted(m).map(([id, e]) => { const c = e as { blockID: string; page: string; folded: string; path: string[] }; return [id, c.blockID, c.page, c.folded, c.path.join("|")]; });
  return { titles: sorted(x.titles!), titleWords: sorted(x.titleWords!), rows: sorted(x.rows!), extraRows: sorted(x.extraRows!), content: entries(x.contentEntries!), extra: entries(x.extraEntries!), vocabulary: sorted(x.vocabulary!) };
}

/** Die Rechnung Block für Block, wie sie bis zum 25.12.2026 im Index stand (Referenz). */
function reference(src: WorkspaceStore): ReturnType<typeof dump> {
  const blocks = src.blocks, databases = src.databases;
  const parentOf = (b: Block) => (b.parent === "w" ? undefined : b.parent.startsWith("b:") ? blocks.get(b.parent.slice(2)) : blocks.get(databases.get(b.parent.slice(2))?.blockID ?? ""));
  const pageLike = (b: Block) => b.type === "page" || b.type === "databasePage";
  const trashed = (id: string) => {
    let cur = blocks.get(id);
    for (let n = 0; cur && n < 1000; n++) {
      if (cur.trashedAt !== undefined) return true;
      if (cur.parent === "w") return false;
      cur = parentOf(cur);
      if (!cur) return true;
    }
    return false;
  };
  const pageOf = (id: string) => {
    let cur = blocks.get(id);
    for (let n = 0; cur && n < 1000; n++) { if (pageLike(cur)) return cur.id; cur = parentOf(cur); }
    return undefined;
  };
  const path = (id: string, page: string) => {
    const out: string[] = [];
    for (let cur = blocks.get(id), n = 0; cur && cur.id !== page && n < 1000; n++) { out.push(cur.sk + "\u0000" + cur.id); cur = parentOf(cur); }
    return out.reverse().join("|");
  };
  const titles: [string, unknown][] = [], titleWords: [string, unknown][] = [], rows: [string, unknown][] = [], extraRows: [string, unknown][] = [], content: unknown[][] = [], extra: unknown[][] = [];
  const vocabulary = new Map<string, number>();
  const count = (folded: string) => { for (const w of wordsRef(folded)) if (w.length >= 3 && w.length <= 40 && !/\p{N}/u.test(w)) vocabulary.set(w, (vocabulary.get(w) ?? 0) + 1); };
  for (const b of [...blocks.values()].sort((p, q) => (p.id < q.id ? -1 : 1))) {
    const id = b.id;
    if ((pageLike(b) || (b.type === "databaseInline" && b.props?.databaseID !== undefined && databases.get(b.props.databaseID)?.blockID === id)) && !trashed(id)) {
      const t = foldRef(searchTitle(src, id));
      titles.push([id, t]); titleWords.push([id, wordsRef(t)]); count(t);
    }
    if (!pageLike(b) && b.trashedAt === undefined) {
      const page = pageOf(id);
      if (page !== undefined && !trashed(page)) {
        const text = contentText(src, b), more = blockExtraText(b);
        if (text) { const f = foldRef(text); content.push([id, id, page, f, path(id, page)]); count(f); }
        if (more) { const f = foldRef(more); extra.push([id, id, page, f, path(id, page)]); count(f); }
      }
    }
    if (b.parent.startsWith("d:") && b.values && Object.keys(b.values).length > 0 && !trashed(id)) {
      const text = rowText(b), more = rowExtraText(b, databases.get(b.parent.slice(2)), src);
      if (text) { const f = foldRef(text); rows.push([id, f]); count(f); }
      if (more) { const f = foldRef(more); extraRows.push([id, f]); count(f); }
    }
  }
  return { titles, titleWords, rows, extraRows, content, extra, vocabulary: [...vocabulary].sort((a, b) => (a[0] < b[0] ? -1 : 1)) } as ReturnType<typeof dump>;
}

const QUERIES = ["budget", "lantern garden", "strasse", "cafe", "budegt", "ubersicht pdf", "rechnung", "grosse", "treffen budget", "b", "2026", "gardenlantern"];
// Ohne `blockID` und Ausschnitt: Bei mehreren Dateiblöcken einer Seite nimmt `run` den zuerst eingetragenen, und die
// Reihenfolge der Einträge hängt (seit jeher) davon ab, was zuletzt geändert wurde.
const answers = (index: SearchIndex) => QUERIES.map((q) => index.run(q, { extended: true, now: 0, limit: 20 })?.map((h) => [h.pageID, h.score, h.approx]));
const open = (seed: number) => new WorkspaceStore({ persistence: new MemoryPersistence(world(seed)), node: "t", now: () => 100, propertyRecords: false });

describe("Aufbau des Suchindex", () => {
  it.each([1, 2, 3, 4, 5, 6])("Einträge, Wörterbuch und Pfade wie Block für Block gerechnet (Saat %i)", (seed) => {
    const store = open(seed);
    const index = SearchIndex.fromSource(store);
    const got = dump(index), want = reference(store);
    expect(want.content.length).toBeGreaterThan(50);
    expect(want.rows.length).toBeGreaterThan(5);
    expect(want.extra.length).toBeGreaterThan(5);
    expect(got).toEqual(want);
    // … und wie Eintrag für Eintrag nachgetragen
    const step = new SearchIndex();
    for (const r of store.exportRecords()) step.apply({ upserts: [r], deletions: [] });
    expect(dump(step)).toEqual(got);
  });

  it.each([11, 12, 13, 14, 15, 16])("in Stücken, während sich der Workspace ändert: danach wie neu gebaut (Saat %i)", (seed) => {
    const rnd = rng(seed);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
    const store = open(seed);
    const index = new SearchIndex();
    const later: SearchDelta[] = [];
    index.beginLoad(store);
    expect(index.isLoading).toBe(true);
    store.observe((c) => later.push(searchDeltaFrom(store, c)));
    let steps = 0, fresh = 0;
    const change = () => {
      const ids = [...store.blocks.keys()], id = pick(ids), op = rnd();
      if (op < 0.3) store.transact("t", (tx) => tx.update(id, (b) => { b.text = pick(TEXTS) + " neu"; }));
      else if (op < 0.5) store.transact("t", (tx) => tx.update(id, (b) => { if (b.trashedAt === undefined) b.trashedAt = 9; else delete b.trashedAt; }));
      else if (op < 0.65) store.transact("t", (tx) => tx.remove(keyOf("block", id)));
      else if (op < 0.8) store.transact("t", (tx) => tx.put({ kind: "block", data: blk("N" + fresh++, pick(["text", "page", "toggle"]), pick(["w", "b:" + id]), "a1", { text: pick(TEXTS) }) }));
      else if (op < 0.9) { const to = pick(ids); if (to !== id && !store.descendants(id).includes(to)) store.transact("t", (tx) => tx.update(id, (b) => { b.parent = "b:" + to; })); }
      else store.transact("t", (tx) => { const d = store.databases.get("D" + Math.floor(rnd() * 3)); if (d) tx.put({ kind: "database", data: { ...structuredClone(d), title: pick(TEXTS) } }); });
    };
    while (!index.continueLoad(0)) { steps++; change(); }
    expect(steps).toBeGreaterThan(5); // je Aufruf nur ein kleines Stück
    expect(index.isLoading).toBe(false);
    for (const d of later) index.apply(d);
    const whole = SearchIndex.fromSource(store);
    expect(dump(index)).toEqual(dump(whole));
    expect(dump(index)).toEqual(reference(store));
    expect(answers(index)).toEqual(answers(whole));
  });

  it("eine Änderung mitten im Aufbau macht ihn erst fertig; ein neuer Aufbau verwirft den alten", () => {
    const store = open(21);
    const index = new SearchIndex();
    index.beginLoad(store);
    index.continueLoad(0);
    index.apply({ upserts: [{ kind: "block", data: blk("Z", "page", "w", "a0", { text: "Zeppelin" }) }], deletions: [] });
    expect(index.isLoading).toBe(false);
    expect(index.run("zeppelin", { now: 0 })?.map((h) => h.pageID)).toEqual(["Z"]);
    expect(index.run("lantern", { now: 0 })).toEqual(SearchIndex.fromSource(store).run("lantern", { now: 0 }));
    index.beginLoad(store);
    index.continueLoad(0);
    index.load(open(22));
    expect(dump(index)).toEqual(reference(open(22)));
  });
});
