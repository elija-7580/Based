// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { OwnerAccount, isLoopbackRequest, normalizeLogin, passwordProblem } from "../src/account.js";
import { OwnerDevices } from "../src/devices.js";
import { silentLogger } from "../src/log.js";
import { openNodeDatabase } from "@based/sync/node";
import { TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const LOGIN = "owner@example.org";
const PASSWORD = "correct horse battery";

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

function server(nowMillis?: () => number) {
  const app = createApp({ ...(nowMillis ? { nowMillis } : {}), token: TOKEN, log: silentLogger, compactEvery: false, db: ":memory:", scheduleEvery: false });
  closers.push(() => app.close());
  /** `from`: Adresse der Gegenstelle; `forwarded`: Anfrage kam über einen Proxy. */
  const call = async (method: string, url: string, token: string, data?: unknown, from = "203.0.113.7", forwarded = false) => {
    const req = Object.assign(Readable.from(data === undefined ? [] : [Buffer.from(JSON.stringify(data))]), {
      method, url, socket: { remoteAddress: from },
      headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(forwarded ? { "x-forwarded-for": "198.51.100.9" } : {}) },
    });
    let status = 0, body = "";
    const res = Object.assign(new EventEmitter(), {
      setHeader() {}, hasHeader: () => false, getHeader: () => undefined,
      writeHead(code: number) { status = code; },
      end(value?: Buffer) { body = value?.toString() ?? ""; },
    });
    await app.router.handle(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    return { status, json: body ? JSON.parse(body) : undefined };
  };
  return { app, call };
}

it("checks email addresses and passwords", () => {
  expect(normalizeLogin("  Owner@Example.org ")).toBe(LOGIN);
  expect(normalizeLogin("owner")).toBeUndefined();
  expect(normalizeLogin(7)).toBeUndefined();
  expect(passwordProblem("short")).toMatch(/12/);
  expect(passwordProblem("aaaaaaaaaaaaaaaa")).toBeDefined();
  // Nur Unsichtbares: Tabs, geschütztes und breites Leerzeichen, Nullbreite
  for (const blank of [" \t".repeat(8), "\u00a0 \u3000\t".repeat(4), "\u200b\u200d\ufeff \u2060".repeat(4), "\u3164 ".repeat(8)]) expect(passwordProblem(blank)).toMatch(/spaces/);
  expect(passwordProblem("  \t  .  \t  \t  ")).toBeUndefined();
  expect(passwordProblem("пароль и ещё слово")).toBeUndefined();
  expect(passwordProblem(LOGIN + "", LOGIN)).toBeDefined();
  expect(passwordProblem(PASSWORD, LOGIN)).toBeUndefined();
});

it("sets up an account, signs in and keeps paired devices out of administration", async () => {
  const { call } = server();
  expect((await call("GET", "/account/v1/status", "")).json).toEqual({ configured: false });
  expect((await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD })).status).toBe(401);
  expect((await call("POST", "/account/v1/setup", "", { login: LOGIN, password: PASSWORD })).status).toBe(401);
  expect((await call("POST", "/account/v1/setup", TOKEN, { login: "nope", password: PASSWORD })).status).toBe(400);
  expect((await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: "short" })).status).toBe(400);

  const paired = (await call("POST", "/devices", TOKEN, { name: "Phone" })).json.token as string;
  expect((await call("POST", "/account/v1/setup", paired, { login: LOGIN, password: PASSWORD })).status).toBe(403);

  const setup = await call("POST", "/account/v1/setup", TOKEN, { login: " Owner@Example.org", password: PASSWORD });
  expect(setup.status).toBe(201);
  expect(setup.json.login).toBe(LOGIN);
  expect(setup.json.recoveryCodes).toHaveLength(8);
  expect((await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD })).status).toBe(409);
  expect((await call("GET", "/account/v1/status", "")).json).toEqual({ configured: true });
  expect((await call("GET", "/account/v1", "")).status).toBe(401);

  expect((await call("POST", "/account/v1/login", "", { login: LOGIN, password: "wrong password!" })).status).toBe(401);
  expect((await call("POST", "/account/v1/login", "", { login: "other@example.org", password: PASSWORD })).status).toBe(401);
  const signedIn = await call("POST", "/account/v1/login", "", { login: "OWNER@example.org", password: PASSWORD, name: "Browser" });
  expect(signedIn.status).toBe(201);
  const session = signedIn.json.token as string;
  expect(session).toMatch(/^bdo_/);
  expect(signedIn.json.device.name).toBe("Browser");

  // Angemeldet: Daten und Verwaltung. Nur gekoppelt: Daten, keine Verwaltung.
  expect((await call("GET", "/sync/v2/info", session)).status).toBe(200);
  expect((await call("GET", "/account/v1", session)).json).toMatchObject({ configured: true, login: LOGIN, session: true, manage: true, tokenRemote: true, recoveryCodes: 8 });
  expect((await call("GET", "/account/v1", paired)).json).toMatchObject({ session: false, manage: false });
  expect((await call("POST", "/pairing/start", session, { name: "Tablet" })).status).toBe(201);
  expect((await call("POST", "/pairing/start", paired, { name: "Tablet" })).status).toBe(403);
  expect((await call("POST", "/devices", paired, { name: "x" })).status).toBe(403);
  const list = (await call("GET", "/devices", session)).json;
  expect(list.devices.find((d: { id: string }) => d.id === list.current)).toMatchObject({ name: "Browser", signedIn: true });
  expect(list.devices.find((d: { name: string }) => d.name === "Phone").signedIn).toBeUndefined();

  // Abmelden widerruft genau dieses Gerät.
  expect((await call("POST", "/account/v1/logout", TOKEN)).status).toBe(400);
  expect((await call("POST", "/account/v1/logout", session)).status).toBe(200);
  expect((await call("GET", "/sync/v2/info", session)).status).toBe(401);
});

