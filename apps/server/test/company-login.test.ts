// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignJWT, type JWTPayload } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { COMPANY_CODE_TRIES, COMPANY_FLOW_MS, CompanyLogin, confirmedAddress, issuerProblem } from "../src/company-login.js";
import { silentLogger } from "../src/log.js";
import { openNodeDatabase } from "@based/sync/node";
import { SignInVault, totp } from "../src/two-factor.js";
import { fakeOidc, type FakePerson } from "./fake-oidc.js";
import { TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

// Jede Anmeldung prüft ein echtes Passwort (scrypt, absichtlich langsam): auf einem ausgelasteten Rechner reichen 5 s nicht.
vi.setConfig({ testTimeout: 30_000 });

const OWNER = "owner@example.org", PASSWORD = "correct horse battery", DAY = 86_400_000;
const LENA: FakePerson = { sub: "u-lena", name: "Lena Test", email: "Lena@firma.example", email_verified: true };
const closers: (() => Promise<void> | void)[] = [];
const unbase32 = (s: string) => Buffer.from([...s].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("").match(/.{8}/g)!.map((b) => parseInt(b, 2)));
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c(); });

async function setup(opts: { db?: string; config?: Record<string, unknown> | false; webURL?: string } = {}) {
  const idp = await fakeOidc();
  idp.people = [LENA];
  closers.push(() => idp.close());
  // Die Uhr des Servers läuft echt, Tests schieben sie vor; der Anbieter unterschreibt mit der echten Zeit.
  const clock = { ahead: 0 };
  const app = createApp({ token: TOKEN, log: silentLogger, compactEvery: false, scheduleEvery: false, db: opts.db ?? ":memory:", nowMillis: () => Date.now() + clock.ahead, ...(opts.webURL ? { webURL: opts.webURL, allowedOrigin: [new URL(opts.webURL).origin] } : {}) });
  const { url } = await app.listen(0, "127.0.0.1");
  closers.push(() => app.close());
  const call = async (method: string, path: string, token = "", data?: unknown) => {
    const r = await fetch(url + path, { method, headers: token ? { authorization: "Bearer " + token } : {}, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const text = await r.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Antworten vieler Routen, im Test frei gelesen
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: r.status, json, text };
  };
  await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const owner = (await call("POST", "/account/v1/login", "", { login: OWNER, password: PASSWORD })).json.token as string;
  const configure = (extra: Record<string, unknown> = {}, token = owner) => call("POST", "/company/v1/config", token, { issuer: idp.issuer, clientID: idp.clientID, clientSecret: idp.clientSecret, label: "Firma", domains: ["firma.example"], autoJoin: true, current: PASSWORD, ...extra });
  if (opts.config !== false) expect((await configure(opts.config)).status).toBe(200);
  /** Der Browser: zum Anbieter, anmelden, zurück zum Server. */
  const browser = async (address: string, as?: string) => {
    const at = await fetch(address + (as ? "&as=" + as : ""), { redirect: "manual" });
    const back = at.headers.get("location")!;
    const r = await fetch(back, { redirect: "manual" });
    const text = await r.text();
    return { back, status: r.status, text, location: r.headers.get("location"), code: /class="code">([a-z0-9-]+)</.exec(text)?.[1] };
  };
  const begin = async (data: Record<string, unknown> = {}) => (await call("POST", "/company/v1/start", "", data)).json as { url: string; ticket: string; state: string };
  const signIn = async (as?: string, data: Record<string, unknown> = {}) => {
    const s = await begin(data);
    const b = await browser(s.url, as);
    return call("POST", "/company/v1/finish", "", { ticket: s.ticket, code: b.code ?? "none", name: "Laptop" });
  };
  const invite = async (login: string, role = "member") => (await call("POST", "/members/v1/invites", owner, { login, role })).json.code as string;
  return { idp, app, url, call, owner, configure, browser, begin, signIn, invite, clock };
}

it("is off until the owner sets it up, and only the owner can", async () => {
  const s = await setup({ config: false });
  expect((await s.call("GET", "/company/v1/status")).json).toEqual({ configured: false });
  expect((await s.call("POST", "/company/v1/start", "", {})).status).toBe(404);
  const ada = (await s.call("POST", "/members/v1/join", "", { code: await s.invite("ada@example.org", "admin"), password: PASSWORD })).json.token as string;
  expect((await s.call("GET", "/company/v1/config", ada)).status).toBe(403);
  expect((await s.configure({}, ada)).status).toBe(403);
  expect((await s.configure({ current: "wrong password!" })).status).toBe(401);
  expect((await s.configure({ domains: [] })).status).toBe(400);
  expect((await s.configure({ domains: ["no domain"] })).status).toBe(400);
  expect((await s.configure({ sessionDays: 400 })).status).toBe(400);
  expect((await s.configure({ issuer: s.idp.issuer + "/other" })).status).toBeGreaterThanOrEqual(400);
  expect((await s.call("GET", "/company/v1/status")).json).toEqual({ configured: false });
  const saved = await s.configure();
  expect(saved.json).toMatchObject({ redirectURI: s.url + "/company/callback", config: { label: "Firma", autoJoin: true, sessionDays: 30, hasSecret: true } });
  expect(saved.text).not.toContain(s.idp.clientSecret);
  expect((await s.call("GET", "/company/v1/status")).json).toEqual({ configured: true, label: "Firma" });
  // Ohne neues Secret bleibt das alte; ein anderer Client bekommt es nicht.
  expect((await s.configure({ clientSecret: "", label: "Neu" })).json.config).toMatchObject({ label: "Neu", hasSecret: true });
  expect((await s.configure({ clientSecret: "", clientID: "other" })).json.config).toMatchObject({ hasSecret: false });
});

it("refuses addresses that would let anyone in", () => {
  for (const bad of ["", "firma.example", "http://firma.example", "https://user:pw@firma.example", "https://firma.example/?x=1", "https://login.microsoftonline.com/common/v2.0", "https://login.microsoftonline.com/organizations/v2.0"]) {
    expect(issuerProblem(bad), bad).toHaveProperty("problem");
  }
  expect(issuerProblem(" https://login.microsoftonline.com/1111-22/v2.0/.well-known/openid-configuration ")).toEqual({ issuer: "https://login.microsoftonline.com/1111-22/v2.0" });
});

it("trusts only addresses the provider vouches for", () => {
  const generic = "https://id.firma.example", google = "https://accounts.google.com", microsoft = "https://login.microsoftonline.com/1111/v2.0";
  expect(confirmedAddress(generic, { email: "a@firma.example" })).toBeUndefined();
  expect(confirmedAddress(generic, { email: "a@firma.example", email_verified: "true" })).toBeUndefined();
  expect(confirmedAddress(generic, { email: "A@firma.example", email_verified: true })).toBe("a@firma.example");
  expect(confirmedAddress(google, { email: "a@firma.example", email_verified: true })).toBeUndefined();
  expect(confirmedAddress(google, { email: "a@firma.example", email_verified: true, hd: "firma.example" })).toBe("a@firma.example");
  expect(confirmedAddress(microsoft, { email: "boss@firma.example", email_verified: true, preferred_username: "guest_gmail.com#EXT#@other.example" })).toBe("guest_gmail.com#ext#@other.example");
});

it("signs a colleague in as a member who sees nothing, and finds the same account again", async () => {
  const s = await setup();
  const first = await s.signIn();
  expect(first.status).toBe(201);
  expect(first.json).toMatchObject({ role: "member", login: "lena@firma.example", name: "Lena Test" });
  expect(first.json.token).toMatch(/^bdu_/);
  expect((await s.call("GET", "/devices", first.json.token)).status).toBe(403);
  // Andere Adresse beim Anbieter, dieselbe Person: dasselbe Konto.
  s.idp.people = [{ ...LENA, email: "lena.neu@firma.example" }];
  expect((await s.signIn()).json.login).toBe("lena@firma.example");
  const list = (await s.call("GET", "/members/v1", s.owner)).json.members;
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ companySignIn: true, companyOnly: true, signedIn: 2 });
  const log = (await s.call("GET", "/audit/v1", s.owner)).text;
  expect(log).toContain("company_sign_in_changed");
  expect(log).not.toContain(s.idp.clientSecret);
});

