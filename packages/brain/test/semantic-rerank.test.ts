// BSD-231 Teil 3b: Suche nach Bedeutung – TF-IDF liefert Kandidaten, ein Embedding-Modell ordnet sie neu (bester
// Abschnitt je Seite); Vektoren werden zwischengespeichert; ohne Modell oder bei Fehlern bleibt es bei TF-IDF.
import { describe, expect, it } from "vitest";
import { createPage, type WorkspaceStore } from "@based/core";
import { AgentBrain, BrainTools, chunkTexts, EmbeddingCache, LocalSemanticIndex, relatedByMeaning, rerankByMeaning, type TextEmbedder } from "../src/index.js";
import { memoryStore } from "./helpers.js";

/** Doppel: Vektor = [Anteil „Reise“-Wörter, Anteil „Geld“-Wörter, 1 − beide]; zählt Aufrufe. */
function fakeEmbedder(id = "fake") {
  const calls: { texts: string[]; kind: string | undefined }[] = [];
  const travel = /reise|trip|flug|zug|urlaub|travel/gi, money = /kosten|euro|budget|preis|geld/gi;
  const e: TextEmbedder & { calls: typeof calls } = {
    id, calls,
    async embed(texts, _signal, kind) {
      calls.push({ texts: [...texts], kind });
      return texts.map((t) => {
        const a = (t.match(travel) ?? []).length, b = (t.match(money) ?? []).length, n = t.split(/\s+/).length || 1;
        const v = Float32Array.from([a / n, b / n, Math.max(0, 1 - (a + b) / n) * 0.1]);
        const norm = Math.hypot(...v) || 1;
        return v.map((x) => x / norm);
      });
    },
  };
  return e;
}

describe("Verwandte Seiten in Stücken", () => {
  it("eine Seite, die sich in einer Pause ändert, steht nur einmal in der Liste; eine gelöschte nicht mehr", () => {
    const index = new LocalSemanticIndex();
    const text = (i: number) => chunkTexts([`Reise nach Wien mit dem Zug ${i}`]);
    for (let i = 0; i < 2000; i++) index.setPage(`p${i}`, "Reise", text(i));
    const work = index.relatedSteps("p0", 5000, 0);
    let pauses = 0;
    for (;;) {
      const r = work.next();
      if (r.done) {
        const ids = r.value.map((h) => h.pageID);
        expect(pauses).toBeGreaterThan(1);
        expect(new Set(ids).size).toBe(ids.length);
        expect([ids.includes("p1"), ids.includes("p1999"), ids.length]).toEqual([true, false, 1998]);
        return;
      }
      pauses += 1;
      index.setPage("p1", "Reise", text(-pauses));
      index.removePage("p1999");
    }
  });
});

describe("Neuordnen nach Bedeutung (BSD-231 Teil 3b)", () => {
  it("bester Abschnitt je Seite, Anfrage als query, Abschnitte als passage; Cache spart die zweite Runde", async () => {
    const e = fakeEmbedder();
    const cache = new EmbeddingCache(100, e.id);
    const cands = [
      { pageID: "budget", chunks: ["Budget Notizen", "Kosten 300 Euro Preis"] },
      { pageID: "reise", chunks: ["Reise nach Wien mit dem Zug", "Packliste"] },
    ];
    const hits = await rerankByMeaning(e, "Kosten Euro Preis", cands, { cache });
    expect(hits.map((h) => h.pageID)).toEqual(["budget", "reise"]);
    expect(hits[0]!.snippet).toBe("Kosten 300 Euro Preis");
    expect(e.calls.map((c) => c.kind)).toEqual(["passage", "query"]);
    expect(e.calls[0]!.texts).toHaveLength(4);
    await rerankByMeaning(e, "Zug Reise", cands, { cache });
    expect(e.calls.slice(2).map((c) => c.kind)).toEqual(["query"]); // alles aus dem Cache
    expect(await rerankByMeaning(e, "  ", cands)).toEqual([]);
    const small = new EmbeddingCache(2);
    small.set("a", new Float32Array(1)); small.set("b", new Float32Array(1)); small.get("a"); small.set("c", new Float32Array(1));
    expect([small.get("a") !== undefined, small.get("b") !== undefined, small.size]).toEqual([true, false, 2]);
  });

  it("BrainTools.callAsync: semantic_search ordnet mit Modell neu, ohne Modell oder bei Fehler wie bisher", async () => {
    const store: WorkspaceStore = memoryStore();
    const page = (title: string, text: string) => {
      const id = createPage(store, { title });
      const now = store.now();
      store.transact("t", (tx) => tx.put({ kind: "block", data: { id: id + "-p", type: "text", parent: "b:" + id, sk: "a0", text, createdAt: now, updatedAt: now } as never }));
      return id;
    };
    const money = page("Notizen Wien", "Die Reise kostet 39 Euro, Budget passt");
    const trip = page("Wien Reise", "Wien Reise Zug Reise Urlaub Wien Wien");
    const index = new LocalSemanticIndex();
    for (const [id, title, t] of [[money, "Notizen Wien", "Die Reise kostet 39 Euro, Budget passt"], [trip, "Wien Reise", "Wien Reise Zug Reise Urlaub Wien Wien"]] as const) index.setPage(id, title, chunkTexts([t]));
    const brain = new AgentBrain(store);
    const plain = new BrainTools(store, brain, () => index);
    const query = { query: "Wien Euro Kosten", limit: 2 };
    const before = plain.call("semantic_search", query).text;
    expect(await plain.callAsync("semantic_search", query)).toEqual(plain.call("semantic_search", query));

    const e = fakeEmbedder();
    const withModel = new BrainTools(store, brain, () => index, async () => e);
    const r = await withModel.callAsync("semantic_search", query);
    expect(r.isError).toBe(false);
    expect(r.text.split("\n")[0]).toContain(`id: ${money}`);
    expect(e.calls.length).toBeGreaterThan(0);
    // andere Werkzeuge unverändert
    expect((await withModel.callAsync("related_pages", { page_id: trip })).isError).toBe(false);

    const broken = new BrainTools(store, brain, () => index, async () => ({ id: "x", embed: async () => { throw new Error("model gone"); } }));
    expect((await broken.callAsync("semantic_search", query)).text).toBe(before);
    const none = new BrainTools(store, brain, () => index, async () => undefined);
    expect((await none.callAsync("semantic_search", query)).text).toBe(before);
  });

  it("verwandte Seiten nach Bedeutung: Mittel der eigenen Abschnitte gegen den besten Abschnitt der Kandidaten", async () => {
    const e = fakeEmbedder();
    const hits = await relatedByMeaning(e, ["Reise nach Wien", "Zug und Urlaub"], [
      { pageID: "geld", chunks: ["Kosten Euro Budget"] },
      { pageID: "reise", chunks: ["Packliste", "Flug Reise Urlaub"] },
    ], { cache: new EmbeddingCache(100, e.id) });
    expect(hits.map((h) => h.pageID)).toEqual(["reise", "geld"]);
    expect(hits[0]!.snippet).toBe("Flug Reise Urlaub");
    expect(await relatedByMeaning(e, [], [{ pageID: "x", chunks: ["a"] }])).toEqual([]);
  });
});

