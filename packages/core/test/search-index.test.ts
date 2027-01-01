// BSD-157: inkrementeller Suchindex, Worker-Protokoll, Abbruch.
import { describe, expect, it, vi } from "vitest";
import { addRow, attachSearchIndex, createDatabase, createTaskTracker, handleSearchMessage, MemoryPersistence, SearchCorpus, SearchIndex, searchSnapshot, WorkspaceStore } from "../src/index.js";
import type { Block, SearchRequest } from "../src/index.js";

const page = (id: string, text: string, parent = "w", sk = "a0"): Block => ({ id, type: "page", parent, sk, text, createdAt: 0, updatedAt: 0 });
const para = (id: string, text: string, parent: string, sk = "a0"): Block => ({ id, type: "text", parent: "b:" + parent, sk, text, createdAt: 0, updatedAt: 0 });

function store() {
  const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t", now: () => 100 });
  s.transact("init", (tx) => {
    tx.put({ kind: "block", data: page("p1", "Alpha") });
    tx.put({ kind: "block", data: para("b1", "lorem ipsum dolor", "p1") });
    tx.put({ kind: "block", data: page("p2", "Beta", "b:p1", "a1") });
    tx.put({ kind: "block", data: para("b2", "second lorem", "p2") });
  });
  return s;
}

describe("SearchIndex", () => {
  it("filters tasks and pages before limiting results, excluding ordinary database rows", () => {
    const s = store();
    const table = createDatabase(s, { parent: "w", sampleRows: 0 });
    const tasks = createTaskTracker(s, { parent: "w" });
    addRow(s, table.databaseID, { title: "Alpha" });
    const task = addRow(s, tasks.databaseID, { title: "Alpha" })!;
    const index = SearchIndex.fromSource(s);
    const ids = (pageKind: "page" | "task", limit: number) =>
      index.search("alpha", { pageKind }, "bestMatch", limit, 0).map(hit => hit.pageID);
    for (const limit of [1, 50]) {
      expect(ids("task", limit)).toEqual([task]);
      expect(ids("page", limit)).toEqual(["p1"]);
    }
  });

  it("folgt dem Store inkrementell wie ein Neuaufbau", () => {
    const s = store();
    const { index, dispose } = attachSearchIndex(s);
    expect(index.search("lorem", {}, "bestMatch", 50, 0).map((h) => h.pageID).sort()).toEqual(["p1", "p2"]);
    s.transact("trash", (tx) => tx.update("p1", (b) => { b.trashedAt = 1; }));
    expect(index.search("lorem", {}, "bestMatch", 50, 0)).toEqual([]);
    s.transact("restore", (tx) => tx.update("p1", (b) => { delete b.trashedAt; }));
    s.setText("b2", "changed text");
    expect(index.search("lorem", {}, "bestMatch", 50, 0).map((h) => h.pageID)).toEqual(["p1"]);
    expect(index.search("changed", {}, "bestMatch", 50, 0)).toEqual(new SearchCorpus(s).search("changed", {}, "bestMatch", 50, 0));
    dispose();
    s.setText("b1", "gone");
    expect(index.search("gone", {}, "bestMatch", 50, 0)).toEqual([]);
  });

  it("erster passender Block in Dokumentreihenfolge liefert das Snippet", () => {
    const s = store();
    s.transact("more", (tx) => tx.put({ kind: "block", data: para("b0", "lorem first", "p1", "Z") }));
    s.transact("more", (tx) => tx.put({ kind: "block", data: para("b9", "lorem early", "p1", "0") }));
    const hit = SearchIndex.fromSource(s).search("lorem", {}, "bestMatch", 50, 0).find((h) => h.pageID === "p1");
    expect(hit?.blockID).toBe("b9");
  });

  it("Worker-Protokoll: load, apply, search; Abbruch ohne Antwort", () => {
    const s = store();
    const index = new SearchIndex();
    const msg = (m: SearchRequest) => structuredClone(m);
    handleSearchMessage(index, msg({ type: "load", delta: searchSnapshot(s) }));
    const r = handleSearchMessage(index, msg({ type: "search", id: 7, query: "alpha", now: 0 }));
    expect(r?.id).toBe(7);
    expect(r?.hits.map((h) => h.pageID)).toEqual(["p1"]);
    handleSearchMessage(index, msg({ type: "apply", delta: { upserts: [], deletions: ["block:p1"] } }));
    expect(handleSearchMessage(index, msg({ type: "search", id: 8, query: "alpha", now: 0 }))?.hits).toEqual([]);
    // Abbruch: großer Index, isCancelled sofort wahr.
    const big = new SearchIndex();
    big.apply({ upserts: Array.from({ length: 10_000 }, (_, i) => ({ kind: "block" as const, data: page("x" + i, "lorem " + i, "w", "a" + i) })), deletions: [] });
    expect(big.run("lorem", { isCancelled: () => true })).toBeUndefined();
    expect(handleSearchMessage(big, { type: "search", id: 1, query: "lorem" }, () => true)).toBeUndefined();
    expect(big.run("lorem 9999", { now: 0 })?.[0]?.pageID).toBe("x9999");
  });
});

describe("Quick Find spelling candidates", () => {
  it("reuses spelling across keystrokes but invalidates it on delta and load", () => {
    const s = store();
    const index = SearchIndex.fromSource(s);
    const candidates = vi.spyOn(index, "alternatives");
    const q = () => index.run("budegt", { extended: true })?.map(h => h.pageID);
    expect(q()).toEqual([]);
    index.run("budegt missing typo", { extended: true });
    expect(candidates.mock.calls.map(([term]) => term)).toEqual(["budegt", "missing", "typo"]);
    index.apply({ upserts: [{ kind: "block", data: para("b1", "budget", "p1") }], deletions: [] });
    expect(q()).toEqual(["p1"]);
    index.load(s);
    expect(q()).toEqual([]);
    index.apply({ upserts: [{ kind: "block", data: para("b2", "budget", "p2") }], deletions: [] });
    expect(q()).toEqual(["p2"]);
  });

  it("includes prefix edits, transpositions and boundary substitutions", () => {
    const index = SearchIndex.fromRecords([{ kind: "block", data: page("p", "mit project forecast documentation") }]);
    const words = (term: string) => index.alternatives(term).map(a => a.word);
    expect(words("mti")).toContain("mit");
    expect(words("imt")).toContain("mit");
    expect(words("mat")).not.toContain("mit");
    expect(words("proej")).toContain("project");
    expect(words("prje")).toContain("project");
    expect(words("roje")).not.toContain("project"); // exact substring
    expect(words("xroject")).toContain("project");
    expect(words("xxrecast")).toContain("forecast");
    expect(words("oducment")).toContain("documentation");
  });
});
