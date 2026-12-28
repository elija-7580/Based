// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import type { HostAgent, HostView } from "@based/brain";
import { expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { hostAddress, hostOfAddress, HostsModel, startInHost } from "./hosts.js";

/** Ein Server mit einem Herdr: `set` ändert den Stand und weckt, wer wartet. */
function server() {
  let version = 1, wake: (() => void)[] = [];
  const host: HostView = { id: "herdr", enabled: true, programs: [{ id: "claude", name: "Claude Code" }], agents: [] };
  const posts: Record<string, unknown>[] = [];
  let gets = 0;
  const set = (change: Partial<HostView>) => { Object.assign(host, change); version++; const w = wake; wake = []; w.forEach((f) => f()); };
  const run = (async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push(body);
      if (body.action === "enable") set({ enabled: body.value as boolean });
      if (body.action === "start") set({ agents: [agent({ work: { ...(body.work as object), tracked: false } as HostAgent["work"] })] });
      return Response.json(body.action === "start" ? { id: "t1", folder: "/code", place: "here" } : { ok: true });
    }
    gets++;
    const q = new URL(url).searchParams;
    if (Number(q.get("wait")) && Number(q.get("since")) === version) await new Promise<void>((resolve, reject) => { wake.push(resolve); init.signal?.addEventListener("abort", () => reject(new Error("aborted"))); });
    return Response.json({ version, place: "here", hosts: structuredClone([host, { id: "later", enabled: true, programs: [], agents: [] }]) });
  }) as typeof fetch;
  return { host, posts, set, gets: () => gets, model: new HostsModel({ url: "http://s", token: "t", fetch: run }, 5) };
}
const agent = (o: Partial<HostAgent> = {}): HostAgent => ({ id: "t1", name: "Claude Code", state: "working", folder: "/code", ...o });

it("Adresse: das Programm steht vor der Kennung, alles andere ist eine Sitzung in Based", () => {
  expect(hostOfAddress(hostAddress("herdr", "a:b"))).toEqual({ host: "herdr", agent: "a:b" });
  for (const x of [undefined, "s1", "other:1", ":1"]) expect(hostOfAddress(x)).toBeUndefined();
});

it("hält die Liste frisch, solange jemand hinsieht, und fragt nicht weiter, wenn nichts eingeschaltet ist", async () => {
  const s = server(), stop = s.model.watch();
  await vi.waitFor(() => expect(s.model.getState().loaded).toBe(true));
  // Programme, die diese App noch nicht kennt, zeigt sie nicht.
  expect(s.model.getState().hosts.map((h) => h.id)).toEqual(["herdr"]);
  s.set({ agents: [agent()] });
  await vi.waitFor(() => expect(s.model.getState().hosts[0]!.agents).toHaveLength(1));
  await s.model.enable("herdr", false);
  await new Promise((r) => setTimeout(r, 30));
  const n = s.gets();
  await new Promise((r) => setTimeout(r, 30));
  expect(s.gets()).toBe(n);
  await s.model.enable("herdr", true);
  s.set({ agents: [] });
  await vi.waitFor(() => expect(s.model.getState().hosts[0]!.agents).toHaveLength(0));
  stop();
});

it("Aufgabe in Herdr: der Agent bekommt den Text samt Laufkennung, die App führt den Lauf nach, bis der Agent weg ist", async () => {
  const s = server(), did: Record<string, unknown>[] = [], runs: { id: string; data: Record<string, unknown> }[] = [], listeners = new Set<() => void>();
  const changed = () => listeners.forEach((f) => f());
  const client = {
    getState: () => ({ agents: { runs }, status: { state: "ready" } }), subscribe: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
    agents: async (a: Record<string, unknown>) => {
      did.push(a);
      if (a.op === "codingBrief") return "The task as run " + String(a.runID);
      if (a.op === "startCodingRun") { runs.push({ id: a.runID as string, data: { status: "running", coding: a.coding } }); changed(); }
      return undefined;
    },
  } as unknown as StoreClient;
  const address = await startInHost(s.model, "herdr", { program: "claude", folder: "/code", worktree: false }, "Keep it small", { client, rowID: "row", title: "Fix it" });
  expect(address).toBe("herdr:t1");
  const runID = runs[0]!.id;
  expect(s.posts[0]).toMatchObject({ action: "start", program: "claude", title: "Fix it", text: "The task as run " + runID, work: { rowID: "row", runID } });
  expect(runs[0]!.data.coding).toEqual({ session: "t1", folder: "/code", host: "herdr", place: "here" });
  const follows = () => did.filter((a) => a.op === "followCodingRun");
  s.set({ agents: [agent({ state: "needs", work: { rowID: "row", runID, tracked: false } })] });
  await vi.waitFor(() => expect(follows().at(-1)).toMatchObject({ runID, session: { asking: true } }));
  // Eine Pause der Verbindung beendet nichts.
  const n = follows().length;
  s.set({ agents: [], problem: "Herdr is not running on this computer. Start it there." });
  await new Promise((r) => setTimeout(r, 30));
  expect(follows()).toHaveLength(n);
  delete s.host.problem;
  s.set({ agents: [agent({ work: { rowID: "row", runID, tracked: false } })] });
  await vi.waitFor(() => expect(follows().at(-1)).toMatchObject({ session: { asking: false, state: "running" } }));
  s.set({ agents: [] });
  await vi.waitFor(() => { expect(follows().at(-1)).toMatchObject({ runID }); expect(follows().at(-1)).not.toHaveProperty("session"); });
  // Fertig: niemand sieht mehr hin, das Nachfragen hört auf.
  runs[0]!.data.status = "cancelled";
  changed();
  await new Promise((r) => setTimeout(r, 20));
  const g = s.gets();
  await new Promise((r) => setTimeout(r, 30));
  expect(s.gets()).toBe(g);
});
