// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Astras Durchsicht des Coding-Modells (E2): Antworten kommen in jeder Reihenfolge, angezeigt wird der neueste Stand.
import { afterEach, expect, it, vi } from "vitest";
import { CodingModel } from "./model.js";

type Reply = { status?: number; json: unknown };
const s = (id: string, more = {}) => ({ id, agentId: "fake", agentName: "Fake", cwd: "/w", state: "idle", mode: "askEdits", modes: [], createdAt: 0, eventCount: 0, ...more });
const later = <T,>() => { let done!: (v: T) => void; const p = new Promise<T>((r) => { done = r; }); return { p, done }; };
let model: CodingModel | undefined;
afterEach(() => model?.stop());
function open(routes: Record<string, (body: unknown) => Reply | Promise<Reply>>, retryMs = 10) {
  const calls: string[] = [];
  const all: typeof routes = {
    "GET /coding/agents": () => ({ json: { agents: [{ id: "fake", name: "Fake" }] } }),
    "GET /coding/sessions": () => ({ json: { sessions: [s("a"), s("b")] } }),
    "GET /coding/inbox": () => new Promise<Reply>(() => undefined),
    "GET /coding/sessions/a/events": () => new Promise<Reply>(() => undefined),
    "GET /coding/sessions/b/events": () => new Promise<Reply>(() => undefined),
    "GET /coding/sessions/new/events": () => new Promise<Reply>(() => undefined),
    ...routes,
  };
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${new URL(String(url)).pathname}`;
    calls.push(key);
    const r = all[key] ? await all[key](init?.body ? JSON.parse(String(init.body)) : undefined) : { status: 404, json: { error: "not found" } };
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  };
  model = new CodingModel({ url: "http://s", token: "t", fetch: fetch as typeof globalThis.fetch }, retryMs, 1e6);
  return { m: model, routes: all, count: (key: string) => calls.filter((c) => c === key).length };
}
const at = (m: CodingModel, id: string) => m.getState().sessions.find((x) => x.id === id);

it("E2-008: eine vor der Bestätigung angefragte Liste nimmt die neuen Rechte nicht zurück", async () => {
  const list = later<Reply>();
  const { m, routes } = open({ "POST /coding/sessions/a/mode": () => ({ json: s("a", { mode: "plan" }) }) });
  await m.start();
  m.select("a");
  const change = m.setMode("plan");
  routes["GET /coding/sessions"] = () => list.p;
  const refresh = m.refreshSessions();
  await change;
  expect(at(m, "a")?.mode).toBe("plan");
  list.done({ json: { sessions: [s("a"), s("b")] } });
  await refresh;
  expect(at(m, "a")?.mode).toBe("plan");
});

it("E2-011, E2-016: gesperrt, bis die neue Sitzung in der Liste steht; wer inzwischen B wählt, bleibt dort", async () => {
  const list = later<Reply>();
  const { m, routes, count } = open({ "POST /coding/sessions": () => ({ json: s("new") }) });
  await m.start();
  routes["GET /coding/sessions"] = () => list.p;
  const made = m.create({ agent: "fake", cwd: "/w" });
  await vi.waitFor(() => expect(count("GET /coding/sessions")).toBe(2));
  expect(m.getState().creating).toBe(true);
  expect(await m.create({ agent: "fake", cwd: "/w" })).toBeUndefined();
  m.select("b");
  list.done({ json: { sessions: [s("a"), s("b"), s("new")] } });
  await made;
  expect(m.getState()).toMatchObject({ creating: false, selected: "b" });
  expect(at(m, "new")).toBeTruthy();
  expect(count("POST /coding/sessions")).toBe(1);
});

it("E2-012: je Sitzung nur ein Auftrag zur Zeit", async () => {
  const sent = later<Reply>();
  const { m, count } = open({ "POST /coding/sessions/a/prompt": () => sent.p });
  await m.start();
  m.select("a");
  const first = m.send("one");
  expect(await m.send("one")).toBe(false);
  sent.done({ status: 202, json: { ok: true } });
  expect(await first).toBe(true);
  expect(count("POST /coding/sessions/a/prompt")).toBe(1);
});

it("E2-013: scheitert die Fortsetzung, bietet die neue Sitzung sie wieder an", async () => {
  let ok = false;
  const { m } = open({ "POST /coding/sessions/a/prompt": () => ok ? { status: 202, json: { ok } } : { status: 500, json: { error: "busy" } } });
  await m.start();
  await m.resumeWith("a", "Go on");
  expect(m.getState()).toMatchObject({ unsent: { id: "a", text: "Go on" }, error: "busy" });
  ok = true;
  await m.resumeWith("a", "Go on");
  expect(m.getState().unsent).toBeUndefined();
});

it("E2-017: eine leere Antwort von vor dem Auftrag nimmt „Stop“ nicht weg", async () => {
  const poll = later<Reply>();
  let first = true;
  const { m } = open({
    "POST /coding/sessions/a/prompt": () => ({ status: 202, json: { ok: true } }),
    "GET /coding/sessions/a/events": () => { if (!first) return new Promise<Reply>(() => undefined); first = false; return poll.p; },
  }, 1);
  await m.start();
  m.select("a");
  expect(await m.send("go")).toBe(true);
  poll.done({ json: { events: [], next: 0, state: "idle" } });
  await new Promise((r) => setTimeout(r, 30));
  expect(at(m, "a")?.state).toBe("running");
});

it("E2-018: scheitert „End session“, bleibt der Grund stehen", async () => {
  const { m } = open({ "DELETE /coding/sessions/a": () => ({ status: 500, json: { error: "still busy" } }), "POST /coding/sessions/a/close": () => ({ status: 500, json: { error: "still busy" } }) });
  await m.start();
  await m.close("a");
  expect(m.getState().error).toBeTruthy();
});

it("E2-027: wer während des ersten Ladens dazukommt, wartet auf die Agenten; ein Fehler wird gemeldet", async () => {
  const agents = later<Reply>();
  const { m, routes, count } = open({ "GET /coding/agents": () => agents.p });
  const one = m.start(), two = m.start();
  agents.done({ status: 503, json: { error: "restarting" } });
  expect(await Promise.all([one, two])).toEqual([false, false]);
  expect(count("GET /coding/agents")).toBe(1);
  routes["GET /coding/agents"] = () => ({ json: { agents: [{ id: "fake", name: "Fake" }] } });
  expect(await m.start()).toBe(true);
  expect(m.getState().agents).toHaveLength(1);
});
