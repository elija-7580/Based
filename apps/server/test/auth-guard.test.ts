// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { AuthGuard, clientAddress, FAILURE_LIMIT, FAILURE_WINDOW_MS, LOCK_MS } from "../src/auth-guard.js";
import { proxyPeers } from "../src/proxy-peers.js";
import { carddavPassword } from "../src/carddav.js";
import { createLogger, silentLogger } from "../src/log.js";
import { get, post, startApp, TOKEN } from "./helpers.js";

// Der Server kann öffentlich erreichbar sein: Raten wird gebremst, Zugriffe stehen im Log, Tokens nie.
let apps: { close: () => Promise<void> }[] = [];
afterEach(async () => { for (const a of apps) await a.close(); apps = []; });

const bearer = (token: string, from?: string) => ({ Authorization: `Bearer ${token}`, ...(from ? { "X-Forwarded-For": from } : {}) });
const request = (remoteAddress: string, forwarded?: string) => ({ socket: { remoteAddress }, headers: forwarded ? { "x-forwarded-for": forwarded } : {} }) as unknown as Parameters<typeof clientAddress>[0];

describe("clientAddress", () => {
  it("trusts only the entry its own proxy appended", () => {
    const via = request("172.18.0.2", "1.1.1.1, 203.0.113.7");
    const configured = proxyPeers("172.18.0.2, ::1");
    expect(clientAddress(via, (peer) => configured.has(peer))).toBe("203.0.113.7");
    expect(clientAddress(via, (peer) => proxyPeers().has(peer))).toBe("172.18.0.2");
    expect(proxyPeers("").size).toBe(0);
    expect(() => proxyPeers("not-an-address")).toThrow("BASED_TRUSTED_PROXIES");
    expect(clientAddress(request("::ffff:127.0.0.1", "203.0.113.7"))).toBe("203.0.113.7");
    expect(clientAddress(request("198.51.100.4", "203.0.113.7"))).toBe("198.51.100.4");
    expect(clientAddress(request("127.0.0.1", "nonsense\"}"))).toBe("127.0.0.1");
  });
  it("counts an IPv6 connection as one client", () => {
    expect(clientAddress(request("2001:db8:1:2::1"))).toBe(clientAddress(request("2001:db8:1:2:ffff::9")));
    expect(clientAddress(request("2001:db8:1:2::1"))).not.toBe(clientAddress(request("2001:db8:1:3::1")));
  });
});

