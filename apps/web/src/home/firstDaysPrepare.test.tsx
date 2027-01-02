// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// „Prepare it“ kennt nur den eigenen Vorbereitungslauf (#624): gegen echten Store und echte Läufe geprüft.
import { AgentStore, createTask, delegateTask, MAIN_AGENT_ID, taskAssignees, undoAssign, type AssignBack, type DelegateInput } from "@based/brain";
import { dueState } from "@based/brain/home";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { firstDays } from "./firstDays.js";
import { FirstDays } from "./FirstDaysList.js";

const offers = vi.hoisted(() => [] as { undo: () => Promise<unknown>; redo?: () => Promise<unknown> }[]);
vi.mock("../shell/pageUndo.js", async (load) => ({ ...await load<object>(),
  offerUndo: (_text: string, undo: () => Promise<unknown>, { redo }: { redo?: () => Promise<unknown> } = {}) => { offers.push({ undo, ...(redo ? { redo } : {}) }); } }));
vi.mock("../tasks/runtime.js", () => ({ tasksRuntime: (client: StoreClient) => ({ stopRun: (id: string) => client.agents({ op: "stopRun", id }) }) }));

const ONLY = "Only prepare this task, do not carry it out.";
type Query = DelegateInput & { op: string; id: string; rowID: string; attempt?: number; back: AssignBack };

function open() {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const made = createTask(store, { title: "Write the agenda" });
  if (!made.ok) throw new Error(made.message);
  const rowID = made.rowID;
  const client = { getState: () => ({}), agents: async (q: Query) => {
    switch (q.op) {
      case "taskState": return dueState(store, q.rowID);
      case "run": return agents.run(q.id);
      case "stopRun": return agents.stopRun(q.id);
      case "retryRun": return agents.restartRun(q.id, q.attempt);
      case "delegate": return delegateTask(store, agents, q);
      case "undoAssign": return undoAssign(store, q.rowID, q.back);
      default: throw new Error(q.op);
    }
  } } as unknown as StoreClient;
  const node = () => <FirstDays client={client} ai ready onOpenPage={vi.fn()} onNavigate={vi.fn()}
    state={{ ready: true, status: { state: "idle" }, agents: agents.snapshot() } as unknown as ShellState} />;
  firstDays.set({ startedAt: Date.now(), task: { id: rowID, at: Date.now() } });
  let view = mount(node());
  const show = async () => { await settle(); view.render(node()); await settle(); };
  return {
    rowID, show,
    runs: () => agents.runs().filter((r) => r.data.taskRowID === rowID),
    run: (id: string) => agents.run(id)!,
    order: (id: string) => JSON.stringify(agents.run(id)!.data),
    finish: (id: string) => agents.updateRun(id, { status: "done", result: "Draft" }),
    stop: (id: string) => agents.stopRun(id),
    assigned: () => taskAssignees(store, rowID).assignees,
    /** Ein Auftrag, der nicht aus der Checkliste kommt. */
    give: (agentID: string = MAIN_AGENT_ID) => {
      const r = delegateTask(store, agents, { to: { agentID }, text: "", rowID });
      if (r.status !== "assigned") throw new Error(r.status);
      return r.run.id;
    },
    agent: (name: string) => agents.createAgent({ name }).id,
    step: () => view.host.querySelector<HTMLElement>("[data-step=prepare]")!,
    prepare: async () => { view.press("Prepare it"); await show(); },
    /** Fenster neu geladen: nur was gespeichert ist, zählt noch. */
    reload: async () => { view.unmount(); firstDays._reset(); view = mount(node()); await show(); },
    close: () => view.unmount(),
  };
}

let t: ReturnType<typeof open>;
beforeEach(() => { offers.length = 0; t = open(); });
afterEach(() => { t.close(); firstDays.set(undefined); });

it("ein fremder abgebrochener Auftrag läuft nicht wieder an: „Prepare it“ beginnt eine eigene Vorbereitung", async () => {
  const other = t.give();
  t.stop(other);
  await t.show();
  await t.reload();
  await t.prepare();
  expect(t.run(other).data.status).toBe("cancelled");
  const own = t.runs().find((r) => r.id !== other)!;
  expect(t.order(own.id)).toContain(ONLY);
  expect(firstDays.get()?.prepareRun).toBe(own.id);
  expect(t.step().textContent).toContain("Writing a draft into the task…");
});

it("ein fremder fertiger Auftrag hakt den Schritt nicht ab, auch nicht nach dem Neuladen, und eine eigene Vorbereitung bleibt möglich", async () => {
  const other = t.give();
  t.finish(other);
  await t.show();
  await t.reload();
  expect(t.step().dataset.done).toBeUndefined();
  expect(firstDays.get()?.preparedAt).toBeUndefined();
  await t.prepare();
  const own = t.runs().find((r) => r.id !== other)!;
  expect(t.order(own.id)).toContain(ONLY);
  expect(firstDays.get()?.prepareRun).toBe(own.id);
  // Zurückgenommen wird nur die Vorbereitung; zuständig war der Agent schon vorher.
  await offers.at(-1)!.undo();
  expect(t.run(own.id).data.status).toBe("cancelled");
  expect(t.run(other).data.status).toBe("done");
  expect(t.assigned()).toEqual(["agent:" + MAIN_AGENT_ID]);
});

it("arbeitet der Agent gerade an einem fremden Auftrag, sagt „Prepare it“ das, statt still nichts zu tun", async () => {
  const other = t.give();
  await t.show();
  expect(t.step().textContent).not.toContain("Writing a draft");
  await t.prepare();
  expect(t.step().querySelector("[role=alert]")?.textContent).toBe("Based is already working on this task. Try again when it is done.");
  expect(t.runs().map((r) => r.id)).toEqual([other]);
  expect(firstDays.get()?.prepareRun).toBeUndefined();
});

it("der eigene abgebrochene Lauf wird wiederholt, auch nach dem Neuladen und neben einem jüngeren fremden", async () => {
  await t.prepare();
  const [own] = t.runs();
  t.stop(own!.id);
  const other = t.give(t.agent("Ann"));
  t.stop(other);
  await t.reload();
  await t.prepare();
  expect(t.run(own!.id).data).toMatchObject({ status: "queued", retryCount: 1 });
  expect(t.run(other).data.status).toBe("cancelled");
  expect(t.runs()).toHaveLength(2);
});

it("der eigene fertige Lauf hakt den Schritt ab; nach Undo und Redo zählt der neue", async () => {
  await t.prepare();
  const first = firstDays.get()!.prepareRun!;
  await offers.at(-1)!.undo();
  await offers.at(-1)!.redo!();
  await t.show();
  const second = firstDays.get()!.prepareRun!;
  expect(second).not.toBe(first);
  t.finish(second);
  await t.show();
  expect(t.step().dataset.done).toBe("");
  await t.reload();
  expect(t.step().dataset.done).toBe("");
});

it("ein älterer Stand ohne Kennung behält die fertige Vorbereitung", async () => {
  firstDays.update({ preparedAt: Date.now() });
  await t.reload();
  expect(t.step().dataset.done).toBe("");
});
