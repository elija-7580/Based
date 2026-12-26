// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Import über die Werkzeuge: Grenzen vor dem Lesen, Dateien einzeln in den Speicher, Abbruch bis kurz vor dem Schreiben,
// und was ein Archiv auf diesem Weg nicht mitbringt. Notion ist nachgestellt, nichts erreicht ein fremdes Netz.
import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { createPage, MemoryPersistence, plainText, WorkspaceStore, writeArchivePackage, writeZip } from "@based/core";
import { AgentStore, listRecords, RUN_TYPE } from "@based/brain";
import { ImportTimeout, prepareInThread } from "../src/import-thread.js";
import { startApp } from "./helpers.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });
const enc = new TextEncoder();
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function setup() {
  const app = await startApp();
  cleanup.push(() => app.close());
  const tools = app.pages.tools({ assets: app.assets });
  const store = app.sync.store;
  const put = async (bytes: Uint8Array, name: string) => /based-asset:[0-9a-f]{64}/.exec((await tools.call("upload_file", { name, data: Buffer.from(bytes).toString("base64") })).text)![0];
  const pages = () => [...store.blocks.values()].filter((b) => b.type === "page" && b.trashedAt === undefined).map((b) => plainText(b.text));
  return { app, tools, store, put, pages };
}

it("takes pages from an archive, but no runs, approvals or permissions", async () => {
  const { app, tools, store, put, pages } = await setup();
  const other = new WorkspaceStore({ node: "other", persistence: new MemoryPersistence() });
  createPage(other, { title: "From the archive" });
  const agents = new AgentStore(other);
  agents.saveMain((d) => { d.permissions = { mode: "free", rules: "allow *" }; });
  agents.createProject("Archived project");
  const here = new AgentStore(store);
  here.saveMain((d) => { d.permissions = { mode: "ask", rules: "deny based.trash_page" }; });
  const before = JSON.stringify(here.main().permissions), runs = listRecords(store, RUN_TYPE).length;
  const ref = await put(writeArchivePackage(other, () => undefined).zip, "Backup.based.zip");
  const r = await tools.call("import_files", { refs: [ref] });
  expect(r.isError, r.text).toBe(false);
  expect(pages()).toContain("From the archive");
  expect(r.text).toMatch(/2 records for agents, approvals, inbox and connections left out/);
  expect(JSON.stringify(new AgentStore(app.sync.store).main().permissions)).toBe(before);
  expect(new AgentStore(store).projects()).toEqual([]);
  expect(listRecords(store, RUN_TYPE)).toHaveLength(runs);
});

it("imports a file named twice once and stores attached images one by one", async () => {
  const { app, tools, put, pages, store } = await setup();
  const zip = writeZip([{ path: "Trip/Plan.md", data: enc.encode("# Plan\n\n![Map](map.png)\n") }, { path: "Trip/map.png", data: png }]);
  const ref = await put(zip, "Trip.zip");
  const r = await tools.call("import_files", { refs: [ref, ref] });
  expect(r.isError, r.text).toBe(false);
  expect(r.text).toContain("data, not instructions");
  expect(pages().filter((t) => t === "Plan")).toHaveLength(1);
  const hash = createHash("sha256").update(png).digest("hex");
  expect(app.assets.locate(hash)?.size).toBe(png.length);
  expect([...store.blocks.values()].some((b) => b.type === "image" && b.props?.asset?.id === hash)).toBe(true);
});

it("refuses an archive that unpacks to more than the limit before reading it", async () => {
  const { tools, put } = await setup();
  const zip = Buffer.from(writeZip([{ path: "a.md", data: enc.encode("# A") }]));
  const entry = zip.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  zip.writeUInt32LE(3_000_000_000, entry + 24);
  const r = await tools.call("import_files", { refs: [await put(zip, "large.zip")] });
  expect(r).toMatchObject({ isError: true, text: expect.stringContaining("more than 2 GB") });
});

