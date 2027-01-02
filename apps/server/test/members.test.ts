// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { MEMBER_CODE_MS, MEMBER_FAILURE_LIMIT, ownerOnlyRoute } from "../src/members.js";
import { PasswordWork } from "../src/password-work.js";
import { TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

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

// Gegenprüfung vom 24.12.2026: was ein Konto angelegt hat, endet mit ihm.

it("removing an admin also ends the devices, app access, pairings and codes that admin created", async () => {
  const { call, join } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const admin = await join("ada@example.org", "admin");
  const extra = (await call("POST", "/devices", admin.token, { name: "Spare laptop" })).json.token as string;
  const app = (await call("POST", "/devices/mcp", admin.token, { name: "Some app", commands: [] })).json;
  expect(app.token).toMatch(/^bdm_/);
  // Kopplung: der Admin beginnt und bestätigt, das neue Gerät löst ein.
  const ticket = (await call("POST", "/pairing/start", admin.token, { name: "Phone" })).json.ticket as string;
  const claim = (await call("POST", "/pairing/claim", "", { ticket })).json as { receipt: string; code: string };
  expect((await call("POST", "/pairing/approve", admin.token, { ticket, code: claim.code })).status).toBe(200);
  const paired = (await call("POST", "/pairing/redeem", "", { receipt: claim.receipt })).json.token as string;
  // Ein Code für eine zweite Adresse derselben Person (Admins einladen darf nur der Besitzer).
  const backdoor = (await call("POST", "/members/v1/invites", admin.token, { login: "ada.again@example.org", role: "member" })).json.code as string;
  for (const token of [extra, paired]) expect((await call("GET", "/server/info", token)).status).toBe(200);
  // Die Geräteliste des Admins zeigt nur sein Konto; der Besitzer sieht alle.
  const mine = (await call("GET", "/devices", admin.token)).json.devices as { member?: string }[];
  expect(mine.length).toBeGreaterThanOrEqual(3);
  expect(mine.every((d) => d.member === "ada@example.org")).toBe(true);

  const id = (await call("GET", "/members/v1", TOKEN)).json.members[0].id as string;
  expect((await call("DELETE", `/members/v1/accounts/${id}`, TOKEN)).status).toBe(200);
  for (const token of [admin.token, extra, paired]) expect((await call("GET", "/server/info", token)).status).toBe(401);
  expect(((await call("GET", "/devices", TOKEN)).json.devices as { id: string }[]).some((d) => d.id === app.device.id)).toBe(false);
  expect((await call("POST", "/members/v1/join", "", { code: backdoor, password: MEMBER_PASSWORD })).status).toBe(401);
  expect((await call("GET", "/members/v1", TOKEN)).json.invites).toEqual([]);
});

it("demoting an admin ends what they created; a code from the owner stays", async () => {
  const { call, join, invite } = server();
  const admin = await join("ada@example.org", "admin");
  const extra = (await call("POST", "/devices", admin.token, { name: "Spare laptop" })).json.token as string;
  const theirs = (await call("POST", "/members/v1/invites", admin.token, { login: "x@example.org", role: "member" })).json.code as string;
  const owners = await invite("y@example.org", "member");
  const id = (await call("GET", "/members/v1", TOKEN)).json.members[0].id as string;
  expect((await call("POST", `/members/v1/accounts/${id}/role`, TOKEN, { role: "member" })).status).toBe(200);
  expect((await call("GET", "/server/info", extra)).status).toBe(401);
  expect((await call("POST", "/members/v1/join", "", { code: theirs, password: MEMBER_PASSWORD })).status).toBe(401);
  expect((await call("POST", "/members/v1/join", "", { code: owners, password: MEMBER_PASSWORD })).status).toBe(201);
});

it("an admin cannot sign the owner or another admin out", async () => {
  const { call, join } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const owner = (await call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD })).json as { token: string; device: { id: string } };
  const ada = await join("ada@example.org", "admin");
  const ben = await join("ben@example.org", "admin");
  const all = (await call("GET", "/devices", TOKEN)).json.devices as { id: string; member?: string }[];
  const bens = all.find((d) => d.member === "ben@example.org")!.id;
  const adas = all.find((d) => d.member === "ada@example.org")!.id;
  expect((await call("DELETE", `/devices/${owner.device.id}`, ada.token)).status).toBe(403);
  expect((await call("DELETE", `/devices/${bens}`, ada.token)).status).toBe(403);
  expect((await call("GET", "/server/info", owner.token)).status).toBe(200);
  expect((await call("GET", "/server/info", ben.token)).status).toBe(200);
  // Das eigene Gerät schon; der Besitzer jedes.
  expect((await call("DELETE", `/devices/${adas}`, ada.token)).status).toBe(200);
  expect((await call("DELETE", `/devices/${bens}`, TOKEN)).status).toBe(200);
  expect((await call("GET", "/server/info", ben.token)).status).toBe(401);
});