it("lets a colleague without a password delete their account by typing their address, and come back", async () => {
  const s = await setup();
  const token = (await s.signIn()).json.token as string;
  expect((await s.call("POST", "/members/v1/me/delete", token, {})).status).toBe(400);
  expect((await s.call("POST", "/members/v1/me/delete", token, { confirm: "mia@firma.example" })).status).toBe(400);
  expect((await s.call("POST", "/members/v1/me/delete", token, { confirm: " Lena@firma.example" })).status).toBe(200);
  expect((await s.call("GET", "/members/v1", s.owner)).json.members).toHaveLength(0);
  // Anders als nach dem Entfernen durch andere: die eigene Entscheidung sperrt die Firmen-Anmeldung nicht.
  expect((await s.signIn()).status).toBe(201);
});

it("needs both the ticket and the code, each once", async () => {
  const s = await setup();
  const a = await s.begin(), b = await s.begin();
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: a.ticket, code: "aaaa-aaaa" })).status).toBe(409);
  const seen = await s.browser(a.url);
  expect(seen.text).toContain("Only enter it on your own device");
  // Der Code gehört zu diesem Ticket, nicht zu einem anderen.
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: b.ticket, code: seen.code })).status).toBe(409);
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: a.state, code: seen.code })).status).toBe(410);
  // Dieselbe Rückkehr noch einmal gilt nicht.
  expect((await fetch(seen.back)).status).toBe(400);
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: a.ticket, code: seen.code!.toUpperCase().replace("-", " ") })).status).toBe(201);
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: a.ticket, code: seen.code })).status).toBe(410);

  const c = await s.begin(), right = (await s.browser(c.url)).code;
  for (let i = 1; i < COMPANY_CODE_TRIES; i++) expect((await s.call("POST", "/company/v1/finish", "", { ticket: c.ticket, code: "wrong-" + i })).status).toBe(401);
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: c.ticket, code: "wrong" })).status).toBe(410);
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: c.ticket, code: right })).status).toBe(410);

  const d = await s.begin(), late = (await s.browser(d.url)).code;
  s.clock.ahead += COMPANY_FLOW_MS + 1;
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: d.ticket, code: late })).status).toBe(410);
});

