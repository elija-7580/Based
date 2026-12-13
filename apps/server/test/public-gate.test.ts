// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it } from "vitest";
import { auth, get, startApp } from "./helpers.js";
import { parseOptions } from "../src/main.js";

// Etappe 6 (Entscheidung 3): das öffentliche Tor lässt nur Teilen durch, nie Besitzer-Routen oder den Owner-Token.
let apps: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const a of apps) await a.close();
  apps = [];
});

describe("public share gate", () => {
  it("serves share links and published pages, refuses everything only the owner may do", async () => {
    const app = await startApp({ shareURL: "https://box.example.ts.net:8443" });
    apps.push(app);
    const page = app.pages.create({ title: "Team Wiki", markdown: "Welcome" });
    const view = app.share.createLink("access", page, "view", { kind: "owner" });
    const gate = await app.listenPublic(0);
    const base = `http://127.0.0.1:${gate.port}`;

    // ein Link ohne Konto öffnet im Browser
    const landing = await fetch(`${base}/s/${encodeURIComponent(view.secret!)}`);
    expect(landing.status).toBe(200);
    expect(await landing.text()).toContain("Team Wiki");
    expect((await fetch(`${base}/health`)).status).toBe(200);

    // Besitzer-Routen gibt es hier nicht, auch nicht mit Token
    expect((await get(`${base}/pages/v1`, auth)).status).toBe(404);
    expect((await get(`${base}/accounts/v1`, {})).status).toBe(404);
    expect((await fetch(`${base}/mcp`, { method: "POST" })).status).toBe(404);
    // der Owner-Token wird am Tor abgewiesen, auch bei Routen, die Gäste dürfen
    expect((await get(`${base}/share/v1/me`, auth)).status).toBe(403);
    // ein Gast mit Link-Geheimnis kommt an seine Seiten
    const me = await get(`${base}/share/v1/me`, { Authorization: `Bearer ${view.secret}` });
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ kind: "link", shareURL: "https://box.example.ts.net:8443" });
    // im Tailnet bleibt alles wie bisher
    expect((await get(`${app.url}/share/v1/me`)).body).toMatchObject({ kind: "owner", shareURL: "https://box.example.ts.net:8443" });
  });

  it("is its own setting, apart from BASED_PUBLIC_URL (the tailnet address in Docker)", () => {
    const o = parseOptions(["--token", "x".repeat(20)], { BASED_PUBLIC_URL: "https://box.ts.net", BASED_SHARE_URL: "https://box.ts.net:8443", BASED_SHARE_PORT: "8788" });
    expect(o).toMatchObject({ publicURL: "https://box.ts.net", shareURL: "https://box.ts.net:8443", sharePort: 8788 });
    expect(parseOptions(["--token", "x".repeat(20)], { BASED_PUBLIC_URL: "https://box.ts.net" }).shareURL).toBeUndefined();
  });
});
