// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { base32, CODE_FAILURE_LIMIT, CODE_FAILURE_WINDOW_MS, totp, TWO_FACTOR_SETUP_MS } from "../src/two-factor.js";
import { TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

// Jede Anmeldung prüft ein echtes Passwort (scrypt, absichtlich langsam): auf einem ausgelasteten Rechner reichen 5 s nicht.
vi.setConfig({ testTimeout: 30_000 });

const OWNER = "owner@example.org", MEMBER = "lena@example.org";
const PASSWORD = "correct horse battery";
const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

const unbase32 = (s: string) => {
  const bits = [...s].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
};

async function server(db = ":memory:") {
  const clock = { t: 1_800_000_000_000 };
  const app = createApp({ token: TOKEN, log: silentLogger, compactEvery: false, scheduleEvery: false, db, nowMillis: () => clock.t });
  const { url } = await app.listen(0, "127.0.0.1");
  let closed = false;
  const close = async () => { if (!closed) { closed = true; await app.close(); } };
  closers.push(close);
  // Verschiedene Absender, damit die Sperre je Adresse nicht mitspielt, wo es um die je Konto geht.
  const call = async (method: string, path: string, token: string, data?: unknown, from?: string) => {
    const r = await fetch(url + path, { method, headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(from ? { "x-forwarded-for": from } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const text = await r.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Antworten vieler Routen, im Test frei gelesen
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: r.status, json, text, headers: r.headers };
  };
  const code = (secret: string, steps = 0) => totp(unbase32(secret), Math.floor(clock.t / 30_000) + steps);
  /** Der `n`-te sicher falsche Code. Einer von einem fernen Zeitschritt stimmt bei zufälligem Schlüssel selten, aber doch mit dem gültigen überein. */
  const wrong = (secret: string, n: number) => {
    const valid = new Set([-2, -1, 0, 1, 2].map((steps) => code(secret, steps)));
    return Array.from({ length: n + 1 + valid.size }, (_, i) => String(i).padStart(6, "0")).filter((c) => !valid.has(c))[n]!;
  };
  const enable = async (token: string) => {
    const { secret } = (await call("POST", "/two-factor/v1/start", token, { current: PASSWORD })).json as { secret: string };
    const done = await call("POST", "/two-factor/v1/confirm", token, { code: code(secret) });
    clock.t += 30_000;
    return { secret, recovery: done.json.recoveryCodes as string[] };
  };
  const login = (extra: Record<string, unknown> = {}, who = OWNER, from?: string) => call("POST", "/account/v1/login", "", { login: who, password: PASSWORD, ...extra }, from);
  const owner = async () => {
    await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
    return (await login()).json.token as string;
  };
  const join = async (login: string, role: "admin" | "member") => {
    const invite = (await call("POST", "/members/v1/invites", TOKEN, { login, role })).json.code as string;
    return (await call("POST", "/members/v1/join", "", { code: invite, password: PASSWORD })).json.token as string;
  };
  return { app, url, clock, call, code, wrong, enable, login, owner, join, close };
}

it("computes the codes of RFC 6238 and base32", () => {
  const secret = Buffer.from("12345678901234567890");
  for (const [t, expected] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]] as const) {
    expect(totp(secret, Math.floor(t / 30))).toBe(expected);
  }
  expect(base32(secret)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  expect(base32(Buffer.from("fo"))).toBe("MZXQ");
});

it("a server where nobody turns it on signs in as before and writes no key file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-2fa-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const s = await server(join(dir, "based.sqlite"));
  const token = await s.owner();
  expect(token).toMatch(/^bdo_/);
  expect((await s.call("GET", "/two-factor/v1", token)).json).toEqual({ available: true, enabled: false });
  expect((await s.call("POST", "/account/v1/password", token, { current: PASSWORD, password: PASSWORD + "2" })).status).toBe(200);
  expect(existsSync(join(dir, "based.signin.key"))).toBe(false);
  expect((await s.call("GET", "/server/info", token)).json.capabilities).toMatchObject({ account: 1, twoFactor: 1, companySignIn: 1 });
});

it("asks for a code after the password, takes each code once, and survives a restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-2fa-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, "based.sqlite");
  const s = await server(db);
  const token = await s.owner();
  expect((await s.call("POST", "/two-factor/v1/start", token, { current: "wrong password!" })).status).toBe(401);
  const started = await s.call("POST", "/two-factor/v1/start", token, { current: PASSWORD });
  expect(started.json.uri).toBe(`otpauth://totp/Based%3Aowner%40example.org?secret=${started.json.secret}&issuer=Based&algorithm=SHA1&digits=6&period=30`);
  // Begonnen ist nicht eingeschaltet.
  expect((await s.login()).status).toBe(201);
  expect((await s.call("POST", "/two-factor/v1/confirm", token, { code: "000000" })).status).toBe(400);
  const { secret, recovery } = await s.enable(token);
  expect(recovery).toHaveLength(8);
  expect(statSync(join(dir, "based.signin.key")).mode & 0o777).toBe(0o600);

  const asked = await s.login();
  expect(asked).toMatchObject({ status: 401, json: { secondFactor: true } });
  expect(asked.json.token).toBeUndefined();
  // Falsches Passwort verrät nicht, dass es einen zweiten Faktor gibt.
  expect((await s.login({ password: "wrong password!", secondFactor: s.code(secret) })).json).toEqual({ error: "Wrong email or password" });
  const good = s.code(secret);
  // Zwei Bestätigungen desselben Dialogs dürfen nur ein Gerät anmelden.
  const confirmations = await Promise.all([s.login({ secondFactor: good }), s.login({ secondFactor: good })]);
  expect(confirmations.map((r) => r.status).sort()).toEqual([201, 401]);
  expect((await s.login({ secondFactor: good })).status).toBe(401);
  expect((await s.login({ secondFactor: s.code(secret, 5) })).status).toBe(401);
  // Angemeldete Geräte arbeiten weiter.
  expect((await s.call("GET", "/devices", token)).status).toBe(200);
  // Geheimnis und Codes stehen nicht lesbar in der Datei.
  await s.close();
  const again = await server(db);
  again.clock.t = s.clock.t;
  expect((await again.login({ secondFactor: good })).status).toBe(401);
  again.clock.t += 60_000;
  expect((await again.login()).json.secondFactor).toBe(true);
  expect((await again.login({ secondFactor: again.code(secret) })).status).toBe(201);
  const file = readFileSync(db);
  for (const plain of [unbase32(secret).toString("base64"), secret, recovery[1]!]) expect(file.includes(plain)).toBe(false);
  await again.close();
  // Schlüssel weg (Wiederherstellung ohne Datei): kein App-Code gilt, ein Wiederherstellungs-Code schon.
  rmSync(join(dir, "based.signin.key"));
  const restored = await server(db);
  restored.clock.t = s.clock.t + 120_000;
  expect((await restored.login({ secondFactor: restored.code(secret) })).status).toBe(401);
  expect((await restored.login({ secondFactor: recovery[0] })).status).toBe(201);
  expect((await restored.login({ secondFactor: recovery[0] })).status).toBe(401);
});