it("rejects tokens that are forged, for someone else, old or replayed", async () => {
  const s = await setup();
  const now = () => Math.floor(Date.now() / 1000);
  const bad: [string, () => void][] = [
    ["wrong key", () => { s.idp.sign = (c) => new SignJWT(c).setProtectedHeader({ alg: "RS256", kid: "k1" }).sign(s.idp.wrongKey); }],
    ["signed with the client secret", () => { s.idp.sign = (c) => new SignJWT(c).setProtectedHeader({ alg: "HS256" }).sign(Buffer.from(s.idp.clientSecret.padEnd(32, "x"))); }],
    ["unsigned", () => { s.idp.sign = (c) => Promise.resolve([{ alg: "none" }, c].map((x) => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".") + "."); }],
    ["other issuer", () => { s.idp.claims = (c) => ({ ...c, iss: "https://evil.example" }); }],
    ["other audience", () => { s.idp.claims = (c) => ({ ...c, aud: "someone-else" }); }],
    ["several audiences without azp", () => { s.idp.claims = (c) => ({ ...c, aud: [s.idp.clientID, "x"] }); }],
    ["other azp", () => { s.idp.claims = (c) => ({ ...c, azp: "x" }); }],
    ["other nonce", () => { s.idp.claims = (c) => ({ ...c, nonce: "x" }); }],
    ["no nonce", () => { s.idp.claims = (c) => { const { nonce: _, ...rest } = c as JWTPayload & { nonce?: string }; return rest; }; }],
    ["expired", () => { s.idp.claims = (c) => ({ ...c, iat: now() - 900, exp: now() - 600 }); }],
    ["issued long ago", () => { s.idp.claims = (c) => ({ ...c, iat: now() - 7200 }); }],
  ];
  for (const [name, bend] of bad) {
    s.idp.claims = undefined; s.idp.sign = undefined;
    bend();
    const flow = await s.begin(), b = await s.browser(flow.url);
    expect(b.code, name).toBeUndefined();
    expect(b.status, name).toBe(401);
    expect((await s.call("POST", "/company/v1/finish", "", { ticket: flow.ticket, code: "aaaa-aaaa" })).status, name).toBe(410);
  }
  s.idp.claims = undefined; s.idp.sign = undefined;
  expect((await s.call("GET", "/members/v1", s.owner)).json.members).toEqual([]);
  const mixed = await s.begin();
  const back = (await fetch(mixed.url, { redirect: "manual" })).headers.get("location")!;
  expect((await fetch(back + "&iss=" + encodeURIComponent("https://evil.example"))).status).toBe(400);
  const before = s.idp.tokenRequests;
  expect((await fetch(s.url + "/company/callback?state=made-up&code=x")).status).toBe(400);
  expect(s.idp.tokenRequests).toBe(before);
  // Text vom Anbieter landet nicht in der Seite.
  const cancelled = await s.begin();
  const page = await (await fetch(`${s.url}/company/callback?state=${cancelled.state}&error=%3Cscript%3E&error_description=%3Cscript%3Ealert(1)`)).text();
  expect(page).not.toContain("<script");
});

