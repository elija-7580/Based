// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it } from "vitest";
import { AgentStore, ScriptedEngine, type TaskData } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { APP_GRACE_SECONDS, MAX_AGE_SECONDS } from "../src/home-tasks.js";
import { Scheduler } from "../src/scheduler.js";

function fixture(modelReady = async () => true) {
  const store = new WorkspaceStore({ node: "a", persistence: new MemoryPersistence() });
  const a = new AgentStore(store);
  const engine = new ScriptedEngine({ script: [{ text: "Three offers found." }] });
  const scheduler = new Scheduler(store, { engine: () => engine, modelReady });
  const patch = (id: string, change: (d: TaskData) => void) => store.transact("Test", (tx) => tx.update(id, (b) => {
    change((b.props as unknown as { task: TaskData }).task);
  }));
  /** A request nobody touched for `seconds`. */
  const submit = (seconds = APP_GRACE_SECONDS + 5, opts: Parameters<AgentStore["createTask"]>[1] = {}) => {
    const { id } = a.createTask("Compare three offers", opts);
    patch(id, (d) => { d.createdAt -= seconds; d.updatedAt -= seconds; });
    return id;
  };
  const settle = async () => {
    for (let i = 0; i < 40 && a.runs().some((r) => r.data.kind === "subagent" && !["done", "failed"].includes(r.data.status)); i++) {
      await scheduler.cycle();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return { store, a, engine, scheduler, submit, patch, settle };
}

describe("Requests from Home without an open app", () => {
  it("runs on the server and brings the result back to the request", async () => {
    const s = fixture();
    const id = s.submit();
    await s.scheduler.cycle();
    await s.settle();
    const { data } = s.a.task(id);
    expect(data.delegatedRunIDs).toHaveLength(1);
    expect(s.a.run(data.delegatedRunIDs![0]!)?.data).toMatchObject({ status: "done", instructions: "Compare three offers", result: "Three offers found." });
    expect(data.state).toBe("question");
    expect(data.result).toContain("Three offers found.");
    await s.scheduler.cycle();
    expect(s.engine.requests).toHaveLength(1);
  });

  it("picks up at once what an app without a model set aside, and what an app dropped halfway", async () => {
    const s = fixture();
    const noModel = s.submit(0);
    s.a.apply(noModel, { type: "wait", reason: "no model set up" });
    const dropped = s.submit(400);
    s.patch(dropped, (d) => { d.state = "understanding"; d.lease = { owner: "tab", until: s.store.now() - 1 }; });
    await s.scheduler.cycle();
    expect(s.a.task(noModel).data.delegatedRunIDs).toHaveLength(1);
    expect(s.a.task(dropped).data.delegatedRunIDs).toHaveLength(1);
  });

  it("leaves fresh, claimed, old, budget-stopped and project requests alone", async () => {
    const s = fixture();
    const projectID = s.a.createProject("Site").id;
    const claimed = s.submit(100);
    s.a.claim(claimed, "tab");
    const budget = s.submit(100);
    s.patch(budget, (d) => { d.waiting = "monthly budget reached"; });
    const ids = [s.submit(0), claimed, s.submit(MAX_AGE_SECONDS + 60), budget, s.submit(100, { projectID })];
    await s.scheduler.cycle();
    for (const id of ids) expect(s.a.task(id).data.delegatedRunIDs).toBeUndefined();
    expect(s.engine.requests).toHaveLength(0);
  });

  it("stays with the app while no provider is ready or a rule forbids it", async () => {
    const off = fixture(async () => false);
    const waiting = off.submit();
    await off.scheduler.cycle();
    expect(off.a.task(waiting).data.state).toBe("received");
    const denied = fixture();
    denied.a.saveMain((d) => { d.permissions.rules = "deny based.background_tasks"; });
    const id = denied.submit();
    await denied.scheduler.cycle();
    expect(denied.a.task(id).data.state).toBe("received");
  });

  it("asks first when the rules say so", async () => {
    const s = fixture();
    s.a.saveMain((d) => { d.permissions.rules = "ask based.spawn_agent"; });
    const id = s.submit();
    await s.scheduler.cycle();
    expect(s.a.task(id).data.state).toBe("proposal");
    expect(s.engine.requests).toHaveLength(0);
  });
});