it("changes the password, signs other devices out and recovers with a one-time code", async () => {
  const { call } = server();
  const codes = (await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD })).json.recoveryCodes as string[];
  const login = async (password = PASSWORD) => (await call("POST", "/account/v1/login", "", { login: LOGIN, password })).json?.token as string;
  const a = await login(), b = await login();

  expect((await call("POST", "/account/v1/password", a, { current: "wrong password!", password: "another long password" })).status).toBe(401);
  expect((await call("POST", "/account/v1/password", a, { current: PASSWORD, password: "short" })).status).toBe(400);
  const changed = await call("POST", "/account/v1/password", a, { current: PASSWORD, password: "another long password", signOutOthers: true });
  expect(changed.json).toEqual({ ok: true, signedOut: 1 });
  expect((await call("GET", "/sync/v2/info", a)).status).toBe(200);
  expect((await call("GET", "/sync/v2/info", b)).status).toBe(401);
  expect(await login()).toBeUndefined();
  expect(await login("another long password")).toMatch(/^bdo_/);

  const recover = (code: string, password = "recovered password 1") => call("POST", "/account/v1/recover", "", { login: LOGIN, code, password });
  expect((await recover("aaaa-bbbb-cccc")).status).toBe(401);
  expect((await recover(codes[0]!, "short")).status).toBe(400);
  const back = await recover(codes[0]!.toUpperCase().replace(/-/g, " "));
  expect(back.status).toBe(201);
  expect(back.json.token).toMatch(/^bdo_/);
  expect((await recover(codes[0]!)).status).toBe(401); // gilt einmal
  expect(await login("recovered password 1")).toMatch(/^bdo_/);
  expect((await call("GET", "/account/v1", back.json.token)).json.recoveryCodes).toBe(7);

  const fresh = await call("POST", "/account/v1/recovery-codes", back.json.token, { current: "recovered password 1" });
  expect(fresh.json.recoveryCodes).toHaveLength(8);
  expect((await recover(codes[1]!)).status).toBe(401); // alte Codes verfallen
});

it("turns the main token off for the outside and keeps it on the machine itself", async () => {
  const { call } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD });
  const session = (await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD })).json.token as string;
  const off = (token: string, remote = false) => call("POST", "/account/v1/token-access", token, { remote, current: PASSWORD });

  expect((await off(TOKEN)).status).toBe(409); // mit dem Haupt-Token sperrte man sich selbst aus
  expect((await call("POST", "/account/v1/token-access", session, { remote: false, current: "wrong password!" })).status).toBe(401);
  expect((await off(session)).json).toEqual({ ok: true, tokenRemote: false });

  expect((await call("GET", "/sync/v2/info", TOKEN)).status).toBe(401);
  expect((await call("GET", "/sync/v2/info", TOKEN, undefined, "127.0.0.1", true)).status).toBe(401); // Proxy auf demselben Rechner
  expect((await call("GET", "/sync/v2/info", TOKEN, undefined, "127.0.0.1")).status).toBe(200); // Agenten des Servers
  expect((await call("GET", "/sync/v2/info", session)).status).toBe(200);

  expect((await off(session, true)).json).toEqual({ ok: true, tokenRemote: true });
  expect((await call("GET", "/sync/v2/info", TOKEN)).status).toBe(200);
});