it("lets nobody in who does not belong to the company", async () => {
  const s = await setup();
  s.idp.people = [{ ...LENA, sub: "x1", email: "eve@gmail.example" }];
  expect((await s.signIn()).status).toBe(403);
  s.idp.people = [{ ...LENA, sub: "x2", email_verified: false }];
  expect((await s.signIn()).status).toBe(403);
  s.idp.people = [{ ...LENA, sub: "x3", email: "eve@notfirma.example" }];
  expect((await s.signIn()).status).toBe(403);
  await s.configure({ autoJoin: false });
  s.idp.people = [LENA];
  expect((await s.signIn()).status).toBe(403);
  // Mit Einladung geht es: Adresse und Rolle kommen aus der Einladung, sie gilt einmal.
  const code = await s.invite("lena.t@firma.example", "admin");
  expect((await s.call("POST", "/company/v1/start", "", { invite: "bdi_wrong" })).status).toBe(401);
  const joined = await s.signIn(undefined, { invite: code });
  expect(joined.json).toMatchObject({ role: "admin", login: "lena.t@firma.example" });
  expect((await s.call("POST", "/company/v1/start", "", { invite: code })).status).toBe(401);
  expect((await s.signIn()).json.login).toBe("lena.t@firma.example");
});

it("never takes over an existing account by its email address", async () => {
  const s = await setup();
  s.idp.people = [{ ...LENA, sub: "fake-owner", email: "chef@firma.example" }, { ...LENA, sub: "lena2" }];
  const mine = (await s.call("POST", "/members/v1/join", "", { code: await s.invite("chef@firma.example"), password: PASSWORD })).json.token as string;
  const taken = await s.signIn("fake-owner");
  expect(taken.status).toBe(409);
  expect(taken.json.token).toBeUndefined();

  // Verbinden: angemeldet und mit Passwort.
  expect((await s.call("POST", "/company/v1/connect", mine, { current: "wrong password!" })).status).toBe(401);
  const start = (await s.call("POST", "/company/v1/connect", mine, { current: PASSWORD })).json;
  const done = await s.call("POST", "/company/v1/finish", "", { ticket: start.ticket, code: (await s.browser(start.url, "fake-owner")).code });
  expect(done.json).toEqual({ connected: true, email: "chef@firma.example" });
  expect((await s.signIn("fake-owner")).json.login).toBe("chef@firma.example");
  expect((await s.call("GET", "/company/v1/me", mine)).json).toMatchObject({ connected: true, only: false });

  // Dieselbe Person kann nicht zu zwei Konten gehören.
  const again = (await s.call("POST", "/company/v1/connect", s.owner, { current: PASSWORD })).json;
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: again.ticket, code: (await s.browser(again.url, "fake-owner")).code })).status).toBe(409);
  const owner = (await s.call("POST", "/company/v1/connect", s.owner, { current: PASSWORD })).json;
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: owner.ticket, code: (await s.browser(owner.url, "lena2")).code })).status).toBe(200);
  expect((await s.signIn("lena2")).json).toMatchObject({ role: "owner" });
  expect((await s.call("POST", "/company/v1/disconnect", s.owner, { current: PASSWORD })).status).toBe(200);
  expect((await s.call("GET", "/company/v1/me", s.owner)).json).toMatchObject({ connected: false });
});

