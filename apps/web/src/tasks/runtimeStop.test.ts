// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// AI aus heißt aus: was beim Ausschalten noch wartet, startet danach nichts mehr (Astra, E2-009, E2-010, E2-026).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AiConfig } from "../chat/aiConfig.js";
import type { ServerRuntime } from "../chat/serverRuntime.js";
import type { StoreClient } from "../worker/client.js";
import { TasksRuntime } from "./runtime.js";

const later = <T,>() => { let done!: (v: T) => void; const p = new Promise<T>((r) => { done = r; }); return { p, done }; };
const cal = vi.hoisted(() => ({ refresh: undefined as Promise<unknown> | undefined }));
vi.mock("../calendar/store.js", () => ({ calendarStore: () => ({ refresh: () => cal.refresh, getState: () => ({ events: [{ calendarID: "x" }] }) }) }));
vi.mock("@based/brain", async (original) => ({ ...await original<object>(), calendarFires: (s: { id: string }[]) => s.map((x) => ({ routineID: x.id, cause: {} })) }));
const client = (ops: string[], schedules: unknown[] = []) => ({
  agents: async (q: { op: string }) => { ops.push(q.op); return []; }, agentSnapshot: async () => undefined, subscribe: () => () => undefined,
  getState: () => ({ agents: { runs: [], schedules, main: {} } }), chatPagePaths: async () => [],
}) as unknown as StoreClient;
beforeEach(() => { sessionStorage.clear(); vi.stubGlobal("navigator", { onLine: true }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("E2-009: aus und wieder an, bevor die Kennung da ist: ein Takt, und er endet mit dem nächsten „aus“", async () => {
  vi.useFakeTimers();
  const free = later<void>();
  vi.stubGlobal("navigator", { onLine: true, locks: { request: async (_: string, __: unknown, run: () => unknown) => { await free.p; return run(); } } });
  const ops: string[] = [];
  const rt = new TasksRuntime(client(ops), new AiConfig(), () => undefined);
  const resume = vi.spyOn(rt.runner, "resume").mockResolvedValue();
  rt.start(); rt.stop(); rt.start();
  free.done();
  await vi.advanceTimersByTimeAsync(10);
  expect(resume).toHaveBeenCalledTimes(1);
  rt.stop();
  resume.mockClear();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(resume).not.toHaveBeenCalled();
});

it("E2-010: ausgeschaltet, während die Zuständigkeit oder der Kalender geprüft wird", async () => {
  const owns = later<void>(), refresh = later<void>(), ops: string[] = [];
  cal.refresh = refresh.p;
  const server = { ownsAfterCheck: () => owns.p, reservesQueue: () => false, start() {}, subscribe: () => () => undefined } as unknown as ServerRuntime;
  const rt = new TasksRuntime(client(ops, [{ id: "s", data: { enabled: true, trigger: { kind: "event", event: "calendar.event" } } }]), new AiConfig(), () => server);
  const tick = vi.spyOn(rt.agents, "tick").mockResolvedValue();
  const waiting = [rt.agentsTick(), rt.routinesTick()];
  rt.stop();
  owns.done(); refresh.done();
  await Promise.all(waiting);
  expect(tick).not.toHaveBeenCalled();
  expect(ops).not.toContain("fireRoutine");
  // Gegenprobe: ohne Stopp läuft beides.
  await Promise.all([rt.agentsTick(), rt.routinesTick()]);
  expect(tick).toHaveBeenCalledOnce();
  expect(ops).toContain("fireRoutine");
});

it("E2-026: ohne Web Locks behält nur ein neu geladener Tab seine Kennung", () => {
  sessionStorage.setItem("based.tasks.owner", "tab-first");
  const type = vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type: "navigate" }] as never);
  const owner = () => { void new TasksRuntime(client([]), new AiConfig(), () => undefined); return sessionStorage.getItem("based.tasks.owner"); };
  const copy = owner();
  expect(copy).not.toBe("tab-first");
  type.mockReturnValue([{ type: "reload" }] as never);
  expect(owner()).toBe(copy);
  type.mockRestore();
});
