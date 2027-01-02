// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { from } from "@based/brain";
import { expect, it } from "vitest";
import { claimOnServer, othersOnServer, readsOnServer } from "./runClaims.js";

const server = () => ({ url: "https://s/", token: "t" });
const reply = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

it("ohne Server und bei einem älteren beginnt das Gerät selbst; ohne Zusage wartet es", async () => {
  expect(await claimOnServer(() => undefined, reply(500))("r", "0.0", "a")).toBe(true);
  expect(await claimOnServer(server, reply(404))("r", "0.0", "a")).toBe(true);
  expect(await claimOnServer(server, reply(200, { granted: true }))("r", "0.0", "a")).toBe(true);
  expect(await claimOnServer(server, reply(200, { granted: false }))("r", "0.0", "a")).toBe(false);
  expect(await claimOnServer(server, reply(200, { granted: false, uncertain: true }))("r", "0.0 0 c", "a")).toBe("uncertain");
  for (const status of [401, 429, 500, 502]) expect(await claimOnServer(server, reply(status))("r", "0.0", "a")).toBe(false);
  expect(await claimOnServer(server, (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch)("r", "0.0", "a")).toBe(false);
  expect(await claimOnServer(server, (async () => new Response("<html>")) as unknown as typeof fetch)("r", "0.0", "a")).toBe(false);
});

it("schickt Lauf, Versuch und Kennung", async () => {
  const seen: unknown[] = [];
  await claimOnServer(server, (async (url: string, init: RequestInit) => { seen.push(url, JSON.parse(init.body as string)); return new Response("{}"); }) as unknown as typeof fetch)("r", "0.1", "a");
  expect(seen).toEqual(["https://s/agents/v1/runs/claim", { run: "r", attempt: "0.1", owner: "a" }]);
});

it("meldet, dass es persönliche Verbindungen weglassen kann, und erfährt, wann es das soll", async () => {
  const bodies: unknown[] = [], limits: unknown[] = [];
  const answers = [{ granted: true, personal: false, computes: true }, { granted: true, personal: false }, { granted: true }];
  const get = (async (_: string, init: RequestInit) => { bodies.push(JSON.parse(init.body as string)); return new Response(JSON.stringify(answers[bodies.length - 1])); }) as unknown as typeof fetch;
  const claim = claimOnServer(server, get, (run, rights) => { limits.push([run, rights]); });
  expect([await claim("r", "0.0", "a"), await claim("r", "1.0", "a"), await claim("r", "2.0", "a")]).toEqual([true, true, true]);
  expect(bodies[0]).toEqual({ run: "r", attempt: "0.0", owner: "a", limits: true });
  // Sagt ein Server nichts über Dateien und Befehle, fehlen sie vorsichtshalber auch.
  expect(limits).toEqual([["r", { personal: false, computes: true }], ["r", { personal: false, computes: false }], ["r", { personal: true, computes: true }]]);
});

it("fragt nach, solange der Server den neuen Lauf noch nicht kennt, und beginnt ihn nie ohne Auskunft", async () => {
  const limits: unknown[] = [], waits: number[] = [], unseen: unknown[] = [];
  const wait = async (ms: number) => { waits.push(ms); };
  const answering = (answers: unknown[]) => (async () => new Response(JSON.stringify(answers.length > 1 ? answers.shift() : answers[0]))) as unknown as typeof fetch;
  const claim = (answers: unknown[]) => claimOnServer(server, answering(answers), (run, rights) => { limits.push([run, rights]); }, wait, (run, step) => { unseen.push([run, step]); })("r", "0.0", "a");
  expect(await claim([{ granted: false, unknown: true }, { granted: false, unknown: true }, { granted: true, personal: false }])).toBe(true);
  expect(limits).toEqual([["r", { personal: false, computes: false }]]);
  expect(waits).toHaveLength(2);
  expect(unseen).toEqual([]);
  expect(await claim([{ granted: false, unknown: true }])).toBe(false);
  expect(waits).toHaveLength(6);
  expect(unseen).toEqual([["r", "0.0"]]);
});

it("fragt, was ein Lauf nicht zu lesen bekommt, und beginnt ihn nie ohne Antwort", async () => {
  const sent: unknown[] = [], waits: number[] = [], brief = from("a", "Text");
  const wait = async (ms: number) => { waits.push(ms); };
  const answering = (...answers: Response[]) => (async (url: string, init: RequestInit) => { sent.push([url, JSON.parse(init.body as string)]); return answers.shift() ?? new Response("", { status: 502 }); }) as unknown as typeof fetch;
  const ok = (body: unknown) => new Response(JSON.stringify(body));
  expect(await readsOnServer(server, answering(ok({ withheld: [true], personal: true })), wait)("r", brief, false)).toEqual({ withheld: [true], personal: true, computes: true });
  expect(await readsOnServer(server, answering(new Response("", { status: 502 }), ok({ withheld: [], personal: false, computes: true })), wait)("r", brief, true)).toEqual({ withheld: [], personal: false, computes: true });
  expect(sent[0]).toEqual(["https://s/agents/v1/runs/reads", { run: "r", pieces: brief.pieces }]);
  expect(sent[2]).toEqual(["https://s/agents/v1/runs/reads", { run: "r", pieces: brief.pieces, request: true }]);
  expect(waits).toHaveLength(1);
  await expect(readsOnServer(server, answering(ok({ withheld: "x" })), wait)("r", brief, false)).rejects.toThrow("Your server did not answer");
  await expect(readsOnServer(() => undefined, answering(), wait)("r", brief, false)).rejects.toThrow("Your server did not answer");
});

it("fragt den Server, ob eine Antwort Text von anderen enthält, und hält sie ohne Auskunft dafür", async () => {
  const sent: unknown[] = [];
  const ask = (answer: () => Response) => othersOnServer(server, (async (url: string, init: RequestInit) => { sent.push([url, JSON.parse(init.body as string)]); return answer(); }) as unknown as typeof fetch)("r", { id: "a" }, "Text");
  expect(await ask(() => new Response(JSON.stringify({ foreign: false })))).toBe(false);
  expect(sent).toEqual([["https://s/agents/v1/runs/reads", { run: "r", tool: { input: { id: "a" }, output: "Text" } }]]);
  expect(await ask(() => new Response(JSON.stringify({ foreign: true })))).toBe(true);
  expect(await ask(() => new Response("", { status: 502 }))).toBe(true);
  expect(await ask(() => { throw new Error("offline"); })).toBe(true);
  expect(await othersOnServer(() => undefined)("r", {}, "Text")).toBe(true);
});