it("a recovery code also disconnects the company login of the owner", async () => {
  const s = await setup({ config: { autoJoin: false } });
  const codes = (await s.call("POST", "/account/v1/recovery-codes", s.owner, { current: PASSWORD })).json.recoveryCodes as string[];
  const start = (await s.call("POST", "/company/v1/connect", s.owner, { current: PASSWORD })).json;
  await s.call("POST", "/company/v1/finish", "", { ticket: start.ticket, code: (await s.browser(start.url)).code });
  expect((await s.signIn()).json).toMatchObject({ role: "owner" });

  // Ein falscher Code trennt nichts.
  expect((await s.call("POST", "/account/v1/recover", "", { login: OWNER, code: "aaaa-bbbb-cccc", password: "another good password" })).status).toBe(401);
  expect((await s.signIn()).json).toMatchObject({ role: "owner" });

  const back = await s.call("POST", "/account/v1/recover", "", { login: OWNER, code: codes[0], password: "another good password" });
  expect(back.json).toMatchObject({ role: "owner", companyDisconnected: true });
  expect((await s.call("GET", "/company/v1/me", back.json.token)).json).toMatchObject({ configured: true, connected: false });
  expect((await s.signIn()).status).toBe(403);
  const log = (await s.call("GET", "/audit/v1", back.json.token)).json.entries as { action: string }[];
  expect(log.map((e) => e.action)).toEqual(expect.arrayContaining(["account_recovered", "company_sign_in_disconnected"]));

  // Ohne verbundenen Firmen-Login sagt die Antwort nichts davon.
  const again = await s.call("POST", "/account/v1/recover", "", { login: OWNER, code: codes[1], password: PASSWORD });
  expect(again.status).toBe(201);
  expect(again.json).not.toHaveProperty("companyDisconnected");
});

it("a required second factor leaves people of the company login signed in", async () => {
  const s = await setup();
  const lena = (await s.signIn()).json.token as string;
  const paul = (await s.call("POST", "/members/v1/join", "", { code: await s.invite("paul@firma.example"), password: PASSWORD })).json.token as string;
  const alive = async (t: string) => (await s.call("GET", "/members/v1/me", t)).status === 200;
  const secret = (await s.call("POST", "/two-factor/v1/start", s.owner, { current: PASSWORD })).json.secret as string;
  const code = () => totp(unbase32(secret), Math.floor((Date.now() + s.clock.ahead) / 30_000));
  expect((await s.call("POST", "/two-factor/v1/confirm", s.owner, { code: code() })).status).toBe(200);
  const require = async (required: boolean) => { s.clock.ahead += 60_000; return s.call("POST", "/two-factor/v1/policy", s.owner, { required, current: PASSWORD, secondFactor: code() }); };
  expect((await require(true)).json).toMatchObject({ required: true, missing: 1 });
  s.clock.ahead += 14 * DAY;
  await require(true);
  expect(await alive(lena)).toBe(true);
  expect(await alive(paul)).toBe(false);
});

