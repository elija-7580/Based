// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, it } from "vitest";
import { claimOnServer } from "./runClaims.js";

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