it("a setup expires, and turning it off needs password and code", async () => {
  const s = await server();
  const token = await s.owner();
  const { secret } = (await s.call("POST", "/two-factor/v1/start", token, { current: PASSWORD })).json;
  s.clock.t += TWO_FACTOR_SETUP_MS + 1;
  expect((await s.call("POST", "/two-factor/v1/confirm", token, { code: s.code(secret) })).status).toBe(410);
  const on = await s.enable(token);
  for (const path of ["/two-factor/v1/off", "/two-factor/v1/start", "/two-factor/v1/codes", "/account/v1/recovery-codes"]) {
    expect((await s.call("POST", path, token, { current: PASSWORD })).json, path).toMatchObject({ secondFactor: true });
  }
  expect((await s.call("POST", "/account/v1/password", token, { current: PASSWORD, password: PASSWORD + "2" })).json).toMatchObject({ secondFactor: true });
  expect((await s.call("POST", "/account/v1/token-access", token, { current: PASSWORD, remote: false })).json).toMatchObject({ secondFactor: true });
  expect((await s.call("POST", "/two-factor/v1/off", token, { current: PASSWORD, secondFactor: s.code(on.secret) })).status).toBe(200);
  expect((await s.login()).status).toBe(201);
});

it("wrong codes lock app codes for an hour, a recovery code still works", async () => {
  const s = await server();
  const { secret, recovery } = await s.enable(await s.owner());
  // Von vielen Adressen aus: die Grenze hängt am Konto.
  for (let i = 0; i < CODE_FAILURE_LIMIT; i++) expect((await s.login({ secondFactor: s.wrong(secret, i) }, OWNER, `203.0.113.${i}`)).status).toBe(401);
  s.clock.t += 30_000;
  expect((await s.login({ secondFactor: s.code(secret) }, OWNER, "198.51.100.1")).status).toBe(429);
  expect((await s.login({ secondFactor: recovery[0] }, OWNER, "198.51.100.2")).status).toBe(201);
  for (let i = 0; i < CODE_FAILURE_LIMIT; i++) await s.login({ secondFactor: s.wrong(secret, 20 + i) }, OWNER, `203.0.113.${50 + i}`);
  expect((await s.login({ secondFactor: s.code(secret) }, OWNER, "198.51.100.3")).status).toBe(429);
  s.clock.t += CODE_FAILURE_WINDOW_MS;
  expect((await s.login({ secondFactor: s.code(secret) }, OWNER, "198.51.100.4")).status).toBe(201);
});

