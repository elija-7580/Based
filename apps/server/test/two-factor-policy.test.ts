// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Zweiter Faktor als Pflicht für alle Mitglieder (two-factor-policy.ts).
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TWO_FACTOR_GRACE_MS } from "../src/two-factor-policy.js";
import { totp } from "../src/two-factor.js";
import { TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));
vi.setConfig({ testTimeout: 30_000 });

const OWNER = "owner@example.org", PASSWORD = "correct horse battery", DAY = 86_400_000;
const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });
const unbase32 = (s: string) => Buffer.from([...s].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("").match(/.{8}/g)!.map((b) => parseInt(b, 2)));

async function setup() {
  const clock = { t: 1_800_000_000_000 };
  const app = createApp({ token: TOKEN, log: silentLogger, compactEvery: false, scheduleEvery: false, db: ":memory:", nowMillis: () => clock.t });
  const { url } = await app.listen(0, "127.0.0.1");
  closers.push(() => app.close());
  const call = async (method: string, path: string, token = "", data?: unknown) => {
    const r = await fetch(url + path, { method, headers: token ? { authorization: "Bearer " + token } : {}, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Antworten vieler Routen, im Test frei gelesen
    return { status: r.status, json: (await r.json().catch(() => undefined)) as any };
  };
  /** Jeder Code gilt einmal: die Uhr geht mit. */
  const code = (secret: string) => { clock.t += 30_000; return totp(unbase32(secret), Math.floor(clock.t / 30_000)); };
  const enable = async (token: string) => {
    const { secret } = (await call("POST", "/two-factor/v1/start", token, { current: PASSWORD })).json as { secret: string };
    expect((await call("POST", "/two-factor/v1/confirm", token, { code: code(secret) })).status).toBe(200);
    return secret;
  };
  await call("POST", "/account/v1/setup", TOKEN, { login: OWNER, password: PASSWORD });
  const login = (who: string, secondFactor?: string, password = PASSWORD) => call("POST", "/account/v1/login", "", { login: who, password, secondFactor });
  const owner = (await login(OWNER)).json.token as string;
  const join = async (who: string, role = "member") => (await call("POST", "/members/v1/join", "", { code: (await call("POST", "/members/v1/invites", owner, { login: who, role })).json.code, password: PASSWORD })).json.token as string;
  const alive = async (t: string) => (await call("GET", "/members/v1/me", t)).status === 200;
  return { call, clock, code, enable, login, owner, join, alive };
}

it("only the owner or an admin who uses it themselves can require it, with password and code", async () => {
  const s = await setup();
  const ada = await s.join("ada@example.org", "admin"), lena = await s.join("lena@example.org");
  const ask = (token: string, extra: object = {}) => s.call("POST", "/two-factor/v1/policy", token, { required: true, current: PASSWORD, ...extra });
  for (const t of [TOKEN, s.owner, ada]) expect((await ask(t)).status, "ohne eigenen zweiten Faktor").toBe(409);
  const secret = await s.enable(ada);
  expect((await ask(lena)).status).toBe(403);
  expect((await s.call("GET", "/two-factor/v1/policy", lena)).status).toBe(403);
  expect((await ask(ada)).json).toMatchObject({ secondFactor: true });
  expect((await ask(ada, { current: "wrong password!", secondFactor: s.code(secret) })).status).toBe(401);
  expect((await s.call("GET", "/two-factor/v1/policy", ada)).json).toMatchObject({ required: false, ownEnabled: true, days: 14, missing: 1 });
  expect((await ask(ada, { secondFactor: s.code(secret) })).json).toMatchObject({ required: true, by: "ada@example.org", missing: 1 });
  expect((await s.call("GET", "/two-factor/v1", lena)).json).toMatchObject({ enabled: false, required: true, deadline: expect.any(Number) });
  // Pflicht heißt: niemand schaltet ihn für sich aus; eine Absage verbraucht keinen Code.
  const code = s.code(secret);
  expect((await s.call("POST", "/two-factor/v1/off", ada, { current: PASSWORD, secondFactor: code })).status).toBe(409);
  expect((await s.call("POST", "/two-factor/v1/policy", ada, { required: false, current: PASSWORD, secondFactor: code })).json).toMatchObject({ required: false });
  expect((await s.call("GET", "/two-factor/v1", lena)).json).not.toHaveProperty("required");
  const log = (await s.call("GET", "/audit/v1", s.owner)).json.entries as { action: string; actor: { label: string } }[];
  expect(log.filter((e) => e.action === "two_factor_policy_changed").map((e) => e.actor.label)).toEqual(["ada@example.org", "ada@example.org"]);
});

it("gives everyone 14 days, then signs them out and sets it up at the next sign-in", async () => {
  const s = await setup();
  const ownerSecret = await s.enable(s.owner);
  const require = (required = true) => s.call("POST", "/two-factor/v1/policy", s.owner, { required, current: PASSWORD, secondFactor: s.code(ownerSecret) });
  const lena = await s.join("lena@example.org"), ada = await s.join("ada@example.org", "admin");
  const since = (await require()).json.since as number;
  expect((await s.call("GET", "/two-factor/v1", lena)).json.deadline).toBe(since + TWO_FACTOR_GRACE_MS);
  expect((await s.call("GET", "/members/v1", s.owner)).json.members[0]).toMatchObject({ twoFactor: false, twoFactorDue: since + TWO_FACTOR_GRACE_MS });

  s.clock.t = since + TWO_FACTOR_GRACE_MS - 5 * 60_000;
  const paul = await s.join("paul@example.org");
  await require();
  expect([await s.alive(lena), await s.alive(ada)]).toEqual([true, true]);
  expect((await s.login("lena@example.org")).status).toBe(201);

  s.clock.t = since + TWO_FACTOR_GRACE_MS;
  await require();
  expect([await s.alive(lena), await s.alive(ada), await s.alive(paul)], "Paul kam später und hat eigene 14 Tage").toEqual([false, false, true]);

  // Erst das richtige Passwort bringt den Schlüssel.
  const wrong = await s.login("lena@example.org", undefined, "wrong password!");
  expect([wrong.status, wrong.json.setUpTwoFactor]).toEqual([401, undefined]);
  const asked = await s.login("lena@example.org");
  expect(asked.status).toBe(403);
  expect(asked.json.token).toBeUndefined();
  const { ticket, secret } = asked.json.setUpTwoFactor as { ticket: string; secret: string };
  expect((await s.call("POST", "/two-factor/v1/enroll", "", { ticket: "bdf_x", code: s.code(secret) })).status).toBe(410);
  expect((await s.call("POST", "/two-factor/v1/enroll", "", { ticket, code: "12" })).status).toBe(400);
  const done = await s.call("POST", "/two-factor/v1/enroll", "", { ticket, code: s.code(secret) });
  expect(done.json.recoveryCodes).toHaveLength(8);
  expect((await s.call("POST", "/two-factor/v1/enroll", "", { ticket, code: s.code(secret) })).status).toBe(410);
  // Der Pass gilt einmal und nur für dieses Konto, nie ohne Passwort.
  const pass = done.json.pass as string;
  expect((await s.login(OWNER, pass)).status).toBe(401);
  expect((await s.login("lena@example.org", pass, "wrong password!")).status).toBe(401);
  const back = await s.login("lena@example.org", pass);
  expect(back.status).toBe(201);
  expect((await s.login("lena@example.org", pass)).status).toBe(401);
  expect((await s.login("lena@example.org", s.code(secret))).status).toBe(201);
  await require();
  expect(await s.alive(back.json.token)).toBe(true);

  // Ein Admin kommt mit einem Rücksetz-Code auch nicht daran vorbei.
  const id = ((await s.call("GET", "/members/v1", s.owner)).json.members as { id: string; login: string }[]).find((m) => m.login === "ada@example.org")!.id;
  const reset = (await s.call("POST", `/members/v1/accounts/${id}/reset`, s.owner)).json.code as string;
  const joined = (secondFactor?: string) => s.call("POST", "/members/v1/join", "", { code: reset, password: "a brand new password", secondFactor });
  const setUp = (await joined()).json.setUpTwoFactor as { ticket: string; secret: string };
  const enrolled = (await s.call("POST", "/two-factor/v1/enroll", "", { ticket: setUp.ticket, code: s.code(setUp.secret) })).json.pass as string;
  expect((await joined(enrolled)).json).toMatchObject({ role: "admin" });
  const log = (await s.call("GET", "/audit/v1", s.owner)).json.entries as { action: string }[];
  expect(log.map((e) => e.action)).toEqual(expect.arrayContaining(["two_factor_policy_changed", "two_factor_sign_out", "two_factor_enabled"]));
});

it("never locks out the owner", async () => {
  const s = await setup();
  const ada = await s.join("ada@example.org", "admin"), secret = await s.enable(ada);
  const require = () => s.call("POST", "/two-factor/v1/policy", ada, { required: true, current: PASSWORD, secondFactor: s.code(secret) });
  await require();
  s.clock.t += 30 * DAY;
  await require();
  expect((await s.call("GET", "/two-factor/v1", s.owner)).json).toEqual({ available: true, enabled: false, required: true });
  expect((await s.login(OWNER)).status).toBe(201);
});