it("a removed person stays out until invited again", async () => {
  const s = await setup();
  const token = (await s.signIn()).json.token as string;
  const id = (await s.call("GET", "/members/v1", s.owner)).json.members[0].id;
  expect((await s.call("DELETE", "/members/v1/accounts/" + id, s.owner)).status).toBe(200);
  expect((await s.call("GET", "/members/v1/me", token)).status).toBe(401);
  expect((await s.signIn()).status).toBe(403);
  expect((await s.signIn(undefined, { invite: await s.invite("lena@firma.example") })).status).toBe(201);
});

it("ends company-only sign-ins after the set days, when the login changes and when it is removed", async () => {
  const s = await setup({ config: { sessionDays: 7 } });
  const alive = async (t: string) => (await s.call("GET", "/members/v1/me", t)).status === 200;
  const lena = (await s.signIn()).json.token as string;
  const paul = (await s.call("POST", "/members/v1/join", "", { code: await s.invite("paul@firma.example"), password: PASSWORD })).json.token as string;
  s.clock.ahead = 6 * DAY;
  await s.configure({ sessionDays: 7 });
  expect(await alive(lena)).toBe(true);
  s.clock.ahead = 7 * DAY + 1000;
  await s.configure({ sessionDays: 7 });
  expect(await alive(lena)).toBe(false);
  expect(await alive(paul)).toBe(true);
  s.clock.ahead = 0;
  const back = (await s.signIn()).json.token as string;
  expect(await alive(back)).toBe(true);
  expect((await s.call("POST", "/company/v1/config/remove", s.owner, { current: PASSWORD })).json).toEqual({ ok: true, signedOut: 1 });
  expect(await alive(back)).toBe(false);
  expect(await alive(paul)).toBe(true);
});

it("a reset code gives a company-only account a password", async () => {
  const s = await setup();
  const token = (await s.signIn()).json.token as string;
  expect((await s.call("POST", "/company/v1/disconnect", token, { current: PASSWORD })).status).toBe(409);
  const id = (await s.call("GET", "/members/v1", s.owner)).json.members[0].id;
  const code = (await s.call("POST", `/members/v1/accounts/${id}/reset`, s.owner, {})).json.code;
  expect((await s.call("POST", "/members/v1/join", "", { code, password: PASSWORD })).status).toBe(201);
  expect((await s.call("GET", "/members/v1", s.owner)).json.members[0]).toMatchObject({ companySignIn: true, companyOnly: false });
});

it("returns the browser only to the web app of this server", async () => {
  const s = await setup({ webURL: "https://app.firma.example/based" });
  const ok = await s.begin({ return: "https://app.firma.example/based/" });
  const b = await s.browser(ok.url);
  expect(b.status).toBe(302);
  const to = new URL(b.location!);
  expect(to.origin + to.pathname).toBe("https://app.firma.example/based/");
  expect(to.searchParams.get("state")).toBe(ok.state);
  expect((await s.call("POST", "/company/v1/finish", "", { ticket: ok.ticket, code: to.searchParams.get("code") })).status).toBe(201);
  for (const bad of ["https://evil.example/", "https://app.firma.example/other", "https://app.firma.example.evil.example/based/", "javascript:alert(1)", "tauri://localhost/"]) {
    const flow = await s.begin({ return: bad });
    expect((await s.browser(flow.url)).status, bad).toBe(200);
  }
});

