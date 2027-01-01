// BSD-159/BSD-74/BSD-77: Chats und Agent-Werkzeuge über die Worker-Schnittstelle (Host + Client über einen Testkanal,
// node:sqlite): Werkzeug-Änderungen sind ein Undo-Schritt, Transkripte überleben einen Neustart, Chat-Liste folgt.
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import "./features.js"; // schon übersetzt, bevor die Uhr eines Tests läuft (der Host lädt ihn sonst erst im Test)
import type { Endpoint, Event, RequestMessage } from "./protocol.js";

let hosts: StoreHost[] = [];
const dirs: string[] = [];
afterEach(() => {
  hosts.forEach((h) => h.stop());
  hosts = [];
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(file: string) {
  const toHost = new Set<(e: { data: RequestMessage }) => void>();
  const toClient = new Set<(e: { data: Event }) => void>();
  const end: Endpoint<Event, RequestMessage> = {
    postMessage: (m) => setTimeout(() => toHost.forEach((f) => f({ data: structuredClone(m) }))),
    addEventListener: (_t, f) => toClient.add(f),
    removeEventListener: (_t, f) => toClient.delete(f),
  };
  const db = openNodeDatabase(file);
  const host = new StoreHost({
    post: (e) => { const c = structuredClone(e); setTimeout(() => toClient.forEach((f) => f({ data: c }))); },
    open: async ({ device }) => ({ ...openWorkspace(db, { device }), persistent: true }),
    defer: (fn) => setTimeout(fn, 0),
  });
  hosts.push(host);
  let q = Promise.resolve();
  toHost.add((e) => { q = q.then(() => host.handle(e.data)); });
  return { host, client: new StoreClient(end) };
}

const settle = () => new Promise((r) => setTimeout(r, 10));

describe("Chat über den Store-Worker", () => {
  it("Werkzeug legt Seite an (ein Undo-Schritt), Transkript und Liste überleben einen Neustart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-chat-"));
    dirs.push(dir);
    const file = join(dir, "w.sqlite");
    const a = setup(file);
    await a.client.init({});
    const catalog = await a.client.chatToolSpecs();
    expect(catalog.write).toContain("create_page");
    const chat = await a.client.chatCreate();
    const r = await a.client.chatTool("create_page", { title: "From agent", markdown: "one\n\ntwo" });
    expect(r.isError).toBe(false);
    await settle();
    const page = [...a.client.getState().titles].find(([, title]) => title === "From agent")![0];
    const linked = await a.client.chatTool("open_link", { link: "based://page/" + page });
    expect(linked.isError).toBe(false);
    expect(linked.text).toContain("two");
    expect((await a.client.chatTool("open_link", { link: "based://page/missing" })).isError).toBe(true);
    await a.client.chatSave(chat.id, 0, [{ type: "userMessage", text: "make it" }, { type: "toolUse", id: "c", name: "create_page", input: { title: "From agent" } }, { type: "toolResult", id: "c", output: r.text, isError: false }, { type: "usage", inputTokens: 10, outputTokens: 5, costUSD: 0.001, estimated: true }, { type: "result", text: "", isError: false }]);
    await settle();
    expect(a.client.getState().chats?.map((c) => c.title)).toEqual(["make it"]);
    // ⌘Z (Befehl undo) nimmt die Seite samt Inhalt zurück – in einem Schritt; der Chat bleibt
    expect(await a.client.command({ op: "undo" })).toBe("Agent: create page");
    await settle();
    expect([...a.client.getState().titles.values()]).not.toContain("From agent");
    expect((await a.client.chatLoad(chat.id)).events).toHaveLength(5);
    a.host.stop();

    const b = setup(file);
    await b.client.init({});
    const list = await b.client.chatList();
    expect(list.map((c) => [c.title, c.usage.inputTokens + c.usage.outputTokens])).toEqual([["make it", 15]]);
    const loaded = await b.client.chatLoad(chat.id);
    expect(loaded.events[1]).toEqual({ type: "toolUse", id: "c", name: "create_page", input: { title: "From agent" } });
    await b.client.chatDelete(chat.id);
    await settle();
    expect(b.client.getState().chats).toEqual([]);
    expect(await b.client.chatImportLegacy()).toEqual([]);
  });
});

it("does not overwrite a newer turn with a stale append or streaming save", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-chat-"));
  dirs.push(dir);
  const { client } = setup(join(dir, "w.sqlite"));
  await client.init({});
  const { id } = await client.chatCreate();
  await client.chatSave(id, 0, [{ type: "userMessage", text: "other window" }], undefined, 0);
  await expect(client.chatSave(id, 0, [{ type: "userMessage", text: "stale" }], undefined, 0)).rejects.toThrow("changed elsewhere");
  expect((await client.chatLoad(id)).events).toEqual([{ type: "userMessage", text: "other window" }]);
});

it("manual actions use a separate catalog and never grant model access", async () => {
  const dir = mkdtempSync(join(tmpdir(), "based-jobs-"));
  dirs.push(dir);
  const { client } = setup(join(dir, "w.sqlite"));
  await client.init({});
  const input = { title: "Release notes", text: "Worked on search" };
  expect((await client.workspaceJob("add_log", input)).isError).toBe(false);
  expect((await client.chatTool("add_log", input)).isError).toBe(true);
  expect((await client.workspaceJob("notify_user", { body: "Review" })).isError).toBe(false);
  expect((await client.workspaceJob("update_run", { id: "missing", status: "done" })).isError).toBe(true);
  expect((await client.workspaceJob("recall", { query: "Release" })).isError).toBe(false);
  expect((await client.workspaceJob("update_rows", { rows: [] }, { preview: true })).text).toBe("");
});
