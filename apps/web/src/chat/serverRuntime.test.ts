// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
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
    // A login failure must not hand the run to a different account.
    const none = make(reply({ executes: true, providers: [{ ready: false }] }));
    await none.refresh();
    expect(none.owns()).toBe(true);
    // Only an explicit release permits local execution while connected.
    const old = make(reply({ error: "not found" }, 404));
    expect(old.owns()).toBe(true);
    await old.refresh();
    expect(old.owns()).toBe(true);
    expect(old.getState()).toMatchObject({ reachable: false, executes: false });
    const offline = make((async () => { throw new TypeError("offline"); }) as unknown as typeof fetch);
    await offline.refresh();
    expect(offline.owns()).toBe(true);
    idle.note(undefined);
    expect(idle.owns()).toBe(true);
    const alone = new ServerRuntime({ server: () => undefined, fetch: reply({}) });
    await alone.refresh();
    expect(alone.owns()).toBe(false);
    expect(alone.getState().reachable).toBe(false);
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
