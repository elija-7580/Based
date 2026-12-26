// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kaputte Anfragen ohne Anmeldung treffen nur ihre eigene Verbindung: Kein Fehler darf bis zum Prozess durchschlagen
// (`uncaughtException` beendet den Server, lifecycle.ts).
import net from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { CodingSessions } from "@based/brain";
import { startApp } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

let app: Awaited<ReturnType<typeof startApp>>, main: number, gate: number;
const escaped: unknown[] = [];
const note = (e: unknown) => { escaped.push(e); };

beforeAll(async () => {
  process.on("uncaughtException", note);
  process.on("unhandledRejection", note);
  app = await startApp({ coding: new CodingSessions({ agents: () => [], roots: [], connect: () => { throw new Error("unused"); } }) });
  main = Number(new URL(app.url).port);
  gate = (await app.listenPublic(0)).port;
});
afterAll(async () => {
  await app.close();
  process.off("uncaughtException", note);
  process.off("unhandledRejection", note);
});

/** Rohe Zeilen schicken; `then` nach der ersten Antwort. Gibt alles zurück, was bis zum Schließen kam. */
function raw(port: number, first: string, then?: Buffer | "reset"): Promise<string> {
  return new Promise((resolve) => {
    let out = "";
    const c = net.connect(port, "127.0.0.1", () => c.write(first));
    c.on("data", (d) => {
      out += d.toString("latin1");
      const next = then;
      then = undefined;
      if (next === "reset") c.resetAndDestroy(); else if (next) c.write(next); else if (!/^HTTP\/1.1 101/.test(out)) c.end();
    });
    c.on("error", () => undefined);
    c.on("close", () => resolve(out));
  });
}
const get = (target: string) => `GET ${target} HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`;
const upgrade = (target: string) => `GET ${target} HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`;
/** Frame mit reservierten Bits: für `ws` ein Protokollfehler. */
const BAD_FRAME = Buffer.from([0xf1, 0x80, 0, 0, 0, 0]);
/** Kopf eines Frames, der 1 GiB ankündigt: über `maxPayload`. */
const HUGE_FRAME = Buffer.from([0x82, 0xff, 0, 0, 0, 0, 0x40, 0, 0, 0, 0, 0, 0, 0]);

const alive = async () => {
  await new Promise((r) => setTimeout(r, 30));
  expect(escaped).toEqual([]);
  expect((await fetch(`${app.url}/health`)).status).toBe(200);
};

it("unlesbare Adressen bekommen 4xx", async () => {
  for (const port of [main, gate]) {
    for (const target of ["//", "//@/", "http://", "http://[", "///%"]) expect(await raw(port, get(target)), target).toMatch(/^HTTP\/1.1 4\d\d/);
  }
  await alive();
});

it("ein Pfad mit // am Anfang ist kein Rechnername", async () => {
  expect(await raw(main, get("//x/health"))).toMatch(/^HTTP\/1.1 404/);
  await alive();
});

it("unlesbare Adressen beim Wechsel zu WebSocket", async () => {
  for (const target of ["//", "http://", "/coding/terminal/%ZZ", "/unknown"]) expect(await raw(main, upgrade(target)), target).toMatch(/^HTTP\/1.1 404/);
  await alive();
});

it("kaputte und zu große Frames vor der Anmeldung schließen nur die Verbindung", async () => {
  for (const target of ["/collab", "/coding/terminal/abc"]) {
    for (const frame of [BAD_FRAME, HUGE_FRAME]) expect(await raw(main, upgrade(target), frame), target).toMatch(/^HTTP\/1.1 101/);
  }
  await alive();
});

it("Abbruch mitten in der Verbindung", async () => {
  for (const target of ["/collab", "/coding/terminal/abc", "/unknown"]) await raw(main, upgrade(target), "reset");
  await alive();
});