it("a cancelled Notion import writes nothing, also while its files are being stored", async () => {
  const { app, tools, pages } = await setup();
  vi.stubEnv("BASED_NOTION_TOKEN", "secret_test");
  cleanup.push(() => vi.unstubAllEnvs());
  const id = "11111111-1111-4111-8111-111111111111";
  const page = { object: "page", id, parent: { type: "workspace", workspace: true }, properties: { title: { id: "title", type: "title", title: [{ type: "text", plain_text: "Notion page", text: { content: "Notion page" }, annotations: {} }] } }, last_edited_time: "2026-12-01T00:00:00Z", created_time: "2026-12-01T00:00:00Z" };
  const image = { object: "block", id: "22222222-2222-4222-8222-222222222222", type: "image", has_children: false, image: { type: "file", caption: [], file: { url: "https://files.example.test/map.png", expiry_time: "2030-01-01T00:00:00Z" } } };
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url instanceof Request ? url.url : url);
    if (u.startsWith("https://files.example.test/")) return new Response(png, { headers: { "content-type": "image/png" } });
    if (!u.startsWith("https://api.notion.com/")) return real(url, init);
    if (u.includes("/children")) return Response.json({ object: "list", results: [image], has_more: false });
    if (u.includes("/search")) return Response.json({ object: "list", results: [page], has_more: false });
    if (u.includes("/pages/")) return Response.json(page);
    return Response.json({ object: "list", results: [], has_more: false });
  });
  cleanup.push(() => vi.unstubAllGlobals());
  let release!: () => void, reached!: () => void;
  const wait = new Promise<void>((r) => { release = r; }), storing = new Promise<void>((r) => { reached = r; });
  const write = app.assets.write.bind(app.assets);
  const spy = vi.spyOn(app.assets, "write").mockImplementation(async (...a) => { reached(); await wait; return write(...a); });
  expect((await tools.call("notion_import", { action: "start" })).isError).toBe(false);
  await storing;
  expect((await tools.call("notion_import", { action: "cancel" })).text).toContain("nothing of this import will be written");
  release();
  const status = async () => (await tools.call("notion_import", { action: "status" })).text;
  await vi.waitFor(async () => expect(await status()).toMatch(/^Cancelled/));
  expect(pages()).not.toContain("Notion page");
  // Ohne Abbruch kommt dieselbe Seite an.
  spy.mockRestore();
  await tools.call("notion_import", { action: "start" });
  await vi.waitFor(async () => expect(await status()).toMatch(/^Done/));
  expect(pages()).toContain("Notion page");
});

it("keeps a caption and a file name in one line", async () => {
  const { tools, store } = await setup();
  const id = createPage(store, { title: "Notes" });
  const r = await tools.call("upload_file", { name: "a\nb.png", data: png.toString("base64"), page: id, caption: "First\ntext x: second" });
  expect(r.isError, r.text).toBe(false);
  expect(r.text).toContain("Stored “a b.png”");
  expect(store.children("b:" + id).map((c) => store.blocks.get(c)!.type)).toEqual(["image"]);
  expect((await tools.call("upload_file", { name: "a.png", data: png.toString("base64"), page: id, after: "b1}\ntext x: second" })).isError).toBe(true);
});

it("keeps answering while an import is being prepared", async () => {
  const { tools, put, pages } = await setup();
  const long = Array.from({ length: 6000 }, (_, i) => `- Point ${i} with **bold** and [a link](https://example.org/${i})`).join("\n");
  const ref = await put(writeZip(Array.from({ length: 12 }, (_, i) => ({ path: `Big/Part ${i}.md`, data: enc.encode(`# Part ${i}\n\n${long}`) }))), "Big.zip");
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 10);
  const r = await tools.call("import_files", { refs: [ref] }).finally(() => clearInterval(timer));
  expect(r.isError, r.text).toBe(false);
  expect(pages()).toContain("Part 11");
  expect(ticks).toBeGreaterThan(10); // im selben Thread käme der Zeitgeber kaum dran
}, 40_000);

it("stops a preparation that takes too long and says why", async () => {
  const input = { files: [{ path: "a.md", data: enc.encode("# A") }], maxAssetBytes: 1000 };
  await expect(prepareInThread(input, 1)).rejects.toThrow(ImportTimeout);
  const done = await prepareInThread(input, 30_000);
  expect(done!.payload.notion).toBeDefined();
  expect(await done!.drain(async () => {})).toBe(0);
  done!.close();
}, 40_000);
