// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createServer, type Server } from "node:http";
import type { LookupFunction } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { auth, post, startApp } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

let servers: Server[] = [];
let apps: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const s of servers) await new Promise((r) => s.close(r));
  for (const a of apps) await a.close();
  servers = []; apps = [];
});

// Der Testname zeigt auf den lokalen Testserver – nur hier, der echte Server lässt das eigene Netz nie zu.
const testLookup: LookupFunction = (host, options, cb) => {
  if (host === "calendar.test") return (options as { all?: boolean }).all ? (cb as unknown as (e: null, a: unknown[]) => void)(null, [{ address: "127.0.0.1", family: 4 }]) : cb(null, "127.0.0.1", 4);
  cb(Object.assign(new Error("private address"), { code: "EPRIVATE" }), "", 4);
};

const ICS = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Standup\r\nDTSTART:20261211T080000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

async function setup() {
  const asked: string[] = [];
  const upstream = createServer((req, res) => {
    asked.push(req.url ?? "");
    if (req.url === "/cal.ics") { res.writeHead(200, { "content-type": "text/calendar" }); res.end(ICS); }
    else if (req.url === "/login") { res.writeHead(200, { "content-type": "text/html" }); res.end("<html>Sign in</html>"); }
    else { res.writeHead(404); res.end(); }
  });
  servers.push(upstream);
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  const port = (upstream.address() as { port: number }).port;
  const app = await startApp({ calendar: { lookup: testLookup, allowHttp: true } });
  apps.push(app);
  const send = async (body: unknown, headers: Record<string, string> = auth) => {
    const r = await fetch(`${app.url}/local/calendar/fetch`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, text: await r.text() };
  };
  const call = (url: unknown, headers?: Record<string, string>) => send({ url }, headers);
  return { app, asked, port, call, send };
}

describe("POST /local/calendar/fetch", () => {
  it("holt den Kalender für den Besitzer", async () => {
    const { port, call } = await setup();
    const r = await call(`http://calendar.test:${port}/cal.ics`);
    expect(r.status).toBe(200);
    expect(r.text).toBe(ICS);
  });

  it("ohne Token, ohne Adresse, kein Kalender, nicht gefunden, eigenes Netz: abgelehnt", async () => {
    const { port, call } = await setup();
    expect((await call(`http://calendar.test:${port}/cal.ics`, {})).status).toBe(401);
    expect((await call("")).status).toBe(400);
    expect((await call("ftp://calendar.test/cal.ics")).status).toBe(400);
    expect((await call(`http://calendar.test:${port}/login`)).status).toBe(422);
    expect((await call(`http://calendar.test:${port}/missing`)).status).toBe(502);
    const inner = await call(`http://127.0.0.1:${port}/cal.ics`);
    expect(inner.status).toBe(502);
    expect(inner.text).toMatch(/not reachable/);
  });

  it("ohne Testschalter nur https", async () => {
    const app = await startApp();
    apps.push(app);
    const r = await fetch(`${app.url}/local/calendar/fetch`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ url: "http://example.com/a.ics" }) });
    expect(r.status).toBe(400);
  });
});

describe("POST /local/calendar/fetch mit gespeicherter Verbindung", () => {
  const PASSWORD = "correct horse battery";
  const bearer = (token: unknown) => ({ Authorization: `Bearer ${String(token)}` });
  /** Ein am Server abgelegter Kalender „work“ und dieselbe Adresse zum freien Abruf. */
  async function stored() {
    const s = await setup(), url = `http://calendar.test:${s.port}/cal.ics`;
    const saved = await fetch(`${s.app.url}/connections/v1/calendars/work`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ name: "Work", url }) });
    expect(saved.status).toBe(200);
    return { ...s, url };
  }

  it("ohne weitere Konten holt jedes Gerät des Besitzers den Kalender über seine Kennung", async () => {
    const { app, send } = await stored();
    const phone = bearer((await post(`${app.url}/devices`, { name: "Phone" })).body!.token);
    for (const headers of [auth, phone]) expect(await send({ id: "work" }, headers)).toEqual({ status: 200, text: ICS });
    expect((await send({ id: "none" })).status).toBe(404);
  });

  it("gilt mit weiteren Konten für die Besitzeranmeldung, der Abruf mit Adresse wie bisher auch für Admins", async () => {
    const { app, asked, url, send } = await stored();
    await post(`${app.url}/account/v1/setup`, { login: "owner@example.org", password: PASSWORD });
    const owner = bearer((await post(`${app.url}/account/v1/login`, { login: "owner@example.org", password: PASSWORD }, {})).body!.token);
    const { code } = (await post(`${app.url}/members/v1/invites`, { login: "admin@example.org", role: "admin" })).body!;
    const admin = bearer((await post(`${app.url}/members/v1/join`, { code, password: PASSWORD }, {})).body!.token);
    const adminPhone = bearer((await post(`${app.url}/devices`, { name: "Phone" }, admin)).body!.token);

    for (const headers of [admin, adminPhone]) {
      // Auch eine unbekannte Kennung und eine mitgeschickte Adresse ändern die Antwort nicht.
      for (const body of [{ id: "work" }, { id: "none" }, { id: "work", url }]) {
        const r = await send(body, headers);
        expect(r.status, JSON.stringify(body)).toBe(403);
        expect(r.text).not.toContain("VCALENDAR");
      }
    }
    expect(asked).toEqual([]);

    for (const headers of [admin, adminPhone]) expect(await send({ url }, headers)).toEqual({ status: 200, text: ICS });
    for (const headers of [auth, owner]) expect(await send({ id: "work" }, headers)).toEqual({ status: 200, text: ICS });
  });
});
