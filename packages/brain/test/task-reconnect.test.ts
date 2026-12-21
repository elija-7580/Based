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
