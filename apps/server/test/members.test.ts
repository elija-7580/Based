// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { MEMBER_CODE_MS } from "../src/members.js";
import { TOKEN } from "./helpers.js";

const OWNER = "owner@example.org";
const PASSWORD = "correct horse battery";
const MEMBER_PASSWORD = "another long passphrase";

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

function server(opts: { db?: string; nowMillis?: () => number } = {}) {
  const app = createApp({ ...(opts.nowMillis ? { nowMillis: opts.nowMillis } : {}), token: TOKEN, log: silentLogger, compactEvery: false, db: opts.db ?? ":memory:", scheduleEvery: false });
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await app.close(); } };
  closers.push(close);
  const call = async (method: string, url: string, token: string, data?: unknown, from = "203.0.113.7") => {
    const req = Object.assign(Readable.from(data === undefined ? [] : [Buffer.from(JSON.stringify(data))]), {
      method, url, socket: { remoteAddress: from }, headers: token ? { authorization: "Bearer " + token } : {},
    });
    let status = 0, body = "";
    const res = Object.assign(new EventEmitter(), {
      setHeader() {}, hasHeader: () => false, getHeader: () => undefined,
      writeHead(code: number) { status = code; },
      end(value?: Buffer) { body = value?.toString() ?? ""; },
    });
    await app.router.handle(req as unknown as IncomingMessage, res as unknown as ServerResponse);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Antworten vieler Routen, im Test frei gelesen
    let json: any;
    try { json = body ? JSON.parse(body) : undefined; } catch { json = undefined; }
    return { status, json };
  };
  const invite = async (login: string, role: "admin" | "member", by = TOKEN) => (await call("POST", "/members/v1/invites", by, { login, role })).json.code as string;
  const join = async (login: string, role: "admin" | "member", password = MEMBER_PASSWORD) => (await call("POST", "/members/v1/join", "", { code: await invite(login, role), password, name: login.split("@")[0] })).json as { token: string; role: string };
  return { app, call, invite, join, close };
}

it("a server without members answers as before", async () => {
  const { call } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const signedIn = await call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD });
  expect(signedIn.status).toBe(201);
  expect(signedIn.json.token).toMatch(/^bdo_/);
  expect((await call("GET", "/members/v1", signedIn.json.token)).json).toEqual({ owner: { login: OWNER }, members: [], invites: [] });
  expect((await call("GET", "/members/v1/me", signedIn.json.token)).json).toMatchObject({ role: "owner", manage: true });
  expect((await call("POST", "/account/v1/login", "", { login: "nobody@example.org", password: PASSWORD })).status).toBe(401);
});

it("invites a member who sees nothing until a page is shared", async () => {
  const { call, invite } = server();
  expect((await call("POST", "/members/v1/invites", "", { login: "lena@example.org", role: "member" })).status).toBe(401);
  expect((await call("POST", "/members/v1/invites", TOKEN, { login: "lena", role: "member" })).status).toBe(400);
  expect((await call("POST", "/members/v1/invites", TOKEN, { login: "lena@example.org", role: "boss" })).status).toBe(400);
  const code = await invite("Lena@Example.org", "member");
  expect(code).toMatch(/^bdi_/);
  expect((await call("GET", "/members/v1", TOKEN)).json.invites).toMatchObject([{ login: "lena@example.org", role: "member", kind: "invite" }]);

  expect((await call("POST", "/members/v1/join", "", { code: "bdi_wrong", password: MEMBER_PASSWORD })).status).toBe(401);
  expect((await call("POST", "/members/v1/join", "", { code, password: "short" })).status).toBe(400);
  const joined = await call("POST", "/members/v1/join", "", { code, password: MEMBER_PASSWORD, name: "Lena" });
  expect(joined.status).toBe(201);
  expect(joined.json).toMatchObject({ role: "member", login: "lena@example.org", name: "Lena" });
  const token = joined.json.token as string;
  expect(token).toMatch(/^bdu_/);
  // Der Code gilt einmal.
  expect((await call("POST", "/members/v1/join", "", { code, password: MEMBER_PASSWORD })).status).toBe(401);

  // Ein Mitglied erreicht nichts, was dem Besitzer gehört, und sieht keine Seite.
  for (const path of ["/members/v1", "/devices", "/account/v1", "/server/info"]) expect((await call("GET", path, token)).status, path).toBe(403);
  expect((await call("POST", "/members/v1/invites", token, { login: "x@example.org", role: "admin" })).status).toBe(403);
  expect((await call("GET", "/share/v1/snapshot", token)).json.records).toEqual([]);
  expect((await call("GET", "/members/v1/me", token)).json).toEqual({ role: "member", login: "lena@example.org", name: "Lena", manage: false });

  const listed = (await call("GET", "/members/v1", TOKEN)).json;
  expect(listed.invites).toEqual([]);
  expect(listed.members).toMatchObject([{ login: "lena@example.org", role: "member", signedIn: 1, pages: 0 }]);
});

