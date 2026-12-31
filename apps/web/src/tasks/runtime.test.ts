// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { AgentStore, fromMs, MAIN_AGENT_ID, type AgentRunnerOptions, type RoutineTrigger, type RunData } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import type { AiConfig } from "../chat/aiConfig.js";
import { syncConfig } from "../shell/storage.js";
import type { StoreClient } from "../worker/client.js";
import { claimOnServer } from "./runClaims.js";
import { TasksRuntime } from "./runtime.js";

const now = Date.now();
vi.mock("../calendar/store.js", async (original) => ({
  ...(await original<object>()),
  calendarStore: () => ({ refresh: async () => undefined, getState: () => ({ events: [{ id: "e1", title: "Garden club", startMs: now + 600_000, endMs: now + 4_200_000, allDay: false, calendarID: "caldav-1", calendar: "Work" }] }) }),
}));
afterEach(() => syncConfig.set(undefined));

function device(claim: AgentRunnerOptions["reserve"] & {}, o: { model?: boolean; clockSkew?: number } = {}) {
  const store = new WorkspaceStore({ node: "d", persistence: new MemoryPersistence() }), agents = new AgentStore(store);
  const ops: Record<string, (r: { id: string; cause: never; owner: string; patch: never }) => unknown> = {
    run: (r) => agents.run(r.id), runs: () => agents.runs(), schedules: () => agents.schedules(), main: () => agents.main(), plans: () => agents.plans(),
    fireRoutine: (r) => agents.fireRoutine(r.id, r.cause), claimRun: (r) => agents.claimRun(r.id, r.owner), updateRun: (r) => agents.updateRun(r.id, r.patch),
  };
  const client = {
    getState: () => ({ status: { clockSkew: o.clockSkew }, agents: { main: {}, schedules: agents.schedules(), runs: agents.runs() } }), subscribe: () => () => undefined, chatPagePaths: async () => [], chatToolSpecs: async () => ({ specs: [], write: [] }),
    agents: async (r: { op: string }) => ops[r.op]?.(r as never),
  } as unknown as StoreClient;
  const config = { subscribe: () => () => undefined, taskModel: () => (o.model ? { ref: "x/y" } : undefined) } as unknown as AiConfig;
  return { agents, runtime: new TasksRuntime(client, config, () => undefined, claim) };
}

for (const executes of [true, false]) {
  it(`Termin eines fremden Kalenders: Der Lauf entsteht einmal, auch ohne Modell hier, Server führt ${executes ? "" : "nicht "}selbst aus`, async () => {
    // Ohne Typen eingebunden: Der Server wird mit seinen eigenen geprüft (wie in collab.test.ts).
    const { startApp, TOKEN } = await vi.importActual<{ startApp(o: object): Promise<{ url: string; close(): Promise<void> }>; TOKEN: string }>("../../../server/test/helpers.ts");
    const app = await startApp({ scheduleEvery: false, ...(executes ? { agentEngine: () => ({ label: "x", async *run() { yield { type: "text" as const, text: "ok" }; } }) } : {}) });
    const claim = claimOnServer(() => ({ url: app.url, token: TOKEN }));
    const devices = [device(claim), device(claim)];
    // Zwei Geräte haben verschiedene Kennungen; hier teilen sie den Speicher des Tabs.
    devices[1]!.runtime.agents.rename("other");
    const routine = devices[0]!.agents.createSchedule("Prepare", "", "prepare", { trigger: { kind: "event", event: "calendar.event", leadMinutes: 15 } as RoutineTrigger });
    devices[1]!.agents.store.applyRemote([{ kind: "block", data: structuredClone(devices[0]!.agents.store.blocks.get(routine.id)!) }], []);
    for (const d of devices) await d.runtime.routinesTick(now);
    for (const d of devices) await d.runtime.routinesTick(now + 30_000);
    await app.close();
    expect(devices.map((d) => d.agents.runs().map((r) => r.data.status))).toEqual([["queued"], []]);
  }, 30_000); // lädt den ganzen Server
}

