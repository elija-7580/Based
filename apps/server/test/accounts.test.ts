// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Etappe 2 (12.12.2026): ein Konto je Anbieter. Eine iCloud-Anmeldung legt Mail und Kalender an, die Liste zeigt sie
// als eine Zeile, Entfernen nimmt beides weg; scheitert ein Dienst, bleibt der andere.
import { afterEach, describe, expect, it } from "vitest";
import type { CalDavFetch } from "@based/brain/calendar";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { auth, startApp } from "./helpers.js";

/** Kleinster CalDAV-Server: ein Kalender „Home“, Dateien im Speicher. */
function fake(password = "app-pw") {
  const files = new Map<string, string>();
  const ms = (b: string) => `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${b}</d:multistatus>`;
  const r = (status: number, body = "") => ({ status, headers: { get: () => null }, text: async () => body });
  const fetch: CalDavFetch = async (url, init) => {
    if (init.headers.Authorization !== `Basic ${btoa(`me@icloud.com:${password}`)}`) return r(401);
    const path = new URL(url).pathname;
    if (init.method === "PROPFIND" && path === "/") return r(207, ms(`<d:response><d:href>/</d:href><d:propstat><d:prop><d:current-user-principal><d:href>/p/</d:href></d:current-user-principal></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (init.method === "PROPFIND" && path === "/p/") return r(207, ms(`<d:response><d:href>/p/</d:href><d:propstat><d:prop><c:calendar-home-set><d:href>/h/</d:href></c:calendar-home-set></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (init.method === "PROPFIND" && path === "/h/") return r(207, ms(`<d:response><d:href>/h/home/</d:href><d:propstat><d:prop><d:displayname>Home</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`));
    if (init.method === "REPORT") return r(207, ms([...files].map(([u, ics]) => `<d:response><d:href>${new URL(u).pathname}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${ics.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")));
    if (init.method === "PUT") { files.set(url, init.body ?? ""); return r(201); }
    return r(405);
  };
  return { fetch, files };
}

let apps: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const a of apps) await a.close();
  apps = [];
});

type Outcome = { ok: boolean; id?: string; error?: string };
type Acc = { key: string; name: string; mail?: { email: string }; calendar?: { server: string } };
type Res = { error?: string; mail: Outcome; calendar: Outcome; account: Acc; accounts: Acc[] };

async function setup(mailPassword = "app-pw") {
  const transport = new FakeMailTransport();
  transport.mailbox("me@icloud.com", mailPassword);
  const cal = fake();
  const app = await startApp({ mail: { transport, pollMs: 20, retryMs: 10 }, caldav: { fetch: cal.fetch, allowHttp: true } });
  apps.push(app);
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${app.url}${path}`, { method, headers: { ...auth, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, data: (await res.json()) as Res };
  };
  return { app, call };
}

describe("/accounts/v1", () => {
  it("iCloud: ein Passwort legt Mail und Kalender an, eine Zeile, Entfernen nimmt beides", async () => {
    const { app, call } = await setup();
    const r = await call("POST", "/accounts/v1", { email: "me@icloud.com", password: "app-pw" });
    expect(r.status).toBe(201);
    expect(r.data.mail).toMatchObject({ ok: true });
    expect(r.data.calendar).toMatchObject({ ok: true });
    expect(r.data.account).toMatchObject({ key: "me@icloud.com", name: "iCloud" });
    const list = await call("GET", "/accounts/v1");
    expect(list.data.accounts).toHaveLength(1);
    expect(list.data.accounts[0]!.mail!.email).toBe("me@icloud.com");
    expect(list.data.accounts[0]!.calendar!.server).toBe("https://caldav.icloud.com/");
    expect((await app.mail.accounts())[0]!.imap.host).toBe("imap.mail.me.com");
    expect((await call("DELETE", "/accounts/v1/me%40icloud.com")).status).toBe(200);
    expect((await call("GET", "/accounts/v1")).data.accounts).toEqual([]);
    expect(app.caldav.accounts()).toEqual([]);
  });

  it("falsches Passwort: 422, nichts angelegt; nur Mail falsch: Kalender bleibt", async () => {
    const { call } = await setup("other-pw");
    const wrong = await call("POST", "/accounts/v1", { email: "me@icloud.com", password: "nope" });
    expect(wrong.status).toBe(422);
    expect(wrong.data.error).toBeTruthy();
    expect((await call("GET", "/accounts/v1")).data.accounts).toEqual([]);
    const half = await call("POST", "/accounts/v1", { email: "me@icloud.com", password: "app-pw" });
    expect(half.status).toBe(201);
    expect(half.data.mail.ok).toBe(false);
    expect(half.data.calendar.ok).toBe(true);
    expect(half.data.account.calendar).toBeTruthy();
    expect(half.data.account.mail).toBeUndefined();
  });

  it("Eingaben geprüft; nur der Besitzer", async () => {
    const { app, call } = await setup();
    expect((await call("POST", "/accounts/v1", { email: "x", password: "a" })).status).toBe(400);
    expect((await call("POST", "/accounts/v1", { email: "me@icloud.com" })).status).toBe(400);
    for (const r of app.router.routes.filter((x) => x.path.startsWith("/accounts/v1"))) expect(r.access, r.path).toBe("owner");
    expect((await fetch(`${app.url}/accounts/v1`)).status).toBe(401);
  });
});