it("locks a client after many wrong passwords", async () => {
  const { call } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD });
  for (let i = 0; i < 10; i++) expect((await call("POST", "/account/v1/login", "", { login: LOGIN, password: `wrong password ${i}` })).status).toBe(401);
  expect((await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD })).status).toBe(429);
  expect((await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD }, "203.0.113.99")).status).toBe(201);
});

it("slows guessing from many addresses down and recovers after the window", async () => {
  let now = 1_000_000;
  const { call } = server(() => now);
  await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD });
  const session = (await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD })).json.token as string;
  for (let i = 0; i < 30; i++) expect((await call("POST", "/account/v1/login", "", { login: LOGIN, password: `wrong password ${i}` }, `198.51.100.${i + 1}`)).status).toBe(401);
  expect((await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD }, "192.0.2.50")).status).toBe(429);
  expect((await call("GET", "/sync/v2/info", session)).status).toBe(200); // angemeldete Geräte merken nichts
  now += 10 * 60_000 + 1;
  expect((await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD }, "192.0.2.50")).status).toBe(201);
}, 30_000); // 33 echte Passwort-Prüfungen, absichtlich langsam

it("keeps the owner able to sign in while others guess", async () => {
  const { call } = server();
  const codes = (await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD }, "192.0.2.1")).json.recoveryCodes as string[];
  const login = (password: string, from: string, email = LOGIN) => call("POST", "/account/v1/login", "", { login: email, password }, from);
  const session = (await login(PASSWORD, "192.0.2.1")).json.token as string;
  // Fremde Namen zählen nicht für das Konto.
  for (let i = 0; i < 31; i++) await login(`wrong password ${i}`, `203.0.113.${i + 1}`, "nobody@example.org");
  expect((await login(PASSWORD, "192.0.2.50")).status).toBe(201);
  for (let i = 0; i < 30; i++) expect((await login(`wrong password ${i}`, `198.51.100.${i + 1}`)).status).toBe(401);
  expect((await login(PASSWORD, "192.0.2.99")).status).toBe(429); // unbekannte Adresse
  expect((await login(PASSWORD, "192.0.2.1")).status).toBe(201); // von hier kam schon eine Anmeldung
  expect((await call("POST", "/account/v1/recovery-codes", session, { current: "wrong password" }, "192.0.2.99")).status).toBe(401);
  expect((await call("POST", "/account/v1/recover", "", { login: LOGIN, code: codes[0], password: "recovered password 1" }, "192.0.2.99")).status).toBe(201);
}, 30_000);

it("limits the password checks of a signed-in device by itself", async () => {
  const { call } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD });
  const login = async () => (await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD })).json.token as string;
  const a = await login(), b = await login();
  const codes = (token: string, current: string, from: string) => call("POST", "/account/v1/recovery-codes", token, { current }, from);
  for (let i = 0; i < 10; i++) expect((await codes(a, `wrong password ${i}`, `198.51.100.${i + 1}`)).status).toBe(401);
  expect((await codes(a, PASSWORD, "192.0.2.1")).status).toBe(429);
  expect((await codes(b, PASSWORD, "192.0.2.1")).status).toBe(201);
}, 30_000);

it("ends every other access of the owner, but not those of an admin", async () => {
  const { call } = server();
  const codes = (await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD })).json.recoveryCodes as string[];
  const invite = (await call("POST", "/members/v1/invites", TOKEN, { login: "admin@example.org", role: "admin" })).json.code as string;
  const admin = (await call("POST", "/members/v1/join", "", { code: invite, password: "the admin password", name: "Admin" })).json.token as string;
  const works = async (token: string) => (await call("GET", "/sync/v2/info", token)).status;
  const others = async () => [
    (await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD })).json.token as string,
    (await call("POST", "/devices", TOKEN, { name: "Phone" })).json.token as string,
  ];
  const me = (await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD })).json.token as string;
  const appEntries = async () => ((await call("GET", "/devices", TOKEN)).json.devices as { scope?: string }[]).filter((d) => d.scope === "mcp").length;

  const first = await others();
  expect((await call("POST", "/devices/mcp", TOKEN, { name: "App" })).status).toBe(201);
  expect((await call("POST", "/account/v1/password", me, { current: PASSWORD, password: PASSWORD, signOutOthers: true })).json).toEqual({ ok: true, signedOut: 3 });
  for (const token of first) expect(await works(token)).toBe(401);
  expect(await appEntries()).toBe(0);
  expect([await works(me), await works(admin), await works(TOKEN)]).toEqual([200, 200, 200]);

  const second = [me, ...(await others())];
  await call("POST", "/devices/mcp", TOKEN, { name: "App" });
  const back = await call("POST", "/account/v1/recover", "", { login: LOGIN, code: codes[0], password: "recovered password 1" });
  for (const token of second) expect(await works(token)).toBe(401);
  expect(await appEntries()).toBe(0);
  expect([await works(back.json.token as string), await works(admin)]).toEqual([200, 200]);
}, 30_000);