it("ohne Modell auf diesem Gerät bleibt ein Lauf eingereiht, wenn ein Server andere Geräte verbindet", async () => {
  syncConfig.set({ url: "https://s", token: "t" });
  const asked: string[] = [];
  const { agents, runtime } = device(async (run) => { asked.push(run); return true; });
  const queued = agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "x", instructions: "x" }).id;
  await runtime.agentsTick();
  expect(asked).toEqual([]);
  expect(agents.run(queued)?.data.status).toBe("queued");
  const run = (extra: Partial<RunData> = {}) => ({ ...agents.run(queued)!.data, ...extra });
  expect(runtime.canRun(run())).toBe(false);
  // Ohne Server gibt es kein anderes Gerät: Der Lauf endet mit dem Grund. Eine Freigabe bleibt trotzdem bestehen.
  syncConfig.set(undefined);
  expect(runtime.canRun(run())).toBe(true);
  expect(runtime.canRun(run({ resume: { callID: "c", name: "mail_send", arguments: {}, ok: true } }))).toBe(false);
  expect(device(async () => true, { model: true }).runtime.canRun(run({ resume: { callID: "c", name: "mail_send", arguments: {}, ok: true } }))).toBe(true);
});

it("die Uhr des Servers entscheidet, ob ein Lauf verlassen ist", async () => {
  const asked: string[] = [];
  const { agents, runtime } = device(async (run) => { asked.push(run); return true; }, { model: true, clockSkew: -600 });
  // Dieses Gerät geht zehn Minuten vor; nach der Uhr des Servers gilt die Lease noch.
  const id = agents.createRun({ kind: "subagent", status: "running", agentID: MAIN_AGENT_ID, title: "x", lease: { owner: "laptop", until: fromMs(Date.now() - 600_000) + 200 } }).id;
  await runtime.agentsTick();
  expect(asked).toEqual([]);
  expect(agents.run(id)?.data).toMatchObject({ status: "running", lease: { owner: "laptop" } });
});

it("routes read-only questions and background tasks by the saved conversation turn", async () => {
  const { agents, runtime } = device(async () => true);
  const old = Object.getOwnPropertyDescriptor(globalThis, "__basedTasks");
  const changed = vi.fn();
  const off = runtime.subscribe(changed);
  try {
    runtime.installTestHook();
    const hooks = (globalThis as unknown as { __basedTasks: {
      useTalkScript(reply: { text: string }[], work: { text: string }[]): void;
      useModel(): void;
    } }).__basedTasks;
    const before = runtime.getState();
    hooks.useTalkScript([{ text: "On Friday." }], [{ text: "Background result." }]);
    const ask = agents.createRun({ kind: "chat", conversation: "main", status: "queued", agentID: MAIN_AGENT_ID, title: "Question", instructions: "When?" });
    const job = agents.createRun({ kind: "subagent", conversation: "main", status: "queued", agentID: MAIN_AGENT_ID, title: "Prepare", instructions: "Review." });
    async function answer(runID: string, system: string) {
      const engine = await runtime["agentEngine"]({ runID, agentID: MAIN_AGENT_ID, policy: { mode: "plan" } });
      const text: string[] = [];
      for await (const event of engine!.run({ system, prompt: "When?" }, new AbortController().signal)) {
        if (event.type === "text") text.push(event.text);
      }
      return text;
    }
    expect(await answer(ask.id, "Answer the question using the available results and permitted reads.")).toEqual(["On Friday."]);
    expect(await answer(job.id, "A quotation about one continuous conversation")).toEqual(["Background result."]);
    // The Home composer has to see the new target before the first keystroke.
    expect(runtime.canConverse()).toBe(true);
    expect(runtime.getState()).not.toBe(before);
    expect(changed).toHaveBeenCalledTimes(1);
    hooks.useModel();
    expect(runtime.canConverse()).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
  } finally {
    off();
    if (old) Object.defineProperty(globalThis, "__basedTasks", old);
    else Reflect.deleteProperty(globalThis, "__basedTasks");
  }
});
