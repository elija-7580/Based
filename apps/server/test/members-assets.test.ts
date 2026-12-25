// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Dateien für Mitglieder (members.ts, share-assets.ts): Auch wer mit eigenem Konto angemeldet ist, kommt mit dem
// Hash einer fremden Datei nicht an ihren Inhalt. Eigene Anhänge gelten auf allen Geräten desselben Mitglieds.
import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { auth, post, startApp } from "./helpers.js";

vi.mock("node:crypto", async (original) => (await import("./scrypt-once.js")).scryptOnce(await original()));

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const PASSWORD = "another long passphrase";

it("ein Mitglied liest eine fremde Datei nicht über ihren Hash, eigene Anhänge auf allen seinen Geräten", async () => {
  const app = await startApp();
  cleanup.push(() => app.close());
  const file = async (hash: string, headers: Record<string, string>) => (await fetch(`${app.url}/sync/v2/asset/${hash}`, { headers })).status;
  const upload = async (bytes: Buffer, headers: Record<string, string>) => (await fetch(`${app.url}/sync/v2/asset/${sha(bytes)}`, { method: "PUT", headers, body: new Uint8Array(bytes) })).status;
  let tick = Date.now();
  const attach = async (headers: Record<string, string>, id: string, page: string, hash: string) => {
    const r = await post(`${app.url}/sync/v2/push`, { deletions: [], records: [{ kind: "block", data: { id, type: "image", parent: "b:" + page, sk: "a5", createdAt: 0, updatedAt: 0, stamp: { millis: ++tick, counter: 0, node: id }, props: { asset: { id: hash, name: "x.png", mime: "image/png" } } } }] }, headers);
    expect(r.status).toBe(200);
  };

  const invited = (await post(`${app.url}/members/v1/invites`, { login: "mia@example.org", role: "member" })).body as { code: string };
  const laptop = { Authorization: `Bearer ${((await post(`${app.url}/members/v1/join`, { code: invited.code, password: PASSWORD }, {})).body as { token: string }).token}` };
  const phone = { Authorization: `Bearer ${((await post(`${app.url}/account/v1/login`, { login: "mia@example.org", password: PASSWORD }, {})).body as { token: string }).token}` };
  const listed = (await (await fetch(`${app.url}/members/v1`, { headers: auth })).json()) as { members: { id: string; shareUser: string }[] };
  const shared = app.pages.create({ title: "Shared", markdown: "Hi" }), diary = app.pages.create({ title: "Private", markdown: "x" });
  expect((await post(`${app.url}/share/v1/grants`, { userID: listed.members[0]!.shareUser, pageID: shared, role: "edit" })).status).toBe(200);

  // Fremde Datei: der Hash in einem eigenen Block genügt nicht, auf keinem Gerät.
  const secret = Buffer.from("private contract");
  await upload(secret, auth);
  await attach(auth, "mine", diary, sha(secret));
  await attach(laptop, "stolen", shared, sha(secret));
  for (const device of [laptop, phone]) expect(await file(sha(secret), device)).toBe(404);

  // Eigener Anhang: hochgeladen am Laptop, lesbar auch am Telefon.
  const photo = Buffer.from("team photo");
  expect(await upload(photo, laptop)).toBe(200);
  await attach(laptop, "photo", shared, sha(photo));
  for (const device of [laptop, phone]) expect(await file(sha(photo), device)).toBe(200);

  // Nach dem Entfernen ist auf beiden Geräten Schluss.
  expect((await fetch(`${app.url}/members/v1/accounts/${listed.members[0]!.id}`, { method: "DELETE", headers: auth })).status).toBe(200);
  for (const device of [laptop, phone]) expect(await file(sha(photo), device)).toBe(401);
});