describe("AuthGuard", () => {
  const setup = () => {
    const clock = { now: 1_000_000 };
    const guard = new AuthGuard(silentLogger, () => clock.now);
    const attempt = (token: string, client = "a") => guard.check(client, token, "/x", () => (token.startsWith("good") ? token : undefined), () => ({ kind: "owner" }));
    return { clock, attempt };
  };
  it("locks after ten different wrong tokens, without revealing a hit, and opens again", () => {
    const { clock, attempt } = setup();
    for (let i = 0; i < FAILURE_LIMIT; i++) expect(attempt(`bad${i}`)).toEqual({ ok: false });
    expect(attempt("good")).toEqual({ ok: false, retryAfter: LOCK_MS / 1000 });
    expect(attempt("good", "b")).toMatchObject({ ok: true });
    clock.now += LOCK_MS;
    expect(attempt("bad-again")).toEqual({ ok: false });
    expect(attempt("good2")).toMatchObject({ ok: true });
  });
  it("does not lock out a device that repeats an old token, nor one that was already accepted", () => {
    const { attempt } = setup();
    for (let i = 0; i < 100; i++) expect(attempt("old")).toEqual({ ok: false });
    expect(attempt("good")).toMatchObject({ ok: true });
    for (let i = 0; i < FAILURE_LIMIT; i++) attempt(`bad${i}`);
    expect(attempt("good")).toMatchObject({ ok: true });
    expect(attempt("good-new")).toMatchObject({ ok: false, retryAfter: expect.any(Number) });
  });
  it("trusts an address after a valid sign-in, but never one that may stand for a proxy", () => {
    const clock = { now: 1_000_000 };
    const guard = new AuthGuard(silentLogger, () => clock.now);
    const signIn = (client: string, kind = "owner") => guard.check(client, "good", "/x", () => true, () => ({ kind }));
    for (const client of ["203.0.113.7", "100.101.102.103", "172.18.0.1", "127.0.0.1"]) signIn(client);
    signIn("198.51.100.1", "guest");
    expect(["203.0.113.7", "100.101.102.103", "172.18.0.1", "127.0.0.1", "198.51.100.1"].map((c) => guard.trusts(c))).toEqual([true, true, false, false, false]);
    clock.now += 31 * 24 * 60 * 60_000;
    expect(guard.trusts("203.0.113.7")).toBe(false);
  });
  it("keeps checking issued device tokens while an address is locked, nothing else, and does not prolong the lock", () => {
    const clock = { now: 1_000_000 };
    const guard = new AuthGuard(silentLogger, () => clock.now);
    const issued = (prefix: string, c: string) => prefix + c.repeat(43);
    const valid = new Set([issued("bdo_", "a"), issued("bdu_", "b"), issued("bdu_", "c"), "main-token", "bdo_short"]);
    const attempt = (token: string, typed = false) => guard.check("a", token, "/x", () => (valid.has(token) ? token : undefined), () => ({ kind: "owner" }), typed);
    for (let i = 0; i < FAILURE_LIMIT; i++) expect(attempt(issued("bdo_", String(i)))).toEqual({ ok: false });
    expect(attempt(issued("bdo_", "a"))).toMatchObject({ ok: true });
    expect(attempt(issued("bdu_", "b"))).toMatchObject({ ok: true });
    for (const other of ["main-token", "bdo_short"]) expect(attempt(other)).toMatchObject({ ok: false, retryAfter: LOCK_MS / 1000 });
    expect(attempt(issued("bdu_", "c"), true)).toMatchObject({ ok: false, retryAfter: LOCK_MS / 1000 });
    clock.now += LOCK_MS / 2;
    expect(attempt(issued("bdo_", "z"))).toEqual({ ok: false });
    expect(attempt("main-token")).toMatchObject({ retryAfter: LOCK_MS / 2000 });
  });
  it("forgets slow failures", () => {
    const { clock, attempt } = setup();
    for (let i = 0; i < 3 * FAILURE_LIMIT; i++) { attempt(`bad${i}`); clock.now += FAILURE_WINDOW_MS / 5; }
    expect(attempt("good")).toMatchObject({ ok: true });
  });
});

