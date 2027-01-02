// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// „Prepare it“ beginnt einen eigenen Entwurf und lässt die Aufgabe sonst, wie sie ist (#624): gegen echten Store und echte Läufe geprüft.
import { AgentStore, createTask, delegateTask, isPreparation, MAIN_AGENT_ID, prepareTask, taskAssignees, TaskRowAgents, taskState } from "@based/brain";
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

const WRITING = "Writing a draft into the task…";
type Query = { op: string; id: string; rowID: string };

function open() {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const link = new TaskRowAgents(store, agents, { remoteDelayMs: () => 0, onError: (e) => { throw e; } });
  const made = createTask(store, { title: "Write the agenda" });
  if (!made.ok) throw new Error(made.message);
  const rowID = made.rowID;
  const navigate = vi.fn();
  const client = { getState: () => ({}), agents: async (q: Query) => {
    switch (q.op) {
      case "taskState": return taskState(store, agents, q.rowID);
      case "prepareTask": return prepareTask(store, agents, q.rowID);
      case "run": return agents.run(q.id);
      case "stopRun": return agents.stopRun(q.id);
      default: throw new Error(q.op);
    }
  } } as unknown as StoreClient;
  const node = () => <FirstDays client={client} ai ready onOpenPage={vi.fn()} onNavigate={navigate}
    state={{ ready: true, status: { state: "idle" }, agents: agents.snapshot() } as unknown as ShellState} />;
  firstDays.set({ startedAt: Date.now(), task: { id: rowID, at: Date.now() } });
  let view = mount(node());
  const show = async () => { await settle(); view.render(node()); await settle(); };
  const runs = () => agents.runs().filter((r) => r.data.taskRowID === rowID);
  return {
    rowID, show, runs, navigate,
    drafts: () => runs().filter((r) => isPreparation(r.data)),
    run: (id: string) => agents.run(id)!,
    /** Der Lauf endet; sein Text steht erst mit `deliver` in der Aufgabe. */
    finish: (id: string) => agents.updateRun(id, { status: "done", result: "First draft" }),
    deliver: (id: string) => link.report(id),
    stop: (id: string) => agents.stopRun(id),
    people: () => taskAssignees(store, rowID),
    /** Ein Auftrag, der nicht aus der Checkliste kommt. */
    give: (agentID: string = MAIN_AGENT_ID) => {
      const r = delegateTask(store, agents, { to: { agentID }, text: "", rowID });
      if (r.status !== "assigned") throw new Error(r.status);
      return r.run.id;
    },
    agent: (name: string) => agents.createAgent({ name }).id,
    step: () => view.host.querySelector<HTMLElement>("[data-step=prepare]")!,
    offered: (label: string) => !!view.button(label),
    press: async (label: string) => { view.press(label); await show(); },
    prepare: async () => { view.press("Prepare it"); await show(); },
    /** Fenster neu geladen: nur was gespeichert ist, zählt noch. */
    reload: async () => { view.unmount(); firstDays._reset(); view = mount(node()); await show(); },
    close: () => view.unmount(),
  };
}

let t: ReturnType<typeof open>;
beforeEach(() => { offers.length = 0; t = open(); });
afterEach(() => { t.close(); vi.useRealTimers(); firstDays.set(undefined); });

it("„Prepare it“ beginnt einen Entwurf und weist die Aufgabe niemandem zu", async () => {
  const before = t.people();
  await t.prepare();
  expect(t.runs()).toHaveLength(1);
  expect(t.drafts()).toHaveLength(1);
  expect(t.people()).toEqual(before);
  expect(t.step().textContent).toContain(WRITING);
});

it("ein fremder abgebrochener Auftrag läuft nicht wieder an: „Prepare it“ beginnt eine eigene Vorbereitung", async () => {
  const other = t.give();
  t.stop(other);
  await t.reload();
  const before = t.people();
  await t.prepare();
  expect(t.run(other).data.status).toBe("cancelled");
  expect(t.drafts().map((r) => r.data.status)).toEqual(["queued"]);
  expect(t.people()).toEqual(before);
});

