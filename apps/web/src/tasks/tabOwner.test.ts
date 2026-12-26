// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein doppelter Tab erbt die Kennung des ersten (sessionStorage wird mitkopiert). Beide hielten sich für denselben und
// brachen einander die Läufe ab (Prüfung 26.12.2026).
import { expect, it, vi } from "vitest";
import { claimTabOwner, TasksRuntime } from "./runtime.js";

/** Web Locks über mehrere Tabs: jeder Name hat einen Halter, bis er losgelassen wird. */
function locks() {
  const taken = new Set<string>();
  return { taken, request: (name: string, opts: { signal?: AbortSignal }, run: () => Promise<unknown>) => new Promise((resolve, reject) => {
    if (!taken.has(name)) { taken.add(name); resolve(run()); return; }
    opts.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  }) } as unknown as NonNullable<Parameters<typeof claimTabOwner>[0]> & { taken: Set<string> };
}

it("ist die Kennung schon vergeben, bekommt der zweite Tab eine eigene", async () => {
  const shared = locks();
  shared.taken.add("based.tasks.tab-first");
  const mine = await claimTabOwner(shared, "tab-first", 20);
  expect(mine).not.toBe("tab-first");
  expect(shared.taken.has("based.tasks." + mine)).toBe(true);
  expect(await claimTabOwner(locks(), "tab-free", 20)).toBe("tab-free");
});

it("Einen Auftrag des Hauptagenten anhalten: erst die Arbeit, dann der Eintrag", async () => {
  const order: string[] = [];
  const fake = {
    agents: { cancel: (id: string) => order.push("agent " + id) },
    runner: { cancel: vi.fn(async (id: string) => { order.push("task " + id); }) },
    client: { agents: async (q: { op: string; id: string }) => (q.op === "run" ? { data: { kind: "main", taskID: "t1" } } : void order.push(q.op + " " + q.id)) },
  };
  await TasksRuntime.prototype.stopRun.call(fake as unknown as TasksRuntime, "r1");
  expect(order).toEqual(["agent r1", "task t1", "stopRun r1"]);
});
