// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Gegenprüfung vom 24.12.2026: eine offene /collab-Verbindung überlebte das Entfernen eines Admins. Der Widerruf
// eines Geräts schließt jetzt seine offenen Verbindungen; ein neuer Verbindungsaufbau scheitert an der Anmeldung.
import { HocuspocusProvider } from "@hocuspocus/provider";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { textDocName } from "@based/editor/headless";
import { post, startApp, TOKEN } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const until = async (check: () => boolean, what: string) => {
  for (let i = 0; i < 100; i++) { if (check()) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error("timed out: " + what);
};

it("removing an admin closes their open collab connection, and it cannot come back", async () => {
  const app = await startApp();
  cleanup.push(() => app.close());
  const page = app.pages.create({ title: "Shared plan", markdown: "First line" });
  const invited = (await post(`${app.url}/members/v1/invites`, { login: "ada@example.org", role: "admin" })).body as { code: string };
  const admin = (await post(`${app.url}/members/v1/join`, { code: invited.code, password: "another long passphrase" }, {})).body as { token: string };
  expect(admin.token).toMatch(/^bdo_/);

  let synced = false, closed = 0, refused = 0;
  const provider = new HocuspocusProvider({
    url: app.url.replace("http", "ws") + "/collab", name: textDocName(page), token: admin.token, document: new Y.Doc(),
    onSynced: () => { synced = true; }, onClose: () => { closed++; },
  });
  cleanup.push(() => provider.destroy());
  await until(() => synced, "first sync");
  // Der Besitzer bleibt verbunden.
  let ownerSynced = false, ownerClosed = 0;
  const owner = new HocuspocusProvider({ url: app.url.replace("http", "ws") + "/collab", name: textDocName(page), token: TOKEN, document: new Y.Doc(), onSynced: () => { ownerSynced = true; }, onClose: () => { ownerClosed++; } });
  cleanup.push(() => owner.destroy());
  await until(() => ownerSynced, "owner sync");

  const members = await (await fetch(`${app.url}/members/v1`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json() as { members: { id: string }[] };
  const removed = await fetch(`${app.url}/members/v1/accounts/${members.members[0]!.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${TOKEN}` } });
  expect(removed.status).toBe(200);
  await until(() => closed > 0, "admin connection closed");
  // Ein neuer Verbindungsaufbau mit dem alten Token wird abgewiesen.
  const again = new HocuspocusProvider({ url: app.url.replace("http", "ws") + "/collab", name: textDocName(page), token: admin.token, document: new Y.Doc(), onAuthenticationFailed: () => { refused++; } });
  cleanup.push(() => again.destroy());
  await until(() => refused > 0, "reconnect refused");
  expect(ownerClosed).toBe(0);
}, 20_000);

it("turning the main token off for other devices closes open connections that used it", async () => {
  const app = await startApp();
  cleanup.push(() => app.close());
  const page = app.pages.create({ title: "Live" }), login = "owner@example.org", password = "correct horse battery";
  await post(app.url + "/account/v1/setup", { login, password });
  const { token } = (await post(app.url + "/account/v1/login", { login, password }, {})).body as { token: string };
  const open = async (given: string) => {
    const seen = { synced: false, closed: 0 };
    const p = new HocuspocusProvider({ url: app.url.replace("http", "ws") + "/collab", name: textDocName(page), token: given, document: new Y.Doc(), onSynced: () => { seen.synced = true; }, onClose: () => { seen.closed++; } });
    cleanup.push(() => p.destroy());
    await until(() => seen.synced, "first sync");
    return seen;
  };
  const main = await open(TOKEN), device = await open(token);
  expect((await post(app.url + "/account/v1/token-access", { remote: false, current: password }, { Authorization: "Bearer " + token })).status).toBe(200);
  await until(() => main.closed > 0, "connection closed");
  expect(device.closed).toBe(0);
}, 20_000);
