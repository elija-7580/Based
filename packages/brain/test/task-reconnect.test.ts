// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it, vi } from "vitest";
import { AgentStore, localBackend, RulesPlannerEngine, TaskRunner } from "../src/index.js";

function gate() {
  let open!: () => void;
  const ready = new Promise<void>(resolve => { open = resolve; });
  return { ready, open };
}

// A worker can report a waiting task before acknowledging release of its lease.
// Hold the acknowledgement until both resume calls have seen the waiting task.
async function interrupted(waiting: "offline" | "no model set up", stop = false) {
  const store = new WorkspaceStore({ node: "resume", persistence: new MemoryPersistence() });
  const backend = localBackend(new AgentStore(store));
  const releasing = gate(), release = gate(), scanned = gate();
  const execute = vi.fn(backend.execute);
  let connected = false, reads = 0;
  const model = new RulesPlannerEngine();
  const runner = new TaskRunner({
    backend: {
      ...backend, execute,
      release: async (id, owner) => {
        releasing.open();
        await release.ready;
        await backend.release(id, owner);
      },
      tasks: async () => {
        const tasks = await backend.tasks();
        if (++reads === 2) scanned.open();
        return tasks;
      },
    },
    online: () => waiting !== "offline" || connected,
    engine: () => waiting === "offline" || connected ? model : undefined,
    today: () => "2026-11-10",
  });
  const { id } = await runner.submit("Buy milk tomorrow");
  await releasing.ready;
  expect((await backend.task(id)).data).toMatchObject({ state: "received", waiting });
  connected = true;
  const resumed = Promise.all([runner.resume(), runner.resume()]);
  await scanned.ready;
  if (stop) runner.stop();
  release.open();
  await resumed;
  await runner.idle();
  return { task: (await backend.task(id)).data, execute };
}

it.each(["offline", "no model set up"] as const)("resumes exactly once during release after %s", async reason => {
  const { task, execute } = await interrupted(reason);
  expect(task.state).toBe("done");
  expect(task.waiting).toBeUndefined();
  expect(execute).toHaveBeenCalledTimes(1);
});

it("does not resume a stopped runner after a delayed release", async () => {
  const { task, execute } = await interrupted("offline", true);
  expect(task.state).toBe("received");
  expect(execute).not.toHaveBeenCalled();
});

// Der Knopf der Karte kommt an, während der Runner die Lease des Vorschlags noch abgibt: das „Go ahead“ darf nicht
// an der auslaufenden Bearbeitung hängen bleiben, sonst steht der Auftrag bis zum nächsten Takt auf „doing it“.
it.each([["confirm"], ["answer"]] as const)("carries on when %s arrives during release", async button => {
  const store = new WorkspaceStore({ node: "buttons", persistence: new MemoryPersistence() });
  const backend = localBackend(new AgentStore(store));
  const releasing = gate(), release = gate();
  const execute = vi.fn(backend.execute);
  const runner = new TaskRunner({
    backend: {
      ...backend, execute,
      release: async (id, owner) => {
        releasing.open();
        await release.ready;
        await backend.release(id, owner);
      },
    },
    engine: () => new RulesPlannerEngine(),
    today: () => "2026-11-10",
  });
  const { id } = await runner.submit(button === "confirm" ? "Research Yjs, Automerge and Loro in parallel, then write a comparison" : "Add this to the project: Publit");
  await releasing.ready;
  const before = (await backend.task(id)).data;
  expect(before.state).toBe(button === "confirm" ? "proposal" : "question");
  const pressed = button === "confirm" ? runner.confirm(id) : runner.answer(id, before.question!.options[0]!);
  await vi.waitFor(async () => expect((await backend.task(id)).data.state).not.toBe(before.state));
  release.open();
  await pressed;
  await runner.idle();
  expect(["executing", "understanding", "received"]).not.toContain((await backend.task(id)).data.state);
  expect(execute.mock.calls.length).toBeLessThanOrEqual(1);
  if (button === "confirm") expect(execute).toHaveBeenCalledTimes(1);
});

it("discards a delayed plan at commit time if a different runner has taken over", async () => {
  const store = new WorkspaceStore({ node: "handover", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const backend = localBackend(agents);
  const runner = new TaskRunner({ owner: "first", engine: () => new RulesPlannerEngine(),
    backend: { ...backend, apply: async (id, event) => {
      if (event.type === "planned") {
        agents.release(id, "first");
        expect(agents.claim(id, "second")).toBe(true);
      }
      return backend.apply(id, event);
    } },
  });
  const { id } = await runner.submit("Buy milk tomorrow");
  await runner.idle();
  expect(agents.task(id).data).toMatchObject({ state: "understanding", lease: { owner: "second" } });
  expect(agents.task(id).data.plan).toBeUndefined();
  agents.release(id, "second");
  await new TaskRunner({ backend, engine: () => new RulesPlannerEngine() }).resume();
  expect(agents.task(id).data.state).toBe("done");
});

it("respects a model limit across planner restarts and keeps the original run ID", async () => {
  const store = new WorkspaceStore({ node: "limits", persistence: new MemoryPersistence() });
  const backend = localBackend(new AgentStore(store));
  let time = Date.UTC(2026, 11, 28);
  const now = () => time;
  const old = new TaskRunner({ backend, now, engine: () => ({ label: "plan", run: () => { throw new Error("Weekly limit reached"); } }) });
  const { id } = await old.submit("Buy milk tomorrow");
  await old.idle();
  const task = await backend.task(id);
  expect(task.data.waiting).toBe("plan limit reached");
  const engine = vi.fn(() => new RulesPlannerEngine());
  const next = new TaskRunner({ backend, now, engine });
  await next.resume();
  expect(engine).not.toHaveBeenCalled();
  time += 1_800_001;
  await next.resume();
  expect((await backend.task(id)).data).toMatchObject({ state: "done", runID: task.data.runID });
  expect((await backend.task(id)).data.planRetry).toBeUndefined();
});
