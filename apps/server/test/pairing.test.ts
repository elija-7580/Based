// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Neues Gerät verbinden: kurzer Code zum Tippen, Name vom Gerät, Zahl antippen, und was mit einem mitgelesenen Code passiert.
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { TOKEN } from "./helpers.js";

let now: number;
let app: ReturnType<typeof createApp>;
beforeEach(() => {
  now = 1_000_000;
  app = createApp({ nowMillis: () => now, token: TOKEN, log: silentLogger, compactEvery: false, db: ":memory:" });
});
afterEach(() => app.close());

async function call(path: string, data: unknown, token = "", method = "POST") {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(data ?? {}))]), { method, url: path, headers: { authorization: "Bearer " + token } });
  let status = 0, body = "";
  const res = Object.assign(new EventEmitter(), { setHeader() {}, writeHead(code: number) { status = code; }, end(value: Buffer) { body = value?.toString() ?? ""; } });
  await app.router.handle(req as unknown as IncomingMessage, res as unknown as ServerResponse);
  return { status, json: body ? JSON.parse(body) : undefined };
}
const start = async () => (await call("/pairing/start", { name: "New device" }, TOKEN)).json as { ticket: string; code: string };
const progress = async (ticket: string) => (await call("/pairing/status", { ticket }, TOKEN)).json;
const devices = async () => ((await call("/devices", undefined, TOKEN, "GET")).json.devices as { name: string }[]).map((d) => d.name);

