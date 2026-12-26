// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// kDrive am Server (Elijá, 26.12.2026): Agenten lesen, legen ab und bearbeiten; jede Änderung wartet auf Zustimmung.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentStore, answerToolRequest, type ToolHost } from "@based/brain";
import { afterEach, describe, expect, it } from "vitest";
import { approvedKDriveTools, kDriveTools } from "../src/kdrive-tools.js";
import { SharedAccounts } from "../src/shared-accounts.js";
import { FakeKDrive } from "./fake-kdrive.js";
import { startApp, TOKEN } from "./helpers.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

const headers = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };
const send = async (url: string, method = "GET", body?: unknown) => {
  const r = await fetch(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const login = { driveID: "123456", email: "me@example.org", password: "app-secret" };
const tree = () => new FakeKDrive().put("Offers/").put("Offers/Berlin.md", "# Offer\nTotal: 100 EUR\nDue: Friday\n").put("Notes.txt", "Hello");

async function setup(use = { chat: false, agents: true }) {
  const drive = tree();
  const shared = new SharedAccounts({ fetch: drive.fetch });
  const app = await startApp({ scheduleEvery: false, shared });
  cleanup.push(() => app.close());
  expect((await send(`${app.url}/connections/v1/kdrive`, "PUT", { ...login, ...use })).status).toBe(200);
  drive.log.length = 0;
  const agents = new AgentStore(app.sync.store);
  return { drive, shared, app, agents, at: `${app.url}/connections/v1` };
}
async function client(url: string) {
  const c = new Client({ name: "claude-code", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  cleanup.push(() => c.close());
  const call = async (name: string, args: Record<string, unknown>) => ((await c.callTool({ name, arguments: { source: "kdrive", ...args } })) as { content: { text: string }[] }).content.map((x) => x.text).join("\n");
  return { call, names: async () => (await c.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("cloud_drive_")) };
}
async function until(f: () => unknown) {
  const end = Date.now() + 5000;
  while (!f()) { if (Date.now() > end) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 20)); }
}
const running = (agents: AgentStore, extra: object = {}) => agents.createRun({ kind: "schedule", status: "running", title: "Files", ...extra } as Parameters<AgentStore["createRun"]>[0]).id;
const all = ["cloud_drive_list", "cloud_drive_read_text", "cloud_drive_create_text", "cloud_drive_edit_text"];

describe("kDrive am Server: Anmeldung", () => {
  it("prüft die Anmeldung, bevor sie liegt, und gibt das Passwort nie heraus", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-kdrive-"));
    cleanup.push(() => rmSync(dir, { recursive: true }));
    const file = join(dir, "c.json"), keyFile = join(dir, "c.key"), drive = tree();
    const open = () => new SharedAccounts({ file, keyFile, fetch: drive.fetch });
    const shared = open();
    const app = await startApp({ scheduleEvery: false, shared });
    cleanup.push(() => app.close());
    const at = `${app.url}/connections/v1`;
    expect((await send(at)).body.kdrive).toBeNull();
    expect(await send(`${at}/kdrive`, "PUT", { ...login, password: "wrong" })).toMatchObject({ status: 400, body: { error: expect.stringContaining("did not accept") } });
    expect((await send(`${at}/kdrive`, "PUT", { ...login, driveID: "evil.example" })).status).toBe(400);
    expect((await send(at)).body.kdrive).toBeNull();
    const saved = await send(`${at}/kdrive`, "PUT", login);
    expect(saved.body).toEqual({ driveID: "123456", email: "me@example.org", chat: false, agents: false, signIn: false });
    // Eine falsche Anmeldung ersetzt keine, die funktioniert.
    await send(`${at}/kdrive`, "PUT", { ...login, password: "wrong" });
    expect(JSON.stringify((await send(at)).body) + readFileSync(file, "utf8")).not.toContain("app-secret");
    expect((await send(`${at}/kdrive/access`, "PUT", { agents: true })).body).toMatchObject({ agents: true, chat: false });
    // Nach einem Neustart liegt alles noch da.
    const later = open();
    expect(later.kDrive()).toMatchObject({ driveID: "123456", agents: true });
    expect((await later.withKDrive((d) => d.list(""))).map((e) => e.name)).toEqual(["Offers", "Notes.txt"]);
    expect((await send(`${at}/kdrive`, "DELETE")).status).toBe(200);
    expect((await send(at)).body.kdrive).toBeNull();
    expect((await send(`${at}/kdrive/list`)).status).toBe(404);
  });

  it("Dateiansicht: Ordner, Datei, Hochladen ohne zu ersetzen; ein Pfad führt nie aus dem Drive", async () => {
    const { at, drive } = await setup();
    expect((await send(`${at}/kdrive/list?folder=Offers`)).body).toMatchObject({ entries: [{ id: "Offers/Berlin.md", name: "Berlin.md", folder: false, size: 35 }] });
    const got = await fetch(`${at}/kdrive/file?path=Notes.txt`, { headers });
    expect([await got.text(), got.headers.get("content-type"), got.headers.get("content-disposition")]).toEqual(["Hello", "application/octet-stream", "attachment"]);
    const upload = (path: string) => fetch(`${at}/kdrive/file?path=${encodeURIComponent(path)}`, { method: "POST", headers, body: "new" });
    expect((await upload("Offers/Ö 1.txt")).status).toBe(200);
    expect(drive.text("Offers/Ö 1.txt")).toBe("new");
    expect((await upload("notes.TXT")).status).toBe(412);
    expect(drive.text("Notes.txt")).toBe("Hello");
    drive.log.length = 0;
    for (const bad of ["../x", "a//b", "/etc", "Offers/..", "a\\b"]) expect((await upload(bad)).status).toBe(400);
    expect(drive.log).toEqual([]);
  });

  it("nimmt kDrive die Anmeldung nicht mehr an, steht das da, bis es wieder geht", async () => {
    const { at, drive } = await setup();
    drive.password = "changed";
    expect(await send(`${at}/kdrive/list`)).toEqual({ status: 409, body: { error: "Sign in again.", signIn: true } });
    expect((await send(at)).body.kdrive).toMatchObject({ signIn: true });
    drive.password = "app-secret";
    expect((await send(`${at}/kdrive/list`)).status).toBe(200);
    expect((await send(at)).body.kdrive).toMatchObject({ signIn: false });
  });
});

describe("kDrive am Server: Agenten", () => {
  it("ein Lauf liest; Anlegen und Ändern passiert erst nach der Zustimmung", async () => {
    const { app, drive, agents } = await setup();
    const c = await client(`${app.url}/mcp?run=${running(agents)}`);
    expect(await c.names()).toEqual(all);
    expect(await c.call("cloud_drive_list", {})).toContain('"Offers"');
    expect(await c.call("cloud_drive_read_text", { id: "Offers/Berlin.md" })).toContain("Total: 100 EUR");

    expect(await c.call("cloud_drive_create_text", { folder: "Offers", name: "Summary.md", text: "Berlin pays 100." })).toContain("Asked the user");
    expect(await c.call("cloud_drive_edit_text", { id: "Offers/Berlin.md", edits: [{ old_text: "100 EUR", new_text: "120 EUR" }] })).toContain("Asked the user");
    expect(drive.log.filter((l) => l.startsWith("PUT"))).toEqual([]);
    const asked = agents.runs().filter((r) => r.data.approval);
    expect(asked.map((r) => r.data.title).sort()).toEqual(["Change “Berlin.md” in kDrive", "Create “Summary.md” in kDrive"]);
    for (const r of asked) answerToolRequest(app.sync.store, r.id, true);
    await until(() => asked.every((r) => agents.run(r.id)?.data.status === "done"));
    expect(drive.text("Offers/Summary.md")).toBe("Berlin pays 100.");
    expect(drive.text("Offers/Berlin.md")).toBe("# Offer\nTotal: 120 EUR\nDue: Friday\n");
  });

  it("nach „Deny“ bleibt alles, wie es war", async () => {
    const { app, drive, agents } = await setup();
    const c = await client(`${app.url}/mcp?run=${running(agents)}`);
    await c.call("cloud_drive_create_text", { name: "No.md", text: "x" });
    answerToolRequest(app.sync.store, agents.runs().find((r) => r.data.approval)!.id, false);
    await new Promise((r) => setTimeout(r, 150));
    expect(drive.files.has("No.md")).toBe(false);
  });

  it("eine Zustimmung gilt nur für die Fassung und das Drive, nach denen gefragt wurde", async () => {
    const { app, drive, shared, agents } = await setup();
    const c = await client(`${app.url}/mcp?run=${running(agents)}`);
    const ask = async () => {
      await c.call("cloud_drive_edit_text", { id: "Notes.txt", edits: [{ old_text: "Hello", new_text: "Bye" }] });
      return agents.runs().find((r) => r.data.approval)!.id;
    };
    const refused = async (id: string) => { answerToolRequest(app.sync.store, id, true); await until(() => agents.run(id)?.data.status === "failed"); return agents.run(id)!.data.result; };
    let id = await ask();
    drive.put("Notes.txt", "Hello from someone else");
    expect(await refused(id)).toContain("changed since it was read");
    expect(drive.text("Notes.txt")).toBe("Hello from someone else");

    id = await ask();
    const other = new FakeKDrive("999").put("Notes.txt", "Hello from someone else");
    (shared as unknown as { request: typeof fetch }).request = other.fetch;
    await shared.putKDrive({ ...login, driveID: "999" }, { chat: false, agents: true });
    expect(await refused(id)).toContain("another kDrive");
    expect(other.text("Notes.txt")).toBe("Hello from someone else");
  });

  it("ändert sich die Datei zwischen Prüfen und Schreiben, gewinnt die fremde Änderung", async () => {
    const { shared, drive } = await setup();
    const host = kDriveTools(shared, () => true)!;
    const input = await host.settle!("cloud_drive_edit_text", { source: "kdrive", id: "Notes.txt", edits: [{ old_text: "Hello", new_text: "Bye" }] });
    drive.afterRead = () => drive.put("Notes.txt", "Someone else was faster");
    expect(await host.call("cloud_drive_edit_text", input)).toMatchObject({ isError: true, text: expect.stringContaining("Nothing was saved") });
    expect(drive.text("Notes.txt")).toBe("Someone else was faster");
  });

  it("ohne eindeutige Fassung von kDrive wird keine Datei geändert, und danach auch nicht gefragt", async () => {
    const { shared, drive } = await setup();
    const host = kDriveTools(shared, () => true)!;
    const raw = { source: "kdrive", id: "Notes.txt", edits: [{ old_text: "Hello", new_text: "Bye" }] };
    const input = await host.settle!("cloud_drive_edit_text", raw), before = drive.text("Notes.txt");
    for (const etags of [false, "weak"] as const) {
      drive.etags = etags;
      await expect(host.settle!("cloud_drive_edit_text", raw)).rejects.toThrow("cannot be changed safely");
      // Die Fassung fehlt erst nach der Zustimmung, und jemand ändert die Datei genau dann.
      drive.afterRead = () => drive.put("Notes.txt", before + "!");
      expect((await host.call("cloud_drive_edit_text", input)).isError).toBe(true);
      expect(drive.text("Notes.txt")).toBe(before + "!");
      drive.put("Notes.txt", before!);
    }
    expect(drive.log.filter((l) => l.startsWith("PUT"))).toEqual([]);
  });

  it("abgeschaltet oder abgemeldet, während noch geprüft wird: es wird nichts mehr geschrieben", async () => {
    const { shared, drive } = await setup();
    const host = approvedKDriveTools(shared);
    const make = await host.settle!("cloud_drive_create_text", { source: "kdrive", name: "Late.md", text: "x" });
    const edit = await host.settle!("cloud_drive_edit_text", { source: "kdrive", id: "Notes.txt", edits: [{ old_text: "Hello", new_text: "Bye" }] });
    const before = drive.text("Notes.txt");
    for (const stop of [() => { shared.setKDriveUse({ agents: false }); }, () => { shared.removeKDrive(); }]) {
      drive.afterList = stop;
      expect((await host.call("cloud_drive_create_text", make)).isError).toBe(true);
      await shared.putKDrive(login, { chat: false, agents: true });
      drive.afterRead = stop;
      expect((await host.call("cloud_drive_edit_text", edit)).isError).toBe(true);
      await shared.putKDrive(login, { chat: false, agents: true });
    }
    expect(drive.log.filter((l) => l.startsWith("PUT"))).toEqual([]);
    expect(drive.files.has("Late.md")).toBe(false);
    expect(drive.text("Notes.txt")).toBe(before);
  });

  it("der Schalter, die Liste des Agenten und das Ende des Laufs gelten sofort", async () => {
    const { app, at, agents } = await setup({ chat: false, agents: false });
    const id = running(agents);
    const c = await client(`${app.url}/mcp?run=${id}`);
    expect(await c.names()).toEqual([]);
    await send(`${at}/kdrive/access`, "PUT", { agents: true });
    expect(await c.names()).toEqual(all);
    agents.saveMain((d) => { d.permissions.rules = "deny based.cloud_drive_edit_text"; });
    expect(await c.call("cloud_drive_edit_text", { id: "Notes.txt", edits: [{ old_text: "Hello", new_text: "Bye" }] })).toContain("Not allowed by the permission rules");
    agents.saveMain((d) => { d.connections = ["other"]; });
    expect(await c.names()).toEqual([]);
    agents.saveMain((d) => { d.connections = ["kdrive"]; });
    expect(await c.names()).toHaveLength(4);
    agents.updateRun(id, { status: "done" });
    expect(await c.names()).toEqual([]);
  });

  it("abgeschaltet nach der Frage: die Zustimmung bewirkt nichts mehr", async () => {
    const { app, at, drive, agents } = await setup();
    const c = await client(`${app.url}/mcp?run=${running(agents)}`);
    await c.call("cloud_drive_create_text", { name: "Late.md", text: "x" });
    await send(`${at}/kdrive/access`, "PUT", { agents: false });
    const id = agents.runs().find((r) => r.data.approval)!.id;
    answerToolRequest(app.sync.store, id, true);
    await until(() => agents.run(id)?.data.status === "failed");
    expect(drive.files.has("Late.md")).toBe(false);
  });

  it("ein Chat liest nur, und nur mit seinem eigenen Schalter; fremde MCP-Programme sehen nichts", async () => {
    const { app, at } = await setup();
    const chat = await client(`${app.url}/mcp?connections=chat`);
    expect(await chat.names()).toEqual([]);
    await send(`${at}/kdrive/access`, "PUT", { chat: true });
    expect(await chat.names()).toEqual(all.slice(0, 2));
    expect(await (await client(`${app.url}/mcp`)).names()).toEqual([]);
  });
});

describe("kDrive am Server: Werkzeuge", () => {
  const settle = async (host: ToolHost, name: string, args: object) => host.settle!(name, { source: "kdrive", ...args } as never).then((v) => v, (e: Error) => e.message);
  it("lehnt ab, was keine klare Änderung ist, bevor gefragt wird", async () => {
    const { shared, drive } = await setup();
    drive.put("Twice.txt", "a a").put("Photo.jpg", new Uint8Array([0xff, 0xd8, 0, 1]));
    const host = kDriveTools(shared, () => true)!;
    const edit = (id: string, old_text: string, new_text = "x") => settle(host, "cloud_drive_edit_text", { id, edits: [{ old_text, new_text }] });
    expect(await edit("Twice.txt", "a")).toContain("more than once");
    expect(await edit("Twice.txt", "b")).toContain("not in the file");
    expect(await edit("Twice.txt", "a a", "a a")).toContain("change nothing");
    expect(await edit("Photo.jpg", "x")).toContain("not a plain text file");
    expect(await edit("../secret", "x")).toContain("Use an id from the list");
    expect(await edit("Missing.txt", "x")).toContain("no longer in kDrive");
    const create = (name: string, folder = "") => settle(host, "cloud_drive_create_text", { folder, name, text: "x" });
    expect(await create("notes.txt")).toContain("already exists");
    for (const bad of ["run.sh", "../a.md", ".hidden.md", "a/b.md", "a\u202Etxt.md", " a.md"]) expect(await create(bad)).toContain("Choose a file name");
    expect(await create("a.md", "Nowhere")).toContain("no longer in kDrive");
    expect(drive.log.filter((l) => l.startsWith("PUT"))).toEqual([]);
    expect(host.asks!("cloud_drive_edit_text")).toBe(true);
    expect(host.asks!("cloud_drive_create_text")).toBe(true);
    expect(host.specs.map((s) => s.name).some((n) => /delete|move|trash/.test(n))).toBe(false);
  });

  it("ohne vorherige Rückfrage wird nichts geschrieben; BOM und Zeilenenden bleiben", async () => {
    const { shared, drive } = await setup();
    drive.put("Win.csv", "\uFEFFa;b\r\n1;2\r\n");
    const host = kDriveTools(shared, () => true)!;
    const raw = { source: "kdrive", id: "Win.csv", edits: [{ old_text: "1;2", new_text: "1;3" }] };
    expect((await host.call("cloud_drive_edit_text", raw)).isError).toBe(true);
    const input = await host.settle!("cloud_drive_edit_text", { ...raw, version: "made up", drive: "999" });
    expect(await host.call("cloud_drive_edit_text", input)).toMatchObject({ isError: false });
    expect(drive.text("Win.csv")).toBe("\uFEFFa;b\r\n1;3\r\n");
    expect((await host.call("cloud_drive_create_text", { source: "kdrive", name: "A.md", text: "x" })).isError).toBe(true);
    expect(drive.files.has("A.md")).toBe(false);
  });

  it("lange Listen und Texte kommen in Teilen", async () => {
    const { shared, drive } = await setup();
    for (let i = 0; i < 120; i++) drive.put(`Many/${String(i).padStart(3, "0")}.txt`, "x");
    drive.put("Many/").put("Long.txt", "😀".repeat(12_001) + "end");
    const host = kDriveTools(shared, () => true)!;
    const get = async (name: string, args: object) => JSON.parse((await host.call(name, { source: "kdrive", ...args } as never)).text) as { entries: unknown[]; next?: string; text: string; nextPage?: number; nextOffset?: number };
    const first = await get("cloud_drive_list", { folder: "Many" });
    expect([first.entries.length, first.next]).toEqual([100, "100"]);
    const rest = await get("cloud_drive_list", { folder: "Many", cursor: first.next });
    expect([rest.entries.length, rest.next]).toEqual([20, undefined]);
    const one = await get("cloud_drive_read_text", { id: "Long.txt" });
    const two = await get("cloud_drive_read_text", { id: "Long.txt", page: one.nextPage, offset: one.nextOffset });
    expect(one.text + two.text).toBe(drive.text("Long.txt"));
    expect(two.nextPage).toBeUndefined();
  });
});