it("recovering the owner account needs two different proofs", async () => {
  const s = await server();
  const { secret, recovery } = await s.enable(await s.owner());
  const recover = (extra: Record<string, unknown>) => s.call("POST", "/account/v1/recover", "", { login: OWNER, code: recovery[0], password: PASSWORD + "3", ...extra });
  expect((await recover({})).json).toMatchObject({ secondFactor: true });
  expect((await recover({ secondFactor: recovery[0] })).json).toMatchObject({ secondFactor: true });
  // Der Code ist bis hierhin nicht verbraucht.
  expect((await recover({ secondFactor: s.code(secret) })).status).toBe(201);
  expect((await recover({ secondFactor: recovery[1] })).status).toBe(401);
});

it("members and admins have their own second factor, only the owner can remove it", async () => {
  const s = await server();
  const owner = await s.owner();
  const lena = await s.join(MEMBER, "member"), ada = await s.join("ada@example.org", "admin");
  const { secret, recovery } = await s.enable(lena);
  expect((await s.login({}, MEMBER)).json).toMatchObject({ secondFactor: true });
  expect((await s.login({}, "ada@example.org")).status).toBe(201);
  expect((await s.login({ secondFactor: s.code(secret) }, MEMBER)).json).toMatchObject({ role: "member" });
  expect((await s.login({ secondFactor: recovery[0] }, MEMBER)).status).toBe(201);
  expect((await s.call("GET", "/two-factor/v1", lena)).json).toEqual({ available: true, enabled: true, recoveryCodes: 7 });
  const id = (await s.call("GET", "/members/v1", owner)).json.members.find((m: { login: string }) => m.login === MEMBER);
  expect(id).toMatchObject({ twoFactor: true, companySignIn: false });

  // Rücksetz-Code allein reicht nicht und bleibt gültig.
  const reset = (await s.call("POST", `/members/v1/accounts/${id.id}/reset`, owner, {})).json.code;
  expect((await s.call("POST", "/members/v1/join", "", { code: reset, password: PASSWORD + "9" })).json).toMatchObject({ secondFactor: true });
  for (const by of [ada, lena]) expect((await s.call("POST", `/members/v1/accounts/${id.id}/two-factor/remove`, by, {})).status).toBe(403);
  expect((await s.call("POST", `/members/v1/accounts/${id.id}/two-factor/remove`, owner, {})).status).toBe(200);
  expect((await s.call("POST", "/members/v1/join", "", { code: reset, password: PASSWORD + "9" })).status).toBe(201);
  const log = (await s.call("GET", "/audit/v1", owner)).text;
  for (const action of ["two_factor_enabled", "member_two_factor_removed"]) expect(log).toContain(action);
  expect(log).not.toContain(secret);
});

it("a guest with a link or an unknown caller gets nothing", async () => {
  const s = await server();
  await s.owner();
  expect((await s.call("GET", "/two-factor/v1", "")).status).toBe(401);
  const paired = (await s.call("POST", "/devices", TOKEN, { name: "Phone" })).json.token as string;
  expect((await s.call("GET", "/two-factor/v1", paired)).json).toEqual({ available: false, enabled: false });
  expect((await s.call("POST", "/two-factor/v1/start", paired, { current: PASSWORD })).status).toBe(403);
});

it("connecting an AI app asks for the code on a second page", async () => {
  const s = await server();
  const { secret } = await s.enable(await s.owner());
  const client = (await s.call("POST", "/oauth/register", "", { client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] })).json.client_id as string;
  const base = { client_id: client, redirect_uri: "https://claude.ai/api/mcp/auth_callback", response_type: "code", code_challenge: "a".repeat(43), code_challenge_method: "S256", state: "x", decision: "allow" };
  const post = async (extra: Record<string, string>) => {
    const r = await fetch(s.url + "/oauth/authorize", { method: "POST", redirect: "manual", body: new URLSearchParams({ ...base, ...extra }) });
    return { status: r.status, text: await r.text(), location: r.headers.get("location") };
  };
  const first = await post({ login: OWNER, password: PASSWORD });
  expect(first).toMatchObject({ status: 200, location: null });
  expect(first.text).toContain("Enter your code");
  expect(first.text).not.toContain(PASSWORD);
  const step = /name="step" value="([^"]+)"/.exec(first.text)![1]!;
  expect((await post({ step, code: "000000" })).location).toBeNull();
  expect((await post({ step, code: s.code(secret), code_challenge: "b".repeat(43) })).location).toBeNull();
  expect((await post({ step: "made-up", code: s.code(secret) })).location).toBeNull();
  const done = await post({ step, code: s.code(secret) });
  expect(done.status).toBe(302);
  expect(done.location).toMatch(/^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?code=/);
  s.clock.t += 30_000;
  expect((await post({ step, code: s.code(secret) })).location).toBeNull();
});

