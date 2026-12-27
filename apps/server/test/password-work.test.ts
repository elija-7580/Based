// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { derive, PasswordWork, WAITING_LIMIT } from "../src/password-work.js";
import { post, startApp, TOKEN } from "./helpers.js";

const small = { N: 1 << 10, r: 8, p: 1 };

it("gives the same result as the direct calculation", async () => {
  const input = { password: "correct horse", salt: randomBytes(16), cost: small };
  const direct = derive(input.password, input.salt, input.cost);
  expect(await new PasswordWork().prepare(input, false)).toBeUndefined();
  expect(derive(input.password, input.salt, input.cost).equals(direct)).toBe(true);
  expect(derive("another password", input.salt, input.cost).equals(direct)).toBe(false);
});

it("limits how many strangers wait and serves known devices first", async () => {
  const work = new PasswordWork(), order: string[] = [];
  const input = (password: string) => ({ password, salt: Buffer.alloc(16), cost: small });
  // Gefragt wird beim Drankommen: Wer zuerst fertig ist, hängt dagegen von den Threads des Rechners ab.
  const turn = (who: string) => () => { order.push(who); return true; };
  const strangers = Array.from({ length: WAITING_LIMIT + 10 }, (_, i) => work.prepare(input(`s${i}`), false, turn("stranger")).then((r) => r?.status));
  const known = work.prepare(input("owner"), true, turn("known")).then((r) => r?.status);
  expect(await known).toBeUndefined();
  const refused = (await Promise.all(strangers)).filter((s) => s === 429);
  expect(refused).toHaveLength(8); // zwei rechnen, 50 warten
  expect(order.indexOf("known")).toBe(2); // gleich nach den zweien, die schon rechnen
  expect(await work.prepare(input("later"), false)).toBeUndefined();
});

it("counts attempts that arrive together, and keeps answering meanwhile", async () => {
  const app = await startApp();
  try {
    const login = "owner@example.org";
    const headers = { Authorization: `Bearer ${TOKEN}` };
    expect((await post(app.url + "/account/v1/setup", { login, password: "correct horse battery" }, headers)).status).toBe(201);
    let on = true, answers = 0;
    const health = (async () => { while (on) { await fetch(app.url + "/health"); answers++; } })();
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => post(app.url + "/account/v1/login", { login, password: `wrong password ${i}` }, { "X-Forwarded-For": `198.51.100.${i + 1}` })));
    on = false;
    await health;
    expect(all.filter((r) => r.status === 401)).toHaveLength(30);
    expect(all.filter((r) => r.status === 429)).toHaveLength(10);
    expect(answers).toBeGreaterThan(20);
  } finally { await app.close(); }
}, 30_000);

it("skips waiting work that is no longer needed or already done", async () => {
  const work = new PasswordWork();
  const input = (password: string) => ({ password, salt: Buffer.alloc(16, 7), cost: small });
  let left = 5;
  await Promise.all(Array.from({ length: 40 }, (_, i) => work.prepare(input(`first ${i}`), true, () => left-- > 0)));
  expect(work.calculated).toBe(5);
  expect(await work.prepare(input("first 0"), true)).toBeUndefined();
  expect(work.calculated).toBe(5);
  expect(await work.prepare(input("other"), false)).toBeUndefined();
  expect(work.calculated).toBe(6);
});