it("a member reads exactly the pages shared with them, and loses them when removed", async () => {
  const { app, call, join } = server();
  const wiki = app.pages.create({ title: "Team Wiki", markdown: "Welcome" });
  app.pages.create({ title: "Private Diary", markdown: "secret thoughts" });
  const lena = await join("lena@example.org", "member");
  const listed = (await call("GET", "/members/v1", TOKEN)).json.members[0] as { id: string; shareUser: string };
  expect((await call("POST", "/share/v1/grants", TOKEN, { userID: listed.shareUser, pageID: wiki, role: "edit" })).status).toBeLessThan(300);
  const seen = JSON.stringify((await call("GET", "/share/v1/snapshot", lena.token)).json.records);
  expect(seen).toContain("Team Wiki");
  expect(seen).not.toContain("Private Diary");
  expect((await call("GET", "/members/v1", TOKEN)).json.members[0].pages).toBe(1);
  // Auch auf einem zweiten Gerät derselben Person.
  const second = (await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: MEMBER_PASSWORD })).json.token as string;
  expect(JSON.stringify((await call("GET", "/share/v1/snapshot", second)).json.records)).toContain("Team Wiki");

  expect((await call("DELETE", `/members/v1/accounts/${listed.id}`, TOKEN)).status).toBe(200);
  expect((await call("GET", "/share/v1/snapshot", lena.token)).status).toBe(401);
  expect(app.share.state.grants).toEqual([]);
  expect(app.share.state.users).toEqual([]);
});

it("signs a member in on a second device with email and password", async () => {
  const { call, join } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const first = await join("lena@example.org", "member");
  expect((await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: "wrong wrong wrong" })).status).toBe(401);
  // Das Passwort eines anderen Kontos öffnet dieses nicht.
  expect((await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: PASSWORD })).status).toBe(401);
  const second = await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: MEMBER_PASSWORD });
  expect(second.status).toBe(201);
  expect(second.json).toMatchObject({ role: "member" });
  expect(second.json.token).not.toBe(first.token);
  expect((await call("GET", "/members/v1", TOKEN)).json.members[0].signedIn).toBe(2);

  // Abmelden trifft nur dieses Gerät.
  expect((await call("POST", "/members/v1/me/logout", second.json.token)).status).toBe(200);
  expect((await call("GET", "/members/v1/me", second.json.token)).status).toBe(401);
  expect((await call("GET", "/members/v1/me", first.token)).status).toBe(200);
  // Der Besitzer meldet sich weiter mit seinem Konto an.
  expect((await call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD })).json).toMatchObject({ role: "owner" });
});

it("an admin works like the owner but cannot touch the owner's account or themselves", async () => {
  const { call, join } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const admin = await join("ada@example.org", "admin");
  expect(admin.token).toMatch(/^bdo_/);
  expect((await call("GET", "/server/info", admin.token)).status).toBe(200);
  expect((await call("GET", "/members/v1/me", admin.token)).json).toMatchObject({ role: "admin", manage: true });
  // Verwalten: einladen, Geräte sehen.
  expect((await call("POST", "/members/v1/invites", admin.token, { login: "ben@example.org", role: "member" })).status).toBe(201);
  const devices = (await call("GET", "/devices", admin.token)).json.devices as { member?: string }[];
  expect(devices.some((d) => d.member === "ada@example.org")).toBe(true);
  // Nicht: das Konto des Besitzers ändern.
  expect((await call("POST", "/account/v1/password", admin.token, { current: MEMBER_PASSWORD, password: "a brand new passphrase" })).status).toBe(403);
  expect((await call("POST", "/account/v1/token-access", admin.token, { current: MEMBER_PASSWORD, remote: false })).status).toBe(403);
  expect((await call("POST", "/account/v1/recovery-codes", admin.token, { current: MEMBER_PASSWORD })).status).toBe(403);
  // Nicht: sich selbst entfernen oder herabstufen.
  const id = (await call("GET", "/members/v1", TOKEN)).json.members[0].id as string;
  expect((await call("DELETE", `/members/v1/accounts/${id}`, admin.token)).status).toBe(409);
  expect((await call("POST", `/members/v1/accounts/${id}/role`, admin.token, { role: "member" })).status).toBe(409);
  // Eine vergebene Adresse geht nicht noch einmal, auch nicht die des Besitzers.
  expect((await call("POST", "/members/v1/invites", TOKEN, { login: "ada@example.org", role: "member" })).status).toBe(409);
  expect((await call("POST", "/members/v1/invites", TOKEN, { login: OWNER, role: "member" })).status).toBe(409);
});