it("recognises requests from the machine itself", () => {
  const req = (remoteAddress: string, headers: Record<string, string> = {}) => ({ socket: { remoteAddress }, headers }) as unknown as IncomingMessage;
  expect(isLoopbackRequest(req("127.0.0.1"))).toBe(true);
  expect(isLoopbackRequest(req("::ffff:127.0.0.1"))).toBe(true);
  expect(isLoopbackRequest(req("::1"))).toBe(true);
  expect(isLoopbackRequest(req("127.0.0.1", { "x-forwarded-for": "203.0.113.7" }))).toBe(false);
  expect(isLoopbackRequest(req("172.18.0.1"))).toBe(false);
  expect(isLoopbackRequest(req("203.0.113.7"))).toBe(false);
}, 30_000); // rechnet dutzende echte Passwort-Prüfungen: allein 2,5 s, auf einem vollen CI-Rechner über 5 s

it("removes the account from the console and keeps paired devices", () => {
  const db = openNodeDatabase(":memory:");
  const devices = new OwnerDevices(db);
  const account = new OwnerAccount(db);
  const paired = devices.add("Phone");
  account.create(LOGIN, PASSWORD);
  const session = devices.add("Browser");
  account.markSession(session.device.id);
  account.setTokenRemote(false);
  expect(account.reset(devices)).toBe(true);
  expect(account.state()).toEqual({ configured: false, tokenRemote: true, recoveryCodes: 0 });
  expect(devices.check(session.token)).toBeUndefined();
  expect(devices.check(paired.token)?.name).toBe("Phone");
  expect(account.reset(devices)).toBe(false);
});

it("deletes the owner account with the password and keeps the workspace, members and paired devices", async () => {
  const { call } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD });
  const mine = (await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD })).json.token as string;
  const paired = (await call("POST", "/devices", TOKEN, { name: "Phone" })).json.token as string;
  const invite = (await call("POST", "/members/v1/invites", TOKEN, { login: "lena@example.org", role: "member" })).json.code as string;
  const lena = (await call("POST", "/members/v1/join", "", { code: invite, password: "another long passphrase" })).json.token as string;
  expect((await call("POST", "/account/v1/token-access", mine, { current: PASSWORD, remote: false })).status).toBe(200);

  expect((await call("POST", "/account/v1/delete", "", { current: PASSWORD })).status).toBe(401);
  expect((await call("POST", "/account/v1/delete", paired, { current: PASSWORD })).status).toBe(403);
  expect((await call("POST", "/account/v1/delete", lena, { current: PASSWORD })).status).toBe(403);
  expect((await call("POST", "/account/v1/delete", mine, {})).status).toBe(400);
  expect((await call("POST", "/account/v1/delete", mine, { current: "wrong password 1" })).status).toBe(401);
  expect((await call("GET", "/account/v1/status", "")).json).toEqual({ configured: true });

  expect((await call("POST", "/account/v1/delete", mine, { current: PASSWORD })).json).toEqual({ ok: true, signedOut: 1 });
  expect((await call("GET", "/account/v1/status", "")).json).toEqual({ configured: false });
  expect((await call("GET", "/account/v1", mine)).status).toBe(401);
  expect((await call("POST", "/account/v1/login", "", { login: LOGIN, password: PASSWORD })).status).toBe(401);
  expect((await call("GET", "/sync/v2/info", paired)).status).toBe(200);
  expect((await call("GET", "/members/v1/me", lena)).json).toMatchObject({ role: "member" });
  // Ohne Konto wäre der Server von außen sonst für immer zu.
  expect((await call("GET", "/account/v1", TOKEN)).json).toMatchObject({ configured: false, tokenRemote: true });
  expect((await call("GET", "/audit/v1", TOKEN)).json.entries.find((e: { action: string }) => e.action === "account_deleted")).toMatchObject({ actor: { label: LOGIN } });
  expect((await call("POST", "/account/v1/setup", TOKEN, { login: LOGIN, password: PASSWORD })).status).toBe(201);
});