it("the rules for all agents need the owner's code too", async () => {
  const { call, code, enable, owner } = await server();
  const token = await owner();
  const set = (mail: "ask" | "deny", extra: Record<string, unknown> = {}, as = token) => call("POST", "/agents/v1/policy", as, { policy: { groups: { mail } }, current: PASSWORD, ...extra });
  expect((await set("ask")).status).toBe(200);
  const { secret, recovery } = await enable(token);
  for (const as of [token, TOKEN]) {
    const refused = await set("deny", {}, as);
    expect(refused.status).toBe(401);
    expect(refused.json.secondFactor).toBe(true);
  }
  // Ein falsches Passwort verrät nicht, dass ein Code fehlt.
  expect((await set("deny", { current: "wrong password!" })).json.secondFactor).toBeUndefined();
  expect((await set("deny", { secondFactor: "000000" })).status).toBe(401);
  expect((await call("GET", "/agents/v1/policy", token)).json.policy.groups).toEqual({ mail: "ask" });
  const once = code(secret);
  expect((await set("deny", { secondFactor: once })).json.policy.groups).toEqual({ mail: "deny" });
  expect((await set("ask", { secondFactor: once })).status).toBe(401);
  expect((await set("ask", { secondFactor: recovery[0] })).status).toBe(200);
});

it("a new password that is refused uses up no recovery code", async () => {
  const s = await server();
  const owner = await s.owner(), lena = await s.join(MEMBER, "member");
  for (const [token, path] of [[owner, "/account/v1/password"], [lena, "/members/v1/me/password"]] as const) {
    const { recovery } = await s.enable(token);
    const change = (password: string) => s.call("POST", path, token, { current: PASSWORD, password, secondFactor: recovery[0] });
    expect((await change("short")).status, path).toBe(400);
    expect((await change("a new long password")).status, path).toBe(200);
  }
});

it("old recovery codes stay valid until the device has the new ones", async () => {
  const s = await server();
  const owner = await s.owner(), lena = await s.join(MEMBER, "member");
  for (const [token, path, who] of [[owner, "/account/v1/recovery-codes", OWNER], [lena, "/two-factor/v1/codes", MEMBER]] as const) {
    const { recovery, secret } = await s.enable(token);
    const make = async (extra: object = { keepUntilReceived: true }) => { s.clock.t += 30_000; return (await s.call("POST", path, token, { current: PASSWORD, secondFactor: s.code(secret), ...extra })).json as { recoveryCodes: string[]; batch?: string }; };
    const works = async (code: string) => (await s.login({ secondFactor: code }, who)).status === 201;
    const lost = await make(); // diese Antwort kam nie an
    expect(await works(recovery[0]!), who).toBe(true);
    const fresh = await make();
    expect((await s.call("POST", "/two-factor/v1/codes/received", token, { batch: lost.batch })).status).toBe(409);
    expect(await works(lost.recoveryCodes[0]!), who).toBe(false);
    expect((await s.call("POST", "/two-factor/v1/codes/received", token, { batch: fresh.batch })).status).toBe(200);
    expect((await s.call("GET", "/two-factor/v1", token)).json.recoveryCodes).toBe(8);
    expect(await works(recovery[1]!), who).toBe(false);
    expect(await works(fresh.recoveryCodes[0]!), who).toBe(true);
    // Wer einen neuen Code benutzt, hat sie; und ältere Apps fragen nicht nach einer Bestätigung.
    const used = await make();
    expect(await works(used.recoveryCodes[0]!), who).toBe(true);
    expect(await works(fresh.recoveryCodes[1]!), who).toBe(false);
    const plain = await make({});
    expect(plain.batch).toBeUndefined();
    expect(await works(used.recoveryCodes[1]!), who).toBe(false);
  }
  expect((await s.call("POST", "/two-factor/v1/codes/received", "", { batch: "x" })).status).toBe(401);
});

it("a recovery that cannot be saved as a whole changes nothing", async () => {
  const s = await server(), db = s.app.sync.persistence.db;
  const { recoveryCodes } = (await s.call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD })).json as { recoveryCodes: string[] };
  const token = (await s.login()).json.token as string;
  const recover = () => s.call("POST", "/account/v1/recover", "", { login: OWNER, code: recoveryCodes[0], password: "a new long password" });
  db.exec("CREATE TRIGGER full BEFORE INSERT ON owner_devices BEGIN SELECT RAISE(ABORT, 'full'); END");
  expect((await recover()).status).toBe(500);
  expect((await s.call("GET", "/account/v1", token)).status).toBe(200);
  db.exec("DROP TRIGGER full");
  expect((await s.login()).status).toBe(201);
  expect((await recover()).status).toBe(201);
  expect((await s.login()).status).toBe(401);
});
