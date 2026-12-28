// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Dateien geteilter Seiten: Der SHA-256 einer Datei ist kein Schlüssel. Wer irgendwo bearbeiten darf, kommt damit nicht
// an fremde Dateien; Anhänge auf geteilten Seiten gehen für Gäste wie bisher.
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyOf } from "@based/core";
import { afterEach, expect, it } from "vitest";
import { parseOptions } from "../src/main.js";
import { DEFAULT_GUEST_STORAGE_BYTES } from "../src/share-assets.js";
import { auth, get, post, startApp } from "./helpers.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
type Headers = Record<string, string>;

async function setup(options: Parameters<typeof startApp>[0] = {}) {
  const app = await startApp(options);
  let open = true;
  const close = async () => { if (open) { open = false; await app.close(); } };
  cleanup.push(close);
  const file = async (hash: string, headers: Headers) => {
    const response = await fetch(`${app.url}/sync/v2/asset/${hash}`, { headers });
    expect(response.headers.get("cache-control")).toContain("no-store");
    await response.arrayBuffer();
    return response.status;
  };
  const status = async (hash: string, headers: Headers) => {
    const r = await get(`${app.url}/sync/v2/asset/${hash}/status`, headers);
    return { status: r.status, body: r.body as unknown };
  };
  const upload = async (bytes: Buffer, headers: Headers, hash = sha(bytes)) => (await fetch(`${app.url}/sync/v2/asset/${hash}`, { method: "PUT", headers, body: bytes })).status;
  let tick = Date.now();
  const image = (id: string, parent: string, hash: string | undefined, node = "guest") => ({
    kind: "block", data: { id, type: "image", parent: "b:" + parent, sk: "a5", createdAt: 0, updatedAt: 0, stamp: { millis: ++tick, counter: 0, node }, ...(hash ? { props: { asset: { id: hash, name: "x.png", mime: "image/png" } } } : {}) },
  });
  const push = async (headers: Headers, records: unknown[], deletions: unknown[] = []) => {
    const r = (await post(`${app.url}/sync/v2/push`, { records, deletions }, headers)) as { status: number; body: { rejected?: unknown[] } };
    expect(r.status).toBe(200);
    expect(r.body.rejected ?? []).toEqual([]);
  };
  const link = async (pageID: string, kind: string, role: string) => ((await post(`${app.url}/share/v1/links`, { pageID, kind, role }, auth)) as { body: Record<string, string> }).body;
  const guest = async (pageID: string, role: string): Promise<Headers> => ({ Authorization: `Bearer ${(await link(pageID, "access", role)).secret}` });
  return { app, close, file, status, upload, image, push, link, guest };
}

it("der Hash einer fremden Datei genügt nicht, auch nicht über einen eigenen Block, einen Text oder einen falschen Upload", async () => {
  const { app, file, status, upload, image, push, link, guest } = await setup();
  const secret = Buffer.from("private contract"), hash = sha(secret);
  const shared = app.pages.create({ title: "Shared", markdown: "Hi" }), diary = app.pages.create({ title: "Private", markdown: "x" });
  await upload(secret, auth);
  await push(auth, [image("mine", diary, hash, "owner")]);
  const g = await guest(shared, "edit"), site = await link(shared, "publish", "view");
  expect(await file(hash, g)).toBe(404);
  await push(g, [image("img", shared, hash)]);
  await push(g, [{ kind: "block", data: { ...image("txt", shared, undefined).data, type: "paragraph", text: `based-asset:${hash}` } }]);
  // In einer zweiten Runde kopiert: Der erste Verweis zählt nicht, der zweite deshalb auch nicht.
  await push(g, [image("copy", shared, hash)]);
  expect(await file(hash, g)).toBe(404);
  expect((await fetch(`${app.url}/sync/v2/asset/${hash}`, { method: "HEAD", headers: g })).status).toBe(404);
  expect((await fetch(`${app.url}/p/${site.id}/asset/${hash}`)).status).toBe(404);
  // Auch ob es die Datei gibt, bleibt offen.
  expect(await status(hash, g)).toEqual({ status: 200, body: { complete: false, received: 0 } });
  expect(await upload(Buffer.from("something else"), g, hash)).toBe(422);
  expect(await file(hash, g)).toBe(404);
  // Der Besitzer und seine Datei bleiben unberührt.
  expect(await file(hash, auth)).toBe(200);
  // Setzt der Besitzer die Datei selbst auf die Seite, ist sie geteilt.
  await push(auth, [image("given", shared, hash, "owner")]);
  expect(await file(hash, g)).toBe(200);
});

it("einen angefangenen Upload eines anderen kann ein Gast nicht mit dem letzten Stück zu seinem machen", async () => {
  const { app, file, image, push, guest } = await setup();
  const bytes = Buffer.from("0123456789"), hash = sha(bytes);
  const shared = app.pages.create({ title: "Shared", markdown: "Hi" });
  const g = await guest(shared, "edit");
  const put = async (offset: number, end: number, headers: Headers) => (await fetch(`${app.url}/sync/v2/asset/${hash}?offset=${offset}&total=10`, { method: "PUT", headers, body: bytes.subarray(offset, end) })).status;
  expect(await put(0, 9, auth)).toBe(202);
  await push(g, [image("img", shared, hash)]);
  expect(await put(9, 10, g)).toBe(409);
  expect(await put(9, 10, auth)).toBe(200);
  expect(await file(hash, g)).toBe(404);
});