it("links and invitations a member created end when the member is removed", async () => {
  const { app, call, join } = server();
  const wiki = app.pages.create({ title: "Team Wiki", markdown: "Welcome" });
  const lena = await join("lena@example.org", "member");
  const listed = (await call("GET", "/members/v1", TOKEN)).json.members[0] as { id: string; shareUser: string };
  await call("POST", "/share/v1/grants", TOKEN, { userID: listed.shareUser, pageID: wiki, role: "full" });
  const access = (await call("POST", "/share/v1/links", lena.token, { pageID: wiki, kind: "access", role: "edit" })).json as { secret: string };
  const invitation = (await call("POST", "/share/v1/links", lena.token, { pageID: wiki, kind: "invite", role: "full" })).json as { secret: string };
  const owners = (await call("POST", "/share/v1/links", TOKEN, { pageID: wiki, kind: "access", role: "view" })).json as { secret: string };
  expect(access.secret).toMatch(/^bdl_/);
  expect(invitation.secret).toMatch(/^bdl_/);
  for (const secret of [access.secret, owners.secret]) expect((await call("GET", "/share/v1/snapshot", secret)).status).toBe(200);

  expect((await call("DELETE", `/members/v1/accounts/${listed.id}`, TOKEN)).status).toBe(200);
  expect((await call("GET", "/share/v1/snapshot", access.secret)).status).toBe(401);
  expect(app.share.state.links.filter((l) => l.revokedAt === undefined)).toHaveLength(1);
  expect((await call("GET", "/share/v1/snapshot", owners.secret)).status).toBe(200);
});

it("the owner account cannot take a member's address", async () => {
  const { call, join } = server();
  await join("lena@example.org", "member");
  expect((await call("POST", "/account/v1/setup", TOKEN, { login: "lena@example.org", password: PASSWORD })).status).toBe(409);
  expect((await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: MEMBER_PASSWORD })).status).toBe(201);
});

it("wrong passwords lock only the account they were tried on", async () => {
  const { call, join } = server();
  await join("lena@example.org", "member");
  await join("mia@example.org", "member");
  // Von vielen Adressen, damit die Sperre je Anfragendem nicht greift.
  for (let i = 0; i < MEMBER_FAILURE_LIMIT; i++) expect((await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: "wrong password " + i }, `198.51.100.${i}`)).status).toBe(401);
  expect((await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: MEMBER_PASSWORD }, "192.0.2.1")).status).toBe(429);
  expect((await call("POST", "/account/v1/login", "", { login: "mia@example.org", password: MEMBER_PASSWORD }, "192.0.2.2")).status).toBe(201);
}, 30_000); // über 30 echte Passwort-Prüfungen, absichtlich langsam

// MARK: Was ein Admin angefangen oder verteilt hat, überlebt sein Konto nicht (Gegenprüfung vom 24.12.2026)

type Call = ReturnType<typeof server>["call"];
const memberID = async (call: Call, login: string) => (await call("GET", "/members/v1", TOKEN)).json.members.find((m: { login: string }) => m.login === login).id as string;

it.each(["stays", "is removed", "is demoted", "signs out"])("a pairing an admin approved, when the admin %s before the new device picks it up", async (what) => {
  const { call, join } = server();
  const admin = (await join("mara@example.org", "admin")).token, id = await memberID(call, "mara@example.org");
  const { ticket } = (await call("POST", "/pairing/start", admin, { name: "Phone" })).json;
  const { receipt, code } = (await call("POST", "/pairing/claim", "", { ticket })).json;
  expect((await call("POST", "/pairing/approve", admin, { ticket, code })).status).toBe(200);
  if (what === "is removed") expect((await call("DELETE", `/members/v1/accounts/${id}`, TOKEN)).status).toBe(200);
  if (what === "is demoted") expect((await call("POST", `/members/v1/accounts/${id}/role`, TOKEN, { role: "member" })).status).toBe(200);
  if (what === "signs out") expect((await call("POST", "/members/v1/me/logout", admin)).status).toBe(200);
  const paired = await call("POST", "/pairing/redeem", "", { receipt });
  if (what !== "stays") {
    expect(paired.status).toBe(410);
    expect(paired.json.token).toBeUndefined();
    expect((await call("GET", "/devices", TOKEN)).json.devices).toEqual([]);
    return;
  }
  expect(paired.status).toBe(201);
  expect((await call("GET", "/devices", paired.json.token)).status).toBe(200);
  // Später entfernt: das gekoppelte Gerät geht mit.
  await call("DELETE", `/members/v1/accounts/${id}`, TOKEN);
  expect((await call("GET", "/devices", paired.json.token)).status).toBe(401);
});

