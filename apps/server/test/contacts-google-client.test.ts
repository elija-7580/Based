// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme K2/K3 („Anmeldungen nicht übergreifend“): der Google-Client, den der Server für Gmail schon kennt
// (BASED_GMAIL_CLIENT_ID/_SECRET), gilt auch für die Kontakte-Anmeldung – das Formular fragt nicht noch einmal danach.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { googleClientFor } from "../src/contacts-sync.js";
import { get, post, startApp } from "./helpers.js";

const ID = "1234-abc.apps.googleusercontent.com";
let saved: Record<string, string | undefined>;
let apps: { close: () => Promise<void> }[] = [];
beforeEach(() => {
  saved = { id: process.env.BASED_GMAIL_CLIENT_ID, secret: process.env.BASED_GMAIL_CLIENT_SECRET };
  delete process.env.BASED_GMAIL_CLIENT_ID;
  delete process.env.BASED_GMAIL_CLIENT_SECRET;
});
afterEach(async () => {
  for (const a of apps) await a.close();
  apps = [];
  for (const [key, name] of [["id", "BASED_GMAIL_CLIENT_ID"], ["secret", "BASED_GMAIL_CLIENT_SECRET"]] as const) {
    if (saved[key] === undefined) delete process.env[name]; else process.env[name] = saved[key];
  }
});

describe("Google-Client für Kontakte", () => {
  it("der Client aus dem Formular geht vor, sonst gilt der am Server hinterlegte", () => {
    const shared = { client_id: ID, client_secret: "server-secret" };
    expect(googleClientFor(undefined, undefined, shared)).toEqual({ id: ID, secret: "server-secret" });
    expect(googleClientFor("  ", "ignored", shared)).toEqual({ id: ID, secret: "server-secret" });
    expect(googleClientFor(" own.apps.googleusercontent.com ", " mine ", shared)).toEqual({ id: "own.apps.googleusercontent.com", secret: "mine" });
    expect(googleClientFor(undefined, undefined, undefined)).toEqual({ id: "", secret: "" });
  });

  it("ohne hinterlegten Client: Formular nötig, Anmeldung ohne Client wird abgelehnt", async () => {
    const app = await startApp();
    apps.push(app);
    expect((await get(`${app.url}/contacts/v1/sources/google/client`)).body).toEqual({ configured: false });
    const r = await post(`${app.url}/contacts/v1/sources/google/start`, { redirect: `${app.url.replace("127.0.0.1", "localhost")}/oauth/callback` });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: "Enter a Google web client ID and secret." });
  });

  it("mit hinterlegtem Client: die Anmeldung startet ohne Eingabe, das Secret steht nicht in der Adresse; nur der Besitzer darf fragen", async () => {
    process.env.BASED_GMAIL_CLIENT_ID = ID;
    process.env.BASED_GMAIL_CLIENT_SECRET = "server-secret";
    const app = await startApp();
    apps.push(app);
    expect((await get(`${app.url}/contacts/v1/sources/google/client`)).body).toEqual({ configured: true });
    expect((await get(`${app.url}/contacts/v1/sources/google/client`, {})).status).toBe(401);
    const redirect = `${app.url.replace("127.0.0.1", "localhost")}/oauth/callback`;
    const r = await post(`${app.url}/contacts/v1/sources/google/start`, { redirect });
    expect(r.status).toBe(200);
    const url = new URL(String(r.body!.url));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("client_id")).toBe(ID);
    expect(url.searchParams.get("redirect_uri")).toBe(redirect);
    expect(String(r.body!.url)).not.toContain("server-secret");
  });
});