it("changing the role or removing the account ends every sign-in", async () => {
  const { call, join } = server();
  const admin = await join("ada@example.org", "admin");
  const id = (await call("GET", "/members/v1", TOKEN)).json.members[0].id as string;
  expect((await call("POST", `/members/v1/accounts/${id}/role`, TOKEN, { role: "member" })).json).toEqual({ ok: true, signedOut: 1 });
  expect((await call("GET", "/server/info", admin.token)).status).toBe(401);
  // Neu angemeldet ist sie Mitglied: kein Zugriff auf den ganzen Arbeitsbereich.
  const again = await call("POST", "/account/v1/login", "", { login: "ada@example.org", password: MEMBER_PASSWORD });
  expect(again.json).toMatchObject({ role: "member" });
  expect((await call("GET", "/server/info", again.json.token)).status).toBe(403);

  expect((await call("DELETE", `/members/v1/accounts/${id}`, TOKEN)).json).toEqual({ ok: true, signedOut: 1 });
  expect((await call("GET", "/members/v1/me", again.json.token)).status).toBe(401);
  expect((await call("POST", "/account/v1/login", "", { login: "ada@example.org", password: MEMBER_PASSWORD })).status).toBe(401);
  expect((await call("GET", "/members/v1", TOKEN)).json.members).toEqual([]);
});

it("resets a forgotten password with a one-time code and changes it with the current one", async () => {
  const { call, join } = server();
  const lena = await join("lena@example.org", "member");
  const id = (await call("GET", "/members/v1", TOKEN)).json.members[0].id as string;
  expect((await call("POST", `/members/v1/accounts/${id}/reset`, lena.token)).status).toBe(403);
  const code = (await call("POST", `/members/v1/accounts/${id}/reset`, TOKEN)).json.code as string;
  const reset = await call("POST", "/members/v1/join", "", { code, password: "a third long passphrase" });
  expect(reset.status).toBe(201);
  expect((await call("GET", "/members/v1/me", lena.token)).status).toBe(401);
  expect((await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: MEMBER_PASSWORD })).status).toBe(401);

  const other = (await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: "a third long passphrase" })).json.token as string;
  expect((await call("POST", "/members/v1/me/password", reset.json.token, { current: "nope nope nope nope", password: "a fourth long passphrase" })).status).toBe(401);
  expect((await call("POST", "/members/v1/me/password", reset.json.token, { current: "a third long passphrase", password: "a fourth long passphrase", signOutOthers: true })).json).toEqual({ ok: true, signedOut: 1 });
  expect((await call("GET", "/members/v1/me", other)).status).toBe(401);
  expect((await call("GET", "/members/v1/me", reset.json.token)).status).toBe(200);
});

it("lets an invite expire and revokes it", async () => {
  let now = Date.UTC(2026, 11, 24);
  const { call, invite } = server({ nowMillis: () => now });
  const code = await invite("lena@example.org", "member");
  now += MEMBER_CODE_MS + 1;
  expect((await call("POST", "/members/v1/join", "", { code, password: MEMBER_PASSWORD })).status).toBe(401);
  expect((await call("GET", "/members/v1", TOKEN)).json.invites).toEqual([]);
  await invite("ben@example.org", "member");
  const inviteID = (await call("GET", "/members/v1", TOKEN)).json.invites[0].id as string;
  expect((await call("DELETE", `/members/v1/invites/${inviteID}`, TOKEN)).status).toBe(200);
  expect((await call("DELETE", `/members/v1/invites/${inviteID}`, TOKEN)).status).toBe(404);
});

it("keeps accounts across a restart and leaves an older server's data alone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-members-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, "w.sqlite");
  const a = server({ db });
  await a.call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const ownerDevice = (await a.call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD })).json.token as string;
  const lena = await a.join("lena@example.org", "member");
  const ada = await a.join("ada@example.org", "admin");
  await a.close();

  const b = server({ db });
  expect((await b.call("GET", "/account/v1", ownerDevice)).json).toMatchObject({ configured: true, login: OWNER, session: true });
  expect((await b.call("GET", "/members/v1/me", lena.token)).json).toMatchObject({ role: "member" });
  expect((await b.call("GET", "/members/v1/me", ada.token)).json).toMatchObject({ role: "admin" });
  expect((await b.call("GET", "/members/v1", ownerDevice)).json.members.map((m: { login: string }) => m.login)).toEqual(["lena@example.org", "ada@example.org"]);
});