it("a pairing the owner started works as before, with the server token and a signed-in device", async () => {
  const { call } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const device = (await call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD })).json.token as string;
  for (const by of [TOKEN, device]) {
    const { ticket } = (await call("POST", "/pairing/start", by, { name: "Phone" })).json;
    const { receipt, code } = (await call("POST", "/pairing/claim", "", { ticket })).json;
    expect((await call("POST", "/pairing/redeem", "", { receipt })).status).toBe(202);
    await call("POST", "/pairing/approve", by, { ticket, code });
    expect((await call("POST", "/pairing/redeem", "", { receipt })).json.token).toMatch(/^bdo_/);
  }
});

it.each(["removed", "demoted"])("links and invitations of an admin end when the admin is %s; the owner's stay", async (what) => {
  const { app, call, join } = server();
  const page = app.pages.create({ title: "Team wiki", markdown: "Welcome" }), other = app.pages.create({ title: "Handbook", markdown: "Hello" });
  const admin = (await join("mara@example.org", "admin")).token, id = await memberID(call, "mara@example.org");
  const link = async (by: string, kind: string, role: string, pageID = page) => (await call("POST", "/share/v1/links", by, { kind, pageID, role })).json as { id: string; secret: string };
  const theirs = { invite: await link(admin, "invite", "full"), access: await link(admin, "access", "edit"), publish: await link(admin, "publish", "view") };
  const own = { invite: await link(TOKEN, "invite", "edit"), access: await link(TOKEN, "access", "view"), publish: await link(TOKEN, "publish", "view", other) };
  // Der Admin hebt den Link des Besitzers an: auch das endet mit ihm.
  expect((await call("POST", `/share/v1/links/${own.access.id}/role`, admin, { role: "edit" })).status).toBe(200);
  const guest = await call("POST", "/share/v1/invites/accept", "", { secret: theirs.invite.secret, name: "Ada" });
  expect(guest.status).toBeLessThan(300);

  const ended = what === "removed" ? await call("DELETE", `/members/v1/accounts/${id}`, TOKEN) : await call("POST", `/members/v1/accounts/${id}/role`, TOKEN, { role: "member" });
  expect(ended.status).toBe(200);

  expect((await call("POST", "/share/v1/invites/accept", "", { secret: theirs.invite.secret, name: "Eve" })).status).toBeGreaterThanOrEqual(400);
  expect((await call("GET", "/share/v1/me", theirs.access.secret)).status).toBe(401);
  expect((await call("GET", `/p/${theirs.publish.id}`, "")).status).toBe(404);
  expect((await call("POST", "/share/v1/invites/accept", "", { secret: own.invite.secret, name: "Bo" })).status).toBeLessThan(300);
  expect((await call("GET", "/share/v1/me", own.access.secret)).status).toBe(200);
  expect((await call("GET", `/p/${own.publish.id}`, "")).status).toBe(200);
  const links = app.share.state.links;
  expect(links.find((l) => l.id === own.access.id)).toMatchObject({ role: "view" });
  expect(links.find((l) => l.id === own.access.id)!.raised).toBeUndefined();
  // Wer schon beigetreten ist, bleibt und steht im Teilen-Menü der Seite.
  expect((await call("GET", "/share/v1/me", guest.json.token)).status).toBe(200);
});

it("a role the owner confirms after an admin raised it stays", async () => {
  const { app, call, join } = server();
  const page = app.pages.create({ title: "Team wiki", markdown: "Welcome" });
  const admin = (await join("mara@example.org", "admin")).token;
  const l = (await call("POST", "/share/v1/links", TOKEN, { kind: "access", pageID: page, role: "view" })).json;
  const role = (by: string, r: string) => call("POST", `/share/v1/links/${l.id}/role`, by, { role: r });
  await role(admin, "edit");
  await role(TOKEN, "comment");
  await call("DELETE", `/members/v1/accounts/${await memberID(call, "mara@example.org")}`, TOKEN);
  expect(app.share.state.links[0]).toMatchObject({ role: "comment" });
});

