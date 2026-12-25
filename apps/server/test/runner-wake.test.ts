// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Aufträge am Server beginnen mit ihrem Anlass, nicht erst mit dem nächsten Takt. Der Takt steht hier auf einer Stunde.
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentStore, fromMs, ModelEngine, ScriptedEngine, type AIProvider } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { EffectLedger } from "../src/effect-ledger.js";
import { APP_GRACE_SECONDS } from "../src/home-tasks.js";
import { Scheduler } from "../src/scheduler.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => { for (const fn of cleanups.splice(0)) await fn(); vi.useRealTimers(); });

function fixture() {
  const store = new WorkspaceStore({ node: "a", persistence: new MemoryPersistence(), now: () => fromMs(Date.now()) });
  const a = new AgentStore(store);
  const db = openNodeDatabase(":memory:");
  let calls = 0, running = 0, most = 0;
  const provider: AIProvider = {
    id: "fake", displayName: "fake", models: ["m"],
    async stream(_messages, opts) {
      calls++;
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      const content = JSON.stringify({ actions: [{ type: "answer", text: "Ready" }] });
      opts.onEvent?.({ type: "textDelta", text: content });
      return { message: { role: "assistant", content }, usage: { inputTokens: 1, outputTokens: 1 }, thinking: "" };
    },
  };
  const engine = new ScriptedEngine({ script: [{ text: "Found." }] });
  const modelReady = vi.fn(async () => true);
  const scheduler = new Scheduler(store, { intervalMs: 3_600_000, ledger: new EffectLedger(db), projectModel: new ModelEngine({ provider, model: "m" }), engine: () => engine, modelReady });
  scheduler.start();
  cleanups.push(async () => { await scheduler.stop(); db.close(); });
  return { store, a, engine, scheduler, modelReady, calls: () => calls, most: () => most };
}

describe("Weckrufe statt Takt", () => {
  it("mehrere Aufträge eines Projekts laufen nacheinander sofort durch, einer zur Zeit", async () => {
    const s = fixture();
    const projectID = s.a.createProject("Site").id;
    s.a.updateProject(projectID, { backgroundTasks: true });
    const ids = [1, 2, 3].map((n) => s.a.createTask("Plan " + n, { projectID }).id);
    await expect.poll(() => ids.map((id) => s.a.task(id).data.state)).toEqual(["done", "done", "done"]);
    expect(s.calls()).toBe(3);
    expect(s.most()).toBe(1);
  });

  it("ein Auftrag, der auf Budget wartet, weckt sich nicht selbst", async () => {
    const s = fixture();
    const projectID = s.a.createProject("Site").id;
    s.a.saveMain((d) => { d.monthlyBudgetEUR = 0; });
    s.a.updateProject(projectID, { backgroundTasks: true });
    const cycle = vi.spyOn(s.scheduler.projects!, "cycle");
    const id = s.a.createTask("Plan", { projectID }).id;
    await expect.poll(() => s.a.task(id).data.state === "received" ? s.a.task(id).data.waiting : s.a.task(id).data.error).toBeTruthy();
    await new Promise((r) => setTimeout(r, 50));
    expect(s.calls()).toBe(0);
    const settled = cycle.mock.calls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(cycle.mock.calls.length).toBe(settled);
  });

  it("ein Auftrag von Home beginnt genau nach der Wartezeit für die App", async () => {
    vi.useFakeTimers();
    const s = fixture();
    const id = s.a.createTask("Compare offers").id;
    await vi.advanceTimersByTimeAsync((APP_GRACE_SECONDS - 1) * 1000);
    expect(s.modelReady).not.toHaveBeenCalled();
    expect(s.a.task(id).data.delegatedRunIDs).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.a.task(id).data.delegatedRunIDs).toHaveLength(1);
    expect(s.engine.requests).toHaveLength(1);
  });

  it("spät eingetroffene Aufträge lässt er zuerst der App, die sie schickt", async () => {
    vi.useFakeTimers();
    const s = fixture();
    const id = s.a.createTask("Compare offers").id;
    s.store.transact("Sync", (tx) => tx.update(id, (b) => { const d = (b.props as unknown as { task: { updatedAt: number; createdAt: number } }).task; d.createdAt -= 600; d.updatedAt -= 600; }));
    await vi.advanceTimersByTimeAsync(5000);
    s.a.claim(id, "tab");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.a.task(id).data.delegatedRunIDs).toBeUndefined();
  });
});