it("pairs a device without a camera by its short code and names it after itself", async () => {
  const { ticket, code } = await start();
  expect(code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  const typed = " " + code.toLowerCase().replace("-", " ");
  const claim = await call("/pairing/claim", { code: typed, name: "Mac app\u202e\n" });
  expect(claim.status).toBe(200);
  const state = await progress(ticket);
  expect(state).toMatchObject({ state: "claimed", name: "Mac app" });
  expect(state.choices).toHaveLength(3);
  expect(state.choices).toContain(claim.json.code);
  expect(new Set(state.choices.map((c: string) => c.slice(0, 2))).size).toBe(3);
  // Dieselbe Reihenfolge bei jeder Abfrage, sonst springen die Knöpfe unter dem Finger.
  expect((await progress(ticket)).choices).toEqual(state.choices);
  expect((await call("/pairing/redeem", { receipt: claim.json.receipt })).status).toBe(202);
  expect((await call("/pairing/approve", { ticket, code: claim.json.code, picked: true }, TOKEN)).status).toBe(200);
  expect((await call("/pairing/redeem", { receipt: claim.json.receipt })).json.token).toMatch(/^bdo_/);
  expect(await devices()).toEqual(["Mac app"]);
  expect((await call("/pairing/claim", { code })).status).toBe(410);
});

it("a wrong number ends the pairing, so nobody gets in by guessing again", async () => {
  const { ticket } = await start();
  const claim = (await call("/pairing/claim", { ticket })).json;
  const { choices } = await progress(ticket);
  const wrong = choices.find((c: string) => c !== claim.code);
  expect((await call("/pairing/approve", { ticket, code: wrong, picked: true }, TOKEN)).status).toBe(409);
  expect((await call("/pairing/approve", { ticket, code: claim.code, picked: true }, TOKEN)).status).toBe(410);
  expect((await call("/pairing/redeem", { receipt: claim.receipt })).status).toBe(410);
  expect(await devices()).toEqual([]);
});

it.each([false, true])("a photographed code used by a second device lets neither in (already approved: %s)", async (approved) => {
  const { ticket, code } = await start();
  const first = (await call("/pairing/claim", { ticket })).json;
  if (approved) await call("/pairing/approve", { ticket, code: first.code, picked: true }, TOKEN);
  expect((await call("/pairing/claim", { code })).status).toBe(410);
  expect(await progress(ticket)).toEqual({ state: "reused" });
  expect((await call("/pairing/redeem", { receipt: first.receipt })).status).toBe(410);
  expect(await devices()).toEqual([]);
});

it("an old code is worthless, and a new one replaces it", async () => {
  const old = await start();
  const fresh = await start();
  expect((await call("/pairing/claim", { code: old.code })).status).toBe(410);
  expect((await call("/pairing/claim", { ticket: old.ticket })).status).toBe(410);
  now += 120_001;
  expect((await call("/pairing/claim", { code: fresh.code })).status).toBe(410);
});

it("guessing short codes runs into the lock", async () => {
  await start();
  const statuses = [];
  for (let i = 0; i < 12; i++) statuses.push((await call("/pairing/claim", { code: "AAAA-AA" + String(i + 20) })).status);
  expect(statuses.slice(0, 10).every((s) => s === 410)).toBe(true);
  expect(statuses.at(-1)).toBe(429);
});

it("a lost answer does not leave an unknown device: the same receipt replaces the unused key once", async () => {
  const { ticket } = await start();
  const claim = (await call("/pairing/claim", { ticket, name: "Phone" })).json;
  await call("/pairing/approve", { ticket, code: claim.code, picked: true }, TOKEN);
  const lost = (await call("/pairing/redeem", { receipt: claim.receipt })).json.token;
  const again = await call("/pairing/redeem", { receipt: claim.receipt });
  expect(again.status).toBe(201);
  expect(again.json.token).not.toBe(lost);
  expect(await devices()).toEqual(["Phone"]);
  expect((await call("/sync/v2/info", undefined, lost, "GET")).status).toBe(401);
  expect((await call("/sync/v2/info", undefined, again.json.token, "GET")).status).toBe(200);
  // Benutzt heißt angekommen: ab jetzt gibt der Beleg nichts mehr her, und Abbrechen sagt, dass es zu spät ist.
  expect((await call("/pairing/redeem", { receipt: claim.receipt })).status).toBe(410);
  expect((await call("/pairing/cancel", { ticket }, TOKEN)).json).toEqual({ ok: true, issued: true });
  expect(await devices()).toEqual(["Phone"]);
});

it("the receipt gives nothing after its time or after the device was removed", async () => {
  for (const how of ["late", "removed"]) {
    const { ticket } = await start();
    const claim = (await call("/pairing/claim", { ticket })).json;
    await call("/pairing/approve", { ticket, code: claim.code }, TOKEN);
    const id = (await call("/pairing/redeem", { receipt: claim.receipt })).json.device.id;
    if (how === "late") now += 120_001;
    else await call("/devices/" + id, undefined, TOKEN, "DELETE");
    expect((await call("/pairing/redeem", { receipt: claim.receipt })).status).toBe(410);
  }
});

it("a page that renews its code by itself does not end a pairing started elsewhere", async () => {
  const first = await start();
  const second = await start();
  const claim = (await call("/pairing/claim", { ticket: second.ticket })).json;
  expect((await call("/pairing/start", { name: "New device", renews: first.ticket }, TOKEN)).status).toBe(409);
  expect((await progress(second.ticket)).choices).toContain(claim.code);
  expect((await call("/pairing/start", { name: "New device", renews: second.ticket }, TOKEN)).status).toBe(201);
});

it("the same device may repeat its claim while the code is valid; any other claim ends the pairing as before", async () => {
  const attempt = "a".repeat(43), other = "b".repeat(43);
  const { ticket, code } = await start();
  const first = await call("/pairing/claim", { code, name: "Phone", attempt });
  expect(await call("/pairing/claim", { code, name: "Phone", attempt })).toEqual(first);
  expect(await call("/pairing/claim", { ticket, name: "Renamed", attempt })).toEqual(first);
  expect(await progress(ticket)).toMatchObject({ state: "claimed", name: "Phone" });
  await call("/pairing/approve", { ticket, code: first.json.code, picked: true }, TOKEN);
  expect(await call("/pairing/claim", { code, attempt })).toEqual(first);
  expect((await call("/pairing/redeem", { receipt: first.json.receipt })).json.token).toMatch(/^bdo_/);
  expect(await devices()).toEqual(["Phone"]);
  expect((await call("/pairing/claim", { code, attempt })).status).toBe(410);
  // Eine andere Kennung, keine oder eine zu kurze: wie bisher bekommt dann keines der beiden Geräte Zugang.
  for (const [mine, theirs] of [[attempt, other], [attempt, undefined], [undefined, attempt], ["short", "short"], [undefined, undefined]]) {
    const next = await start();
    const claim = (await call("/pairing/claim", { code: next.code, attempt: mine })).json;
    expect((await call("/pairing/claim", { code: next.code, attempt: theirs })).status).toBe(410);
    expect(await progress(next.ticket)).toEqual({ state: "reused" });
    expect((await call("/pairing/redeem", { receipt: claim.receipt })).status).toBe(410);
  }
  // Dieselbe Kennung verlängert keinen Code und gilt nicht für den nächsten.
  const late = await start();
  const claim = (await call("/pairing/claim", { code: late.code, attempt })).json;
  now += 120_001;
  expect((await call("/pairing/claim", { code: late.code, attempt })).status).toBe(410);
  const fresh = await start();
  expect((await call("/pairing/claim", { code: fresh.code, attempt })).json.receipt).not.toBe(claim.receipt);
});
