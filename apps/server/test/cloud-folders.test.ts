// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cloudSource, createCloudCopy, type CloudFolder } from "../src/cloud-folders.js";
import { auth, get, post, startApp } from "./helpers.js";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const stop of cleanup.splice(0)) await stop(); });

async function setup() {
  const home = mkdtempSync(join(tmpdir(), "based-cloud-"));
  const folder = join(home, "Workspace");
  mkdirSync(join(folder, "Photos"), { recursive: true });
  writeFileSync(join(folder, "Photos", "sample.txt"), "photo");
  writeFileSync(join(home, "private.txt"), "private");
  writeFileSync(join(folder, ".hidden"), "private");
  symlinkSync(join(home, "private.txt"), join(folder, "link"));
  symlinkSync(home, join(folder, "shortcut"));
  const file = join(home, "roots.json");
  const approved: CloudFolder[] = [{ provider: "google", path: folder }];
  writeFileSync(file, JSON.stringify(approved), { mode: 0o600 });
  const app = await startApp({ cloudRoots: cloudSource({ BASED_CLOUD_ROOTS_FILE: file }) });
  cleanup.push(async () => { await app.close(); rmSync(home, { force: true, recursive: true }); });
  const api = app.url + "/cloud/v1";
  const { body } = await get(api + "/roots");
  const root = (body!.roots as { id: string }[])[0]!.id;
  return { app, file, home, folder, root, api };
}

describe("Approved cloud folders", () => {
  it("requires owner access, lists relative paths only and revokes immediately", async () => {
    const { app, api, root, file } = await setup();
    expect((await get(api + "/roots", {})).status).toBe(401);
    const device = await post(app.url + "/devices", { name: "Browser" });
    const mcp = await post(app.url + "/devices/mcp", { name: "MCP" });
    expect((await get(api + "/roots", { Authorization: "Bearer " + mcp.body!.token })).status).toBe(403);
    expect((await get(api + "/roots", { Authorization: "Bearer " + device.body!.token })).body).toEqual({ roots: [{ id: root, name: "Workspace", provider: "google" }] });
    expect((await get(api + "/list?root=" + root)).body!.entries).toEqual([{ name: "Photos", path: "Photos", kind: "folder", size: 0 }]);
    expect((await get(api + "/list?root=" + root + "&path=Photos")).body!.entries).toEqual([{ name: "sample.txt", path: "Photos/sample.txt", kind: "file", size: 5, modifiedMs: expect.any(Number) }]);
    const address = api + "/file?root=" + root + "&path=Photos/sample.txt";
    const read = await fetch(address, { headers: auth });
    expect(await read.text()).toBe("photo");
    writeFileSync(file, "[]");
    expect((await get(address)).status).toBe(404);
  });

  it("rejects traversal, absolute paths, hidden files and symlinks", async () => {
    const { api, root } = await setup();
    for (const path of ["/link", "/Photos/sample.txt", "../private.txt", "shortcut/private.txt", "link", ".hidden", "Photos/../../private.txt", "Photos\\sample.txt"]) {
      expect((await get(api + "/file?root=" + root + "&path=" + encodeURIComponent(path))).status).toBeGreaterThanOrEqual(400);
    }
    expect((await get(api + "/list?root=" + root + "&path=shortcut")).status).toBe(403);
    expect((await get(api + "/list?root=unknown")).status).toBe(404);
  });

  it("creates only confirmed new UTF-8 text files with a valid root, name, size and destination", async () => {
    const { app, api, root, folder, file } = await setup();
    const url = api + "/create-text";
    const data = { root, folder: "Photos", filename: "Notes.md", confirmed: true, text: "Überblick" };
    const mcp = await post(app.url + "/devices/mcp", { name: "MCP" });
    expect((await post(url, data, {})).status).toBe(401);
    expect((await post(url, data, { Authorization: "Bearer " + mcp.body!.token })).status).toBe(403);
    for (const patch of [{ confirmed: false }, { filename: "../a.txt" }, { folder: "shortcut" }, { filename: "x.html" },
      { filename: ".config.txt" }, { text: null }, { text: "a\0b" }, { text: "ä".repeat(65537) }]) {
      expect((await post(url, { ...data, ...patch })).status).toBeGreaterThanOrEqual(400);
    }
    expect((await post(url, data)).status).toBe(201);
    expect((await post(url, { ...data, text: "replace" })).status).toBe(409);
    expect(readFileSync(join(folder, "Photos", "Notes.md"), "utf8")).toBe(data.text);
    writeFileSync(file, "[]");
    expect((await post(url, { ...data, filename: "another.csv" })).status).toBe(404);
  });

  it("saves only explicitly confirmed existing assets, never replacing a file", async () => {
    const { api, root, folder, app } = await setup();
    const content = Buffer.from("a copy");
    const hash = createHash("sha256").update(content).digest("hex");
    const destination = { root, folder: "Photos", filename: "export.txt", hash, confirmed: true };
    const save = (patch: object) => post(api + "/save", { ...destination, ...patch });
    expect((await save({})).status).toBe(404);
    await app.assets.write(hash, 0, content.length, content);
    for (const patch of [{ confirmed: false }, { filename: "../export" }, { folder: "/Photos" }, { folder: "shortcut" }, { folder: ".." }, { filename: ".secret" }, { hash: "bad" }]) {
      expect((await save(patch)).status).toBeGreaterThanOrEqual(400);
    }
    expect(readdirSync(join(folder, "Photos"))).toEqual(["sample.txt"]);
    expect((await save({ filename: "sample.txt" })).status).toBe(409);
    expect(readFileSync(join(folder, "Photos", "sample.txt"), "utf8")).toBe("photo");
    const results = await Promise.all([save({}), save({})]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 201)?.body).toEqual({ path: "Photos/export.txt", size: 6 });
    expect(readFileSync(join(folder, "Photos", "export.txt"))).toEqual(content);
    expect(readFileSync(app.assets.locate(hash)!.path)).toEqual(content);
  });

  it("leaves no unfinished copy behind and keeps an existing file", async () => {
    const { folder } = await setup();
    const photos = join(folder, "Photos");
    await expect(createCloudCopy(folder, "Photos", "scan.pdf", { not: "bytes" } as unknown as Buffer)).rejects.toThrow();
    expect(readdirSync(photos)).toEqual(["sample.txt"]);
    await expect(createCloudCopy(folder, "Photos", "sample.txt", Buffer.from("other"))).rejects.toThrow();
    expect(readFileSync(join(photos, "sample.txt"), "utf8")).toBe("photo");
  });
});
