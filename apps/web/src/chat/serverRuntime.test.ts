// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it, vi } from "vitest";
import { ServerRuntime, runsOnServer } from "./serverRuntime.js";

const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("Eine KI-Laufzeit (Etappe 2b)", () => {
  it("Läufe gehören dem Server, wenn er ausführt und dort ein Anbieter bereit ist", async () => {
    const server = { url: "https://s/", token: "t" };
    const make = (f: typeof fetch, s: typeof server | undefined = server) => new ServerRuntime({ server: () => s, fetch: f, now: () => 1 });
    const on = make(reply({ executes: true, providers: [{ ready: false }, { ready: true }] }));
    await on.refresh();
    expect(on.owns()).toBe(true);
    expect(on.getState()).toMatchObject({ reachable: true, checkedAt: 1 });
    // angemeldet, aber der Server führt nicht aus (kein Scheduler mit Engine) → die App
    const idle = make(reply({ executes: false, providers: [{ ready: true }] }));
    await idle.refresh();
    expect(idle.owns()).toBe(false);
    // nichts bereit → die App
    const none = make(reply({ executes: true, providers: [{ ready: false }] }));
    await none.refresh();
    expect(none.owns()).toBe(false);
    // alter Server, Netzfehler, kein Server → die App
    const old = make(reply({ error: "not found" }, 404));
    await old.refresh();
    expect(old.getState()).toMatchObject({ reachable: false, executes: false });
    const offline = make((async () => { throw new TypeError("offline"); }) as unknown as typeof fetch);
    await offline.refresh();
    expect(offline.owns()).toBe(false);
    const alone = new ServerRuntime({ server: () => undefined, fetch: reply({}) });
    await alone.refresh();
    expect(alone.getState().reachable).toBe(false);
  });

  it("ignores a local coding server that does not sync this workspace", () => {
    const sidecar = { url: "http://localhost:1234", token: "local" };
    const sync = { url: "https://sync.example.org", token: "remote" };
    const body = { executes: true, providers: [{ ready: true }] };
    for (const target of [undefined, sync]) {
      const runtime = new ServerRuntime({ server: () => target });
      runtime.note(body, sidecar);
      expect(runtime.owns()).toBe(false);
      runtime.note(body, sync);
      expect(runtime.owns()).toBe(!!target);
    }
  });

  it("waits for the sync server before running a queued job locally", async () => {
    let respond!: (reply: Response) => void;
    const delayed = new Promise<Response>((resolve) => { respond = resolve; });
    const runtime = new ServerRuntime({ server: () => ({ url: "https://s", token: "t" }), fetch: () => delayed });
    const probe = runtime.refresh();
    const owner = runtime.ownsAfterCheck();
    respond(new Response(JSON.stringify({ executes: true, providers: [{ ready: true }] })));
    await probe;
    expect(await owner).toBe(true);
  });

  it("falls back locally when a server returns HTML instead of provider status", async () => {
    const rt = new ServerRuntime({ server: () => ({ url: "https://s", token: "t" }), fetch: async () => new Response("<html>") });
    await rt.refresh();
    expect(await rt.ownsAfterCheck()).toBe(false);
    expect(rt.getState().reachable).toBe(false);
  });

  it("meldet nur echte Wechsel", async () => {
    let body: unknown = { executes: true, providers: [{ ready: true }] };
    const rt = new ServerRuntime({ server: () => ({ url: "https://s", token: "t" }), fetch: (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch });
    let changes = 0;
    rt.subscribe(() => { changes++; });
    await rt.refresh();
    await rt.refresh();
    expect(changes).toBe(1);
    body = { executes: true, providers: [] };
    await rt.refresh();
    expect(changes).toBe(2);
    expect(runsOnServer(rt.getState())).toBe(false);
  });
});

describe("Server startet neu", () => {
  it("fragt bald wieder nach statt erst nach fünf Minuten", async () => {
    vi.useFakeTimers();
    try {
      let up = false, calls = 0;
      const runtime = new ServerRuntime({ server: () => ({ url: "https://s", token: "t" }), fetch: (async () => {
        calls += 1;
        if (!up) throw new TypeError("offline");
        return new Response(JSON.stringify({ executes: true, providers: [{ ready: true }] }));
      }) as unknown as typeof fetch });
      runtime.start();
      await vi.advanceTimersByTimeAsync(1);
      expect(runtime.getState().reachable).toBe(false);
      up = true;
      await vi.advanceTimersByTimeAsync(2600);
      expect(runtime.getState().reachable).toBe(true);
      const settled = calls;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(calls).toBe(settled);
    } finally { vi.useRealTimers(); }
  });
});

it("leaves queued work with the device when an older server answers without saying that it runs jobs", async () => {
  const rt = new ServerRuntime({ server: () => ({ url: "https://s", token: "t" }), fetch: reply({ providers: [{ ready: true }] }) });
  expect(rt.reservesQueue()).toBe(true);
  await rt.refresh();
  expect(rt.getState()).toMatchObject({ reachable: true, executes: false });
  expect(rt.reservesQueue()).toBe(false);
});

it("does not apply readiness from another login while the current server is being checked", async () => {
  let server = { url: "https://s", token: "first" };
  const runtime = new ServerRuntime({ server: () => server, fetch: reply({ executes: true, providers: [{ ready: true }] }) });
  await runtime.refresh();
  expect(runtime.owns()).toBe(true);
  server = { ...server, token: "second" };
  expect(runtime.serverModel()).toEqual({ checking: true });
  expect(runtime.owns()).toBe(false);
  expect(runtime.reservesQueue()).toBe(true);
  await runtime.refresh();
  expect(runtime.owns()).toBe(true);
});

it.each([
  { body: null },
  { body: { error: "restarting" } },
  { body: { executes: "yes", providers: [{ ready: true }] } },
])("keeps the queue reserved and retries promptly after invalid provider status %#", async ({ body }) => {
  vi.useFakeTimers();
  try {
    let calls = 0;
    const runtime = new ServerRuntime({
      server: () => ({ url: "https://s", token: "t" }),
      fetch: async () => Response.json(++calls === 1 ? body : { executes: true, providers: [{ ready: true }] }),
    });
    runtime.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(runtime.getState().reachable).toBe(false);
    expect(runtime.reservesQueue()).toBe(true);
    expect(runtime.owns()).toBe(false);
    await vi.advanceTimersByTimeAsync(2600);
    expect(calls).toBe(2);
    expect(runtime.owns()).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(2);
  } finally { vi.useRealTimers(); }
});