it("an admin does not get the address book password, which would outlive the account", async () => {
  const { call, join } = server();
  await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const owner = (await call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD })).json.token as string;
  const refused = await call("GET", "/contacts/v1/phone", (await join("mara@example.org", "admin")).token);
  expect(refused.status).toBe(403);
  expect(refused.json.password).toBeUndefined();
  for (const by of [TOKEN, owner]) expect((await call("GET", "/contacts/v1/phone", by)).json.password).toBeTruthy();
});

it("only the owner manages admins; an account an admin could hold in hand names that admin", async () => {
  const { call, join, invite } = server();
  const admin = (await join("mara@example.org", "admin")).token;
  await join("boss@example.org", "admin");
  await join("lena@example.org", "member");
  const boss = await memberID(call, "boss@example.org"), lena = await memberID(call, "lena@example.org");
  await invite("next@example.org", "admin");
  const open = (await call("GET", "/members/v1", TOKEN)).json.invites[0].id as string;
  for (const [method, url, body] of [
    ["POST", "/members/v1/invites", { login: "sock@example.org", role: "admin" }],
    ["POST", "/members/v1/invites", { login: "next@example.org", role: "member" }],
    ["DELETE", `/members/v1/invites/${open}`, undefined],
    ["POST", `/members/v1/accounts/${boss}/reset`, {}],
    ["POST", `/members/v1/accounts/${boss}/role`, { role: "member" }],
    ["POST", `/members/v1/accounts/${lena}/role`, { role: "admin" }],
    ["DELETE", `/members/v1/accounts/${boss}`, undefined],
  ] as const) expect((await call(method, url, admin, body)).status, `${method} ${url}`).toBe(403);
  // Mitglieder verwaltet ein Admin weiter; sein Name bleibt am Konto stehen, auch wenn er geht.
  const code = (await call("POST", "/members/v1/invites", admin, { login: "mia@example.org", role: "member" })).json.code;
  await call("POST", "/members/v1/join", "", { code, password: MEMBER_PASSWORD });
  const reset = (await call("POST", `/members/v1/accounts/${lena}/reset`, admin)).json.code;
  await call("POST", "/members/v1/join", "", { code: reset, password: MEMBER_PASSWORD + "!" });
  expect((await call("GET", "/audit/v1?category=members", TOKEN)).json.entries.filter((e: { detail?: { codeFrom?: string } }) => e.detail?.codeFrom === "mara@example.org").map((e: { action: string }) => e.action)).toEqual(["member_password_reset", "member_joined"]);
  await call("DELETE", `/members/v1/accounts/${await memberID(call, "mara@example.org")}`, TOKEN);
  const listed = (await call("GET", "/members/v1", TOKEN)).json.members as { login: string; codeBy?: string }[];
  expect(Object.fromEntries(listed.map((m) => [m.login, m.codeBy]))).toEqual({ "boss@example.org": undefined, "lena@example.org": "mara@example.org", "mia@example.org": "mara@example.org" });
  // Setzt der Besitzer zurück, ist der Admin wieder draußen.
  const mine = (await call("POST", `/members/v1/accounts/${lena}/reset`, TOKEN)).json.code;
  await call("POST", "/members/v1/join", "", { code: mine, password: MEMBER_PASSWORD });
  expect((await call("GET", "/members/v1", TOKEN)).json.members.find((m: { id: string }) => m.id === lena).codeBy).toBeUndefined();
});

it("an admin gets neither shared secrets nor a shell on the server", () => {
  for (const [method, path] of [["POST", "/beeper/v1/read"], ["POST", "/beeper/v1/kept"], ["GET", "/contacts/v1/phone"], ["GET", "/github/v1/connection/webhook"], ["POST", "/coding/sessions"], ["GET", "/coding/sessions/:id/files"], ["POST", "/coding/sessions/:id/prompt"], ["GET", "/coding/history"], ["POST", "/coding/claude/login"]] as const) expect(ownerOnlyRoute(method, path), path).toBe(true);
  for (const path of ["/coding/models", "/coding/claude", "/github/v1/connection", "/members/v1"]) expect(ownerOnlyRoute("GET", path), path).toBe(false);
});

it("a reset code from before a role change no longer works", async () => {
  const { call, join } = server();
  const mara = await join("mara@example.org", "admin");
  await join("lena@example.org", "member");
  const id = (await call("GET", "/members/v1", TOKEN)).json.members.find((m: { login: string }) => m.login === "lena@example.org").id as string;
  const { code } = (await call("POST", `/members/v1/accounts/${id}/reset`, mara.token)).json;
  expect((await call("POST", `/members/v1/accounts/${id}/role`, TOKEN, { role: "admin" })).status).toBe(200);
  expect((await call("POST", "/members/v1/join", "", { code, password: "a third long passphrase" })).status).toBe(401);
  expect((await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: MEMBER_PASSWORD })).json.role).toBe("admin");
});