it.each(["Record zuerst", "Datei zuerst"])("eigene Anhänge eines Gastes gehen, auch wenn der Server die Datei schon hat (%s)", async (order) => {
  const { app, file, status, upload, image, push, link, guest } = await setup();
  const bytes = Buffer.from("team logo"), hash = sha(bytes);
  await upload(bytes, auth);
  const shared = app.pages.create({ title: "Shared", markdown: "Hi" });
  const g = await guest(shared, "edit"), reader = await guest(shared, "view"), site = await link(shared, "publish", "view");
  if (order === "Datei zuerst") expect(await upload(bytes, g)).toBe(200);
  await push(g, [image("img", shared, hash)]);
  if (order === "Record zuerst") {
    expect(await file(hash, g)).toBe(404);
    expect(await upload(bytes, g)).toBe(200);
  }
  expect(await status(hash, g)).toEqual({ status: 200, body: { complete: true, received: bytes.length, size: bytes.length } });
  // Wer nur lesen darf, fragt in der App ebenfalls zuerst nach dem Stand der Datei.
  expect(await status(hash, reader)).toMatchObject({ status: 200, body: { complete: true } });
  for (const h of [g, reader]) expect(await file(hash, h)).toBe(200);
  expect((await fetch(`${app.url}/p/${site.id}/asset/${hash}`)).status).toBe(200);
});

it("bestehende Anhänge bleiben lesbar, auch nach Kopieren, Löschen und Undo durch den Gast und nach einem Neustart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-share-assets-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "db.based");
  const first = await setup({ db: path });
  const bytes = Buffer.from("photo"), hash = sha(bytes), foreign = Buffer.from("foreign"), other = sha(foreign);
  const shared = first.app.pages.create({ title: "Shared", markdown: "Hi" });
  await first.upload(bytes, auth);
  await first.upload(foreign, auth);
  await first.push(auth, [first.image("img", shared, hash, "owner")]);
  const g = await first.guest(shared, "edit");
  expect(await first.file(hash, g)).toBe(200);
  await first.push(g, [first.image("copy", shared, hash)]);
  await first.push(g, [], [{ kind: "block", id: "img" }]);
  expect(await first.file(hash, g)).toBe(200);
  await first.push(g, [], [{ kind: "block", id: "copy" }]);
  expect(await first.file(hash, g)).toBe(404);
  await first.push(g, [first.image("undo", shared, hash), first.image("bad", shared, other)]);
  expect(await first.file(hash, g)).toBe(200);
  await first.close();
  const again = await setup({ db: path });
  expect(await again.file(hash, g)).toBe(200);
  expect(await again.file(other, g)).toBe(404);
  // Nimmt der Besitzer den fremden Verweis heraus und setzt ihn selbst wieder ein, ist es seine Entscheidung.
  await again.push(auth, [again.image("bad", shared, undefined, "owner")]);
  await again.push(auth, [again.image("bad", shared, other, "owner")]);
  expect(await again.file(other, g)).toBe(200);
  expect(again.app.share.assets.unproven(keyOf("block", "bad"), other)).toBe(false);
});

it("ein Gast kann nur bis zu seiner Grenze hochladen; der Besitzer und andere Gäste nicht davon betroffen", async () => {
  const { app, upload, guest } = await setup({ guestStorageBytes: 1000 });
  const shared = app.pages.create({ title: "Shared", markdown: "Hi" });
  const a = await guest(shared, "edit"), b = await guest(shared, "edit");
  const bytes = (c: string, n: number) => Buffer.from(c.repeat(n));
  expect(await upload(bytes("a", 600), a)).toBe(200);
  // Dieselbe Datei noch einmal zählt nicht doppelt, ein gescheiterter Versuch gar nicht.
  expect(await upload(bytes("a", 600), a)).toBe(200);
  expect(await upload(bytes("x", 300), a, sha(Buffer.from("other")))).toBe(422);
  expect(await upload(bytes("b", 401), a)).toBe(413);
  expect(await upload(bytes("b", 400), a)).toBe(200);
  expect(await upload(bytes("c", 1), a)).toBe(413);
  expect(await upload(bytes("c", 900), b)).toBe(200);
  expect(await upload(bytes("d", 5000), auth)).toBe(200);
  // Aufgeräumte Dateien geben ihren Platz frei; Angefangenes zählt mit der angekündigten Größe.
  app.assets.collect(new Set(), 0);
  const part = async (c: string) => (await fetch(`${app.url}/sync/v2/asset/${sha(bytes(c, 700))}?offset=0&total=700`, { method: "PUT", headers: a, body: bytes(c, 10) })).status;
  expect(await part("e")).toBe(202);
  expect(await part("f")).toBe(413);
});

it("die Grenze für Gäste: ohne Angabe oder leer 5 GiB, 0 heißt keine Grenze", () => {
  const limit = (args: string[], env: Record<string, string>) => parseOptions(["--token", "x".repeat(20), ...args], env).guestStorageMB;
  expect([limit([], {}), limit([], { BASED_GUEST_STORAGE_MB: "" })]).toEqual([undefined, undefined]);
  expect(DEFAULT_GUEST_STORAGE_BYTES).toBe(5120 * 2 ** 20);
  expect([limit([], { BASED_GUEST_STORAGE_MB: "0" }), limit(["--guest-storage-mb", "0"], { BASED_GUEST_STORAGE_MB: "10" }), limit([], { BASED_GUEST_STORAGE_MB: "10" })]).toEqual([0, 0, 10]);
});