describe("server", () => {
  it("answers 429 per client and logs access without any token", async () => {
    const lines: string[] = [];
    const app = await startApp({ log: createLogger({ write: (l) => lines.push(l) }) });
    apps.push(app);
    await get(`${app.url}/devices`, bearer(TOKEN, "192.0.2.1"));
    await get(`${app.url}/devices`, bearer(TOKEN, "192.0.2.1"));
    await get(`${app.url}/devices`, { "X-Forwarded-For": "192.0.2.9" });
    for (let i = 0; i < FAILURE_LIMIT; i++) expect((await get(`${app.url}/devices`, bearer(`guess-${i}`, "203.0.113.7"))).status).toBe(401);
    const locked = await get(`${app.url}/mcp`, bearer(TOKEN + "x", "203.0.113.7"));
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    // andere Adresse und die eigene, schon bekannte App gehen weiter
    expect((await get(`${app.url}/devices`, bearer(TOKEN, "192.0.2.1"))).status).toBe(200);
    expect((await get(`${app.url}/devices`, bearer(TOKEN, "203.0.113.7"))).status).toBe(200);

    const entries = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(entries.filter((e) => e.message === "access" && e.client === "192.0.2.1")).toHaveLength(1);
    expect(entries.find((e) => e.message === "access")).toMatchObject({ kind: "owner", path: "/devices" });
    expect(entries.find((e) => e.message === "access without token")).toMatchObject({ client: "192.0.2.9" });
    expect(entries.filter((e) => e.message === "access denied")).toHaveLength(FAILURE_LIMIT);
    expect(entries.find((e) => e.message === "client locked")).toMatchObject({ client: "203.0.113.7", level: "warning" });
    expect(lines.join("\n")).not.toMatch(/guess-|test-token/);
  });

  it("lets connected devices in after a restart, although old devices asked first from the same address", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-lock-")), db = join(dir, "w.sqlite");
    const first = await startApp({ db });
    const token = (await post(`${first.url}/devices`, { name: "Phone" }, bearer(TOKEN))).body!.token as string;
    await first.close();
    const app = await startApp({ db });
    apps.push(app, { close: async () => rmSync(dir, { recursive: true, force: true }) });
    const from = "203.0.113.7";
    for (let i = 0; i < FAILURE_LIMIT; i++) expect((await get(`${app.url}/devices`, bearer("bdo_" + String(i).repeat(43), from))).status).toBe(401);
    expect((await get(`${app.url}/sync/v2/info`, bearer(token, from))).status).toBe(200);
    expect((await get(`${app.url}/sync/v2/info`, bearer(TOKEN, from))).status).toBe(429);
  });

  it("covers public routes, the share gate, contacts and pairing with the same limit", async () => {
    const app = await startApp();
    apps.push(app);
    const gate = await app.listenPublic(0);
    const hit = async (i: number, from: string, kind: number) => {
      const xff = { "X-Forwarded-For": from };
      if (kind === 0) return (await get(`http://127.0.0.1:${gate.port}/health`, bearer(`g${i}`, from))).status;
      if (kind === 1) return (await fetch(`${app.url}/carddav/`, { method: "PROPFIND", headers: { ...xff, Authorization: "Basic " + Buffer.from(`based:g${i}`).toString("base64") } })).status;
      if (kind === 2) return (await post(`${app.url}/pairing/claim`, { ticket: `g${i}` }, xff)).status;
      return (await get(`${app.url}/contacts/v1/profile/g${i}.mobileconfig`, xff)).status;
    };
    for (const [kind, before] of [[0, 200], [1, 401], [2, 410], [3, 404]] as const) {
      const from = `203.0.113.${kind + 1}`;
      for (let i = 0; i < FAILURE_LIMIT; i++) expect(await hit(i, from, kind)).toBe(before);
      expect(await hit(99, from, kind)).toBe(429);
    }
    // gesperrt heißt: auch das richtige Passwort wird dort nicht mehr geprüft
    const right = "Basic " + Buffer.from(`based:${carddavPassword(TOKEN)}`).toString("base64");
    expect((await fetch(`${app.url}/carddav/`, { method: "PROPFIND", headers: { Authorization: right, "X-Forwarded-For": "203.0.113.1" } })).status).toBe(429);
  });

  it("does not let a client choose its own address on the collab socket", async () => {
    const lines: string[] = [];
    const app = await startApp({ log: createLogger({ write: (l) => lines.push(l) }) });
    apps.push(app);
    const { HocuspocusProvider, HocuspocusProviderWebsocket } = await import("@hocuspocus/provider");
    class Socket extends WebSocket { constructor(url: string) { super(url, { headers: { "x-based-client": "9.9.9.9", "X-Forwarded-For": "203.0.113.5" } }); } }
    const websocketProvider = new HocuspocusProviderWebsocket({ url: `${app.url.replace("http", "ws")}/collab`, WebSocketPolyfill: Socket });
    const p = new HocuspocusProvider({ websocketProvider, name: "text:none", token: "wrong" });
    p.attach();
    await expect.poll(() => lines.some((l) => l.includes("access denied"))).toBe(true);
    p.destroy();
    websocketProvider.destroy();
    expect(JSON.parse(lines.find((l) => l.includes("access denied"))!)).toMatchObject({ client: "203.0.113.5", path: "/collab" });
  });
});