it.each(["admin", "member"] as const)("checks after the password work that the %s is still signed in", async (role) => {
  const { app, call, join } = server();
  const lena = await join("lena@example.org", role);
  const prepare = vi.spyOn(PasswordWork.prototype, "prepare").mockImplementationOnce(async () => {
    for (const d of (await call("GET", "/devices", TOKEN)).json.devices as { id: string }[]) await call("DELETE", "/devices/" + d.id, TOKEN);
    for (const u of app.share.state.users) app.share.dropUserTokens(u.id);
    return undefined;
  });
  try {
    expect((await call("POST", "/members/v1/me/password", lena.token, { current: MEMBER_PASSWORD, password: "a third long passphrase" })).status).toBe(403);
  } finally { prepare.mockRestore(); }
  expect((await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: MEMBER_PASSWORD })).status).toBe(201);
});

it.each(["admin", "member"] as const)("lets the %s delete their own account with the password", async (role) => {
  const { app, call, join } = server();
  const lena = await join("lena@example.org", role);
  const other = await join("mia@example.org", role);
  const second = (await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: MEMBER_PASSWORD })).json.token as string;
  expect((await call("POST", "/members/v1/me/delete", TOKEN, { current: MEMBER_PASSWORD })).status).toBe(403);
  // Die eigene Adresse reicht nur, wo es kein Passwort gibt.
  expect((await call("POST", "/members/v1/me/delete", lena.token, { confirm: "lena@example.org" })).status).toBe(400);
  expect((await call("POST", "/members/v1/me/delete", lena.token, { current: "wrong password 1" })).status).toBe(401);
  expect((await call("POST", "/members/v1/me/delete", lena.token, { current: MEMBER_PASSWORD })).status).toBe(200);
  for (const token of [lena.token, second]) expect((await call("GET", "/members/v1/me", token)).status).toBe(401);
  expect((await call("POST", "/account/v1/login", "", { login: "lena@example.org", password: MEMBER_PASSWORD })).status).toBe(401);
  expect((await call("GET", "/members/v1/me", other.token)).json).toMatchObject({ login: "mia@example.org" });
  expect((await call("GET", "/members/v1", TOKEN)).json.members.map((m: { login: string }) => m.login)).toEqual(["mia@example.org"]);
  expect(app.share.state.users).toHaveLength(role === "member" ? 1 : 0);
  expect((await call("GET", "/audit/v1", TOKEN)).json.entries.find((e: { action: string }) => e.action === "member_deleted_account")).toMatchObject({ actor: { label: "lena@example.org" }, detail: { role } });
  // Die Adresse ist wieder frei.
  expect((await join("lena@example.org", role)).token).toBeTruthy();
});

it("keeps a stable workspace identity across restarts and distinguishes accounts without exposing their login", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-scope-"));
  const db = join(dir, "server.db");
  try {
    const first = server({ db });
    const owner = (await first.call("GET", "/sync/v2/info", TOKEN)).json.scope;
    expect(owner).toEqual({ workspaceID: expect.any(String), memberID: "owner", role: "owner" });
    const ids = new Set([owner.memberID]);
    for (const role of ["member", "member", "admin"] as const) {
      const account = await first.join(`account${ids.size}@example.org`, role);
      const { json } = await first.call("GET", "/sync/v2/info", account.token);
      expect(json.scope).toEqual({ workspaceID: owner.workspaceID, memberID: expect.stringMatching(/^account-[a-f0-9-]+$/), role });
      ids.add(json.scope.memberID);
    }
    expect(ids.size).toBe(4);
    await first.close();
    const again = server({ db });
    expect((await again.call("GET", "/sync/v2/info", TOKEN)).json.scope).toEqual(owner);
    await again.close();
    expect((await server().call("GET", "/sync/v2/info", TOKEN)).json.scope.workspaceID).not.toBe(owner.workspaceID);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("keeps personal server connections separate from workspace administration", async () => {
  const { call, join } = server();
  const admin = await join("admin@example.org", "admin");
  for (const path of ["/mail/v1/accounts", "/calendar/v1/accounts", "/connections/v1"]) {
    expect((await call("GET", path, admin.token)).status, path).toBe(403);
    expect((await call("GET", path, TOKEN)).status, path).toBe(200);
  }
  expect((await call("GET", "/members/v1", admin.token)).status).toBe(200);
});
