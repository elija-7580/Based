// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, describe, expect, it } from "vitest";
import { auth, startApp } from "./helpers.js";

let apps: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const a of apps) await a.close();
  apps = [];
});

describe("Rückkehr der Anmeldung per Browser", () => {
  it("merkt sich den Code ohne Token und gibt ihn genau einmal dem Besitzer", async () => {
    const app = await startApp();
    apps.push(app);
    const back = await fetch(`${app.url}/oauth/callback?code=abc123&state=s1`);
    expect(back.status).toBe(200);
    expect(await back.text()).toContain("Signed in");

    const stranger = await fetch(`${app.url}/local/oauth/result?state=s1`);
    expect(stranger.status).toBe(401);
    const first = await fetch(`${app.url}/local/oauth/result?state=s1`, { headers: auth });
    expect(await first.json()).toEqual({ code: "abc123" });
    const again = await fetch(`${app.url}/local/oauth/result?state=s1`, { headers: auth });
    expect(await again.json()).toEqual({ pending: true });
  });

  it("meldet einen Abbruch und lehnt Aufrufe ohne state ab; nichts wird ins HTML eingeschleust", async () => {
    const app = await startApp();
    apps.push(app);
    const cancelled = await fetch(`${app.url}/oauth/callback?error=access_denied&error_description=${encodeURIComponent("<b>no</b>")}&state=s2`);
    expect(await cancelled.text()).not.toContain("<b>no</b>");
    expect(await (await fetch(`${app.url}/local/oauth/result?state=s2`, { headers: auth })).json()).toEqual({ error: "<b>no</b>" });
    expect((await fetch(`${app.url}/oauth/callback?code=x`)).status).toBe(400);
  });
});

it("keeps the answer the owner is waiting for when the page is opened many times", async () => {
  const app = await startApp();
  apps.push(app);
  const result = async () => (await fetch(`${app.url}/local/oauth/result?state=mine`, { headers: auth })).json();
  expect(await result()).toEqual({ pending: true });
  await fetch(`${app.url}/oauth/callback?code=abc123&state=mine`);
  for (let i = 0; i < 80; i++) await fetch(`${app.url}/oauth/callback?code=x&state=other-${i}`);
  expect(await result()).toEqual({ code: "abc123" });
});