it("ein fremder fertiger Auftrag hakt den Schritt nicht ab, und die eigene Vorbereitung nimmt ihm nichts weg", async () => {
  const other = t.give();
  t.finish(other);
  await t.reload();
  expect(t.step().dataset.done).toBeUndefined();
  const before = t.people();
  await t.prepare();
  const [own] = t.drafts();
  expect(t.people()).toEqual(before);
  await offers.at(-1)!.undo();
  expect(t.run(own!.id).data.status).toBe("cancelled");
  expect(t.run(other).data.status).toBe("done");
  expect(t.people()).toEqual(before);
});

it("arbeitet schon jemand an der Aufgabe, zeigt der Schritt diesen Lauf und bietet keinen zweiten an", async () => {
  for (const agentID of [MAIN_AGENT_ID, t.agent("Ann")]) {
    const other = t.give(agentID);
    await t.reload();
    expect(t.offered("Prepare it")).toBe(false);
    expect(t.step().textContent).toContain("An agent is already working on this task.");
    await t.press("Open run");
    expect(t.navigate).toHaveBeenLastCalledWith({ name: "agent", id: other });
    t.stop(other);
  }
  expect(t.drafts()).toEqual([]);
});

it("kommt ein anderer Auftrag dem Klick zuvor, entsteht kein zweiter und der Schritt zeigt ihn", async () => {
  const other = t.give(t.agent("Ann")); // die Ansicht weiß noch nichts davon
  await t.prepare();
  expect(t.runs().map((r) => r.id)).toEqual([other]);
  expect(offers).toEqual([]);
  expect(t.step().textContent).toContain("An agent is already working on this task.");
});

it("nach Abbruch beginnt ein neuer Entwurf, auch nach dem Neuladen; der alte Lauf bleibt beendet", async () => {
  await t.prepare();
  const [own] = t.drafts();
  t.stop(own!.id);
  await t.reload();
  await t.prepare();
  expect(t.run(own!.id).data.status).toBe("cancelled");
  expect(t.drafts().filter((r) => r.data.status === "queued")).toHaveLength(1);
});

it("Vorbereiten, Undo, erneut vorbereiten: abgehakt wird erst, wenn der Entwurf in der Aufgabe steht", async () => {
  await t.prepare();
  await offers.at(-1)!.undo();
  await t.show();
  await t.prepare();
  const second = t.drafts().find((r) => r.data.status === "queued")!.id;
  t.finish(second);
  await t.reload();
  expect(t.step().dataset.done).toBeUndefined();
  expect(t.step().textContent).toContain(WRITING);
  t.deliver(second);
  await t.reload();
  expect(t.step().dataset.done).toBe("");
  expect(firstDays.get()?.preparedAt).toEqual(expect.any(Number));
});

it("fertig, aber ohne Entwurf in der Aufgabe: nach kurzem Warten sagt der Schritt es und bietet einen neuen Versuch an", async () => {
  await t.prepare();
  const [own] = t.drafts();
  t.finish(own!.id);
  vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ["Date"] });
  await t.reload();
  expect(t.step().dataset.done).toBeUndefined();
  expect(t.step().textContent).toContain("That did not work.");
  await t.press("Try again");
  expect(t.drafts().map((r) => r.data.status).sort()).toEqual(["done", "queued"]);
});

it("Undo beendet die Vorbereitung, Redo beginnt eine neue", async () => {
  await t.prepare();
  const [first] = t.drafts();
  await offers.at(-1)!.undo();
  expect(t.run(first!.id).data.status).toBe("cancelled");
  await offers.at(-1)!.redo!();
  await t.show();
  const second = t.drafts().find((r) => r.id !== first!.id)!;
  expect(second.data.status).toBe("queued");
  await offers.at(-1)!.undo();
  expect(t.run(second.id).data.status).toBe("cancelled");
});

it("ein älterer Stand behält die fertige Vorbereitung", async () => {
  firstDays.update({ preparedAt: Date.now() });
  await t.reload();
  expect(t.step().dataset.done).toBe("");
});
