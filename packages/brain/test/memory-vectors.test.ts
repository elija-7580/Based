// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it, vi } from "vitest";
import { createPage, renamePage, trashPages } from "@based/core";
import { AgentBrain, AgentStore, BrainTools, LocalSemanticIndex, localModels, type TextEmbedder } from "../src/index.js";
import { memoryStore } from "./helpers.js";

function fixture(disk = new localModels.MemoryLocalModelStore()) {
  const store = memoryStore();
  const brain = new AgentBrain(store);
  const passages: string[] = [];
  let allowed = true;
  const model: TextEmbedder = {
    id: "e5@1",
    async embed(texts, _signal, kind) {
      if (kind === "passage") passages.push(...texts);
      return texts.map(t => Float32Array.from(/water|gießen/i.test(t) ? [1, 0] : [0, 1]));
    },
  };
  const start = (e = model) => new BrainTools(store, brain, () => new LocalSemanticIndex(), async () => e, () => allowed, async () => disk);
  const recall = async (tools = start()) => (await tools.callAsync("recall_memories", { query: "Pflanzen gießen" })).text;
  const allow = (value: boolean) => { allowed = value; };
  const save = (title: string) => brain.saveMemory({ title, body: "Sensitive note", kind: "Notes" });
  const bytes = () => new TextDecoder().decode([...disk.files.values()][0]);
  return { store, brain, model, passages, start, recall, save, allow, disk, bytes };
}

describe("local memory vector file", () => {
  it("finds facts beyond the previous 40-candidate window, shares concurrent builds and reuses the file across sessions", async () => {
    const f = fixture();
    const target = f.save("Water the garden");
    for (let i = 0; i < 45; i++) f.save("Budget " + String(i).padStart(3, "0"));
    expect(f.brain.activeMemories().findIndex(m => m.id === target)).toBeGreaterThan(40);
    const tools = f.start();
    const results = await Promise.all([f.recall(tools), f.recall(tools)]);
    for (const text of results) expect(text).toContain("Water the garden");
    expect(f.passages).toHaveLength(46);
    expect(f.disk.files.size).toBe(1);
    expect(f.bytes()).not.toMatch(/Water the garden|Sensitive note|Pflanzen|Budget/);
    f.allow(false);
    expect(await f.recall()).not.toContain("Water");
    f.allow(true);
    expect(await f.recall()).toContain("Water");
    expect(f.passages).toHaveLength(46);
    const other = fixture(f.disk);
    other.save("Water another garden");
    expect(await other.recall()).not.toContain("Water the garden");
    expect(f.disk.files.size).toBe(2);
    await tools.memoryVectors.clear();
    expect(f.disk.files.size).toBe(1);
    expect(await other.recall()).toContain("Water another garden");
    expect(other.passages).toHaveLength(1);
  });

  it("re-embeds only edited content, purges revoked, superseded and trashed rows, resets on model changes and damaged files", async () => {
    const f = fixture();
    const first = f.save("Water the garden");
    const second = f.save("Water the tree");
    const third = f.save("Water the herbs");
    const fourth = f.save("Water the rose");
    f.save("Budget");
    await f.recall();
    renamePage(f.store, first, "Other");
    f.brain.setMemoryStatus(second, "To review");
    f.brain.setMemoryStatus(third, "Superseded");
    trashPages(f.store, [fourth]);
    expect(await f.recall()).not.toContain("Water");
    expect(f.passages.slice(5)).toEqual(["Other Sensitive note"]);
    for (const id of [second, third, fourth]) expect(f.bytes()).not.toContain(id);
    await f.recall(f.start({ ...f.model, id: "e5@2" }));
    expect(f.passages).toHaveLength(8);
    for (const bytes of f.disk.files.values()) bytes.fill(0);
    await f.recall(f.start({ ...f.model, id: "e5@2" }));
    expect(f.passages).toHaveLength(10);
  });

  it("builds ahead of the first request without embedding a synthetic query", async () => {
    const f = fixture(), tools = f.start();
    f.save("Water the garden");
    const run = vi.spyOn(f.model, "embed");
    await tools.memoryVectors.prepare(f.model, 2);
    expect(run.mock.calls.map(call => call[2])).toEqual(["passage"]);
    expect(await f.recall(tools)).toContain("Water");
    expect(run.mock.calls.map(call => call[2])).toEqual(["passage", "query"]);
    f.allow(false);
    await tools.memoryVectors.clear();
    await tools.memoryVectors.prepare(f.model, 2);
    expect(f.disk.files.size).toBe(0);
  });

  it("prunes on a store change without a second query", async () => {
    const f = fixture(), tools = f.start();
    const id = f.save("Water the garden");
    await f.recall(tools);
    expect(f.bytes()).toContain(id);
    vi.useFakeTimers();
    try {
      f.brain.setMemoryStatus(id, "To review");
      tools.memoryVectors.noteChange();
      await vi.runAllTimersAsync();
      expect(f.disk.files.size).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each(["deny", "trash"])("prunes an indexed memory when source access changes by %s, even without another query", async action => {
    const f = fixture(), tools = f.start();
    const source = createPage(f.store, { title: "Garden plan" });
    const { id } = f.brain.remember({ fact: "Water the garden", source });
    await f.recall(tools);
    expect(f.bytes()).toContain(id);
    vi.useFakeTimers();
    const stop = f.store.observe(change => tools.memoryVectors.noteChange(change));
    try {
      if (action === "deny") new AgentStore(f.store).saveMain(d => { d.permissions.rules = "deny based.read_page(" + source + ")"; });
      else trashPages(f.store, [source]);
      await vi.runAllTimersAsync();
      expect(f.disk.files.size).toBe(0);
      expect(await f.recall(tools)).not.toContain("Water");
    } finally { stop(); vi.useRealTimers(); }
  });

  it("does not store private text after review or permission changes during inference", async () => {
    const f = fixture();
    const id = f.save("Water the garden");
    const guarded = (change: () => void) => f.start({
      ...f.model,
      embed: (...args) => {
        if (args[2] === "passage") change();
        return f.model.embed(...args);
      },
    });
    expect(await f.recall(guarded(() => f.brain.setMemoryStatus(id, "To review")))).not.toContain("Water");
    expect(f.disk.files.size).toBe(0);
    f.brain.setMemoryStatus(id, "Active");
    expect(await f.recall(guarded(() => f.allow(false)))).not.toContain("Water");
    expect(f.disk.files.size).toBe(0);
  });

  it("orders Revoke after any outstanding write and still matches with unavailable storage", async () => {
    const f = fixture();
    f.save("Water the garden");
    const tools = f.start();
    const put = f.disk.put.bind(f.disk);
    let cleared: Promise<void> | undefined;
    f.disk.put = async (path, bytes) => {
      f.allow(false);
      cleared = tools.memoryVectors.clear();
      await put(path, bytes);
    };
    expect(await f.recall(tools)).not.toContain("Water");
    await cleared;
    expect(f.disk.files.size).toBe(0);
    f.allow(true);
    f.disk.put = async () => { throw new Error("Storage unavailable"); };
    expect(await f.recall()).toContain("Water");
  });
});