it("keeps the client secret sealed on disk", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-company-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const s = await setup({ db: join(dir, "based.sqlite") });
  expect((await s.signIn()).status).toBe(201);
  expect(readFileSync(join(dir, "based.sqlite")).includes(s.idp.clientSecret)).toBe(false);
  try { expect(readFileSync(join(dir, "based.sqlite-wal")).includes(s.idp.clientSecret)).toBe(false); } catch (e) { if ((e as { code?: string }).code !== "ENOENT") throw e; }
});

it.each(["owner", "member"] as const)("does not connect an account after the %s was signed out", async (who) => {
  const t = await setup({ config: { autoJoin: false } });
  const password = who === "owner" ? PASSWORD : "another long passphrase";
  const token = who === "owner" ? t.owner : (await t.call("POST", "/members/v1/join", "", { code: await t.invite("lena@firma.example"), password })).json.token as string;
  const s = (await t.call("POST", "/company/v1/connect", token, { current: password })).json as { url: string; ticket: string };
  const b = await t.browser(s.url);
  await t.call("POST", who === "owner" ? "/account/v1/logout" : "/members/v1/me/logout", token);
  expect((await t.call("POST", "/company/v1/finish", "", { ticket: s.ticket, code: b.code })).status).toBe(409);
  // Nichts verbunden: der Firmen-Login führt weiter zu keinem Konto.
  expect((await t.signIn()).status).toBe(who === "owner" ? 403 : 409);
});

it("keeps a sign-in that has begun when other addresses fill the list", async () => {
  const t = await setup();
  const from = async (address: string) => { const r = await fetch(t.url + "/company/v1/start", { method: "POST", headers: { "X-Forwarded-For": address }, body: "{}" }); return { status: r.status, json: (await r.json()) as { url: string; ticket: string } }; };
  const mine = await from("198.51.100.1");
  for (let a = 0; a < 51; a++) await Promise.all(Array.from({ length: 20 }, () => from(`203.0.113.${a}`)));
  expect((await from("198.51.100.2")).status).toBe(201);
  const b = await t.browser(mine.json.url);
  expect((await t.call("POST", "/company/v1/finish", "", { ticket: mine.json.ticket, code: b.code })).status).toBe(201);
});

const COMPANY = { issuer: "https://login.example.org", clientID: "c", label: "Firma", domains: [], autoJoin: false, sessionDays: 30 };
const metadata = JSON.stringify({ issuer: COMPANY.issuer, authorization_endpoint: "https://login.example.org/a", token_endpoint: "https://login.example.org/t", jwks_uri: "https://login.example.org/k" });

it("a slow save never brings back a login that was removed or replaced in the meantime", async () => {
  const db = openNodeDatabase(":memory:");
  closers.push(() => db.close());
  const company = new CompanyLogin(db, new SignInVault(), { fetch: async () => new Response(metadata) });
  (await company.prepare(COMPANY, "secret"))();
  const slow = await company.prepare({ ...COMPANY, label: "Old" }, undefined);
  company.removeConfig();
  expect(slow).toThrow(/changed in the meantime/);
  expect(company.config()).toBeUndefined();
  const a = await company.prepare({ ...COMPANY, label: "A" }, "s"), b = await company.prepare({ ...COMPANY, label: "B" }, "s");
  b();
  expect(a).toThrow(/changed in the meantime/);
  expect(company.config()?.label).toBe("B");
});

it("stops reading an answer that is too long, whatever it says about its length", async () => {
  const db = openNodeDatabase(":memory:");
  closers.push(() => db.close());
  let sent = 0, closed = false;
  const endless = () => new Response(new ReadableStream<Uint8Array>({
    pull(c) { if (sent > 64 << 20) return c.close(); sent += 65_536; c.enqueue(Buffer.from("ü".repeat(32_768))); },
    cancel() { closed = true; },
  }));
  const company = new CompanyLogin(db, new SignInVault(), { fetch: async () => endless() });
  await expect(company.metadata(COMPANY.issuer)).rejects.toThrow("Could not reach the company login");
  expect(closed).toBe(true);
  expect(sent).toBeLessThan(2 << 20);
});