describe("recall_memories", () => {
  it("keeps the author and source in the result without embedding tracking links or the author line", async () => {
    const store = memoryStore(), brain = new AgentBrain(store), model = fakeEmbedder();
    const source = createPage(store, { title: "Zug" });
    brain.remember({ fact: "Reise", source, by: { name: "Main agent", id: "agent-1" } });
    const tools = new BrainTools(store, brain, () => new LocalSemanticIndex(), async () => model, () => true);
    const result = await tools.callAsync("recall_memories", { query: "Urlaub" });
    const passage = model.calls.find(c => c.kind === "passage")?.texts[0];
    expect(passage).toContain("Reise");
    expect(passage).toContain("Zug");
    expect(passage).not.toMatch(/based:\/\/|agent-1|Saved by|Main agent/);
    expect(result.text).toContain("based://agent/agent-1");
    expect(result.text).toContain(source);
  });

  it("keeps text matches first and supplements them only with approved local matches", async () => {
    const store = memoryStore(), brain = new AgentBrain(store), model = fakeEmbedder();
    brain.remember({ fact: "Urlaub am Meer" });
    brain.remember({ fact: "Reise Zug" });
    brain.remember({ fact: "Kosten Euro" });
    brain.remember({ fact: "Urlaub intern", review: true });
    const prior = brain.remember({ fact: "Frühere Reise" });
    brain.setMemoryStatus(prior.id, "Superseded");
    createPage(store, { title: "Reise außerhalb" });
    let allowed = false, loads = 0;
    const tools = new BrainTools(store, brain, () => new LocalSemanticIndex(), async () => { loads++; return model; }, () => allowed);
    const query = { query: "Urlaub" };
    const exact = tools.call("recall_memories", query);
    expect(exact.text).toContain("Urlaub am Meer");
    expect(exact.text).not.toContain("Urlaub intern");
    expect(await tools.callAsync("recall_memories", query)).toEqual(exact);
    expect(loads).toBe(0);
    allowed = true;
    const all = await tools.callAsync("recall_memories", {});
    expect(all.text).not.toMatch(/Urlaub intern|Frühere Reise/);
    expect(loads).toBe(0);
    const result = await tools.callAsync("recall_memories", query);
    expect(result.text).toContain("Reise Zug");
    expect(result.text.indexOf("Urlaub am Meer")).toBeLessThan(result.text.indexOf("Reise Zug"));
    expect(result.text).not.toMatch(/Urlaub intern|Frühere Reise|Kosten Euro|außerhalb/);
    expect(model.calls.flatMap(c => c.texts).join(" ")).not.toMatch(/intern|Frühere|außerhalb/);
  });

  it("falls back to active text after revocation, model errors or approval changes", async () => {
    const store = memoryStore(), brain = new AgentBrain(store);
    brain.remember({ fact: "Urlaub am Meer" });
    const memory = brain.remember({ fact: "Reise Zug" });
    const query = { query: "Urlaub" };
    let allowed = true;
    const tool = (model: TextEmbedder | undefined) => new BrainTools(store, brain, () => new LocalSemanticIndex(), async () => model, () => allowed);
    const baseline = tool(undefined).call("recall_memories", query);
    for (const model of [undefined, { id: "failed", embed: async () => { throw new Error("offline"); } }]) {
      expect(await tool(model).callAsync("recall_memories", query)).toEqual(baseline);
    }
    const model = fakeEmbedder();
    const guarded = (update: () => void) => tool({ id: model.id, embed: (...args) => { update(); return model.embed(...args); } });
    expect(await guarded(() => { allowed = false; }).callAsync("recall_memories", query)).toEqual(baseline);
    allowed = true;
    expect(await guarded(() => brain.setMemoryStatus(memory.id, "To review")).callAsync("recall_memories", query)).toEqual(baseline);
  });
});
