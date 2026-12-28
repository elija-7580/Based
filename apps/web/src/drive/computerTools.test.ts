// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import { computerBinding, grants, setGrant, setGrants, CHAT, agentKey } from "./computerAccess.js";
import { saveComputer } from "./computer.js";
import { computerTools } from "./computerTools.js";

const mocks = vi.hoisted(() => ({
  server: vi.fn(async () => ({ url: "https://mac.example", token: "auth" })),
  ask: vi.fn(async () => true),
}));
vi.mock("../mail/store.js", () => ({ serverAccess: mocks.server }));
vi.mock("../shell/prompts.js", () => ({ askUser: mocks.ask }));
const pdf = vi.hoisted(() => ({ pages: [] as string[] }));
vi.mock("./aiTools.js", () => ({ pdfText: async (_: ArrayBuffer, page: number) => ({ pages: [pdf.pages[page - 1]], pageCount: pdf.pages.length }) }));
const client = { getState: () => ({ status: { state: "ready" } }) } as unknown as StoreClient;
const root = "1".repeat(24), google = "2".repeat(24), chat = { chat: true } as const;
const request = vi.fn(async (path: string, opts: RequestInit) => {
  const url = new URL(path);
  if (url.pathname.endsWith("/roots")) return Response.json({ roots: [
    { id: root, name: "Clients", provider: "icloud" }, { id: google, name: "Plans", provider: "google" },
  ] });
  if (url.pathname.endsWith("/list")) {
    const path = url.searchParams.get("path");
    return Response.json({ entries: path ? [{ path: "Orbit/Notes.md", name: "Notes.md", size: 15, kind: "file", modifiedMs: 1767225600000 }, { path: "Orbit/Plan.pdf", name: "Plan.pdf", size: 15, kind: "file", modifiedMs: 1767225600000 }]
      : [{ path: "Orbit", name: "Orbit", kind: "folder" }] });
  }
  if (url.pathname.endsWith("/file")) return new Response("Report for Mars");
  if (url.pathname.endsWith("/create-text") && opts.method === "POST") return Response.json({ ok: true });
  throw Error("Unexpected request");
});
describe("approved computer folders", () => {
  let key: string;
  beforeEach(async () => {
    const entries = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => entries.get(k), setItem: (k: string, v: string) => entries.set(k, v), removeItem: (k: string) => entries.delete(k) });
    vi.stubGlobal("fetch", request);
    mocks.server.mockResolvedValue({ url: "https://mac.example", token: "auth" });
    key = (await computerBinding())!.key;
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
  it("saves a confirmed copy only on the server whose folder was shown", async () => {
    const shown = { url: "https://mac.example", token: "auth" };
    mocks.server.mockResolvedValue({ url: "https://other.example", token: "auth" });
    request.mockClear();
    await expect(saveComputer(root + "/Orbit", "Notes.md", "hash", shown)).rejects.toThrow("Server changed.");
    expect(request).not.toHaveBeenCalled();
  });
  it("exposes no tools by default and applies separate chat, agent and project restrictions", async () => {
    expect(await computerTools(client, chat)).toBeUndefined();
    setGrant(key, CHAT, root, "read");
    setGrant(key, agentKey("agent"), google, "read");
    expect(await computerTools(client, { agentID: "other" })).toBeUndefined();
    expect(await computerTools(client, { agentID: "agent", project: { status: "active", v: 1, createdAt: 1, connections: [] } })).toBeUndefined();
    const host = (await computerTools(client, { agentID: "agent" }))!;
    const listing = await host.call("computer_list", {});
    expect(listing.text).toContain("Plans");
    expect(listing.text).not.toContain("Clients");
    expect(host.specs.map(s => s.name)).not.toContain("computer_create_text");
    expect((await host.call("computer_list", { folder: root })).isError).toBe(true);
    expect((await host.call("computer_create_text", { folder: google, filename: "x.txt", text: "Hello" })).isError).toBe(true);
    expect(mocks.ask).not.toHaveBeenCalled();
  });
  it("finds nested files in iCloud, reads only listed items and revokes immediately", async () => {
    setGrant(key, CHAT, root, "read");
    const host = (await computerTools(client, chat))!;
    const id = root + "/Orbit/Notes.md";
    await host.call("computer_list", {});
    expect((await host.call("computer_read", { id })).isError).toBe(true);
    expect((await host.call("computer_search", { folder: root, query: "NotEs" })).text).toContain(id);
    expect((await host.call("computer_read", { id })).text).toContain("Report for Mars");
    setGrant(key, CHAT, root, "off");
    expect((await host.call("computer_read", { id })).isError).toBe(true);
    expect(grants(key, CHAT).size).toBe(0);
  });
  it("requires confirmation of new text and rechecks permissions after the dialog", async () => {
    setGrant(key, CHAT, root, "create");
    const host = (await computerTools(client, chat))!;
    await host.call("computer_list", {});
    const draft = { folder: root, filename: "Notes.md", text: "Next steps" };
    expect(host.isWrite("computer_create_text")).toBe(true);
    expect((await host.call("computer_create_text", { ...draft, filename: "../Notes.md" })).isError).toBe(true);
    expect(mocks.ask).not.toHaveBeenCalled();
    mocks.ask.mockResolvedValueOnce(false);
    expect((await host.call("computer_create_text", draft)).isError).toBe(true);
    mocks.ask.mockImplementationOnce(async () => { setGrant(key, CHAT, root, "off"); return true; });
    expect((await host.call("computer_create_text", draft)).isError).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    setGrant(key, CHAT, root, "create");
    expect((await host.call("computer_create_text", draft)).isError).toBe(false);
    expect(request).toHaveBeenLastCalledWith("https://mac.example/cloud/v1/create-text", expect.objectContaining({
      method: "POST", body: JSON.stringify({ confirmed: true, root, folder: "", filename: "Notes.md", text: "Next steps" }),
    }));
  });
  it("E9-028: scheitert das Speichern mittendrin, gilt keine der Änderungen", () => {
    setGrant(key, CHAT, root, "read");
    const store = localStorage as { setItem: (k: string, v: string) => unknown };
    const set = store.setItem;
    let writes = 0;
    store.setItem = (k, v) => { if (++writes === 2) throw new Error("full"); return set(k, v); };
    expect(() => setGrants(key, [{ user: CHAT, root, mode: "create" }, { user: "a:x", root: google, mode: "read" }])).toThrow("full");
    store.setItem = set;
    expect([...grants(key, CHAT)]).toEqual([[root, "read"]]);
    expect(grants(key, "a:x").size).toBe(0);
  });
  it("E9-024: das Weiterlesen überspringt nichts: erst die Seite zu Ende, dann die nächste von vorn", async () => {
    pdf.pages = ["a".repeat(24_500) + "END", "START of two"];
    setGrant(key, CHAT, root, "read");
    const host = (await computerTools(client, chat))!;
    await host.call("computer_list", {});
    await host.call("computer_list", { folder: root });
    await host.call("computer_list", { folder: root + "/Orbit" });
    let all = "", next: { page?: number; offset?: number } | undefined = {};
    for (let i = 0; next && i < 5; i++) {
      const r = JSON.parse((await host.call("computer_read", { id: root + "/Orbit/Plan.pdf", ...next })).text) as { text: string; nextPage?: number; nextOffset?: number };
      all += r.text;
      next = r.nextPage === undefined ? undefined : { page: r.nextPage, offset: r.nextOffset ?? 0 };
    }
    expect(all).toBe(pdf.pages.join(""));
  });
  it("can review changed files without suppressing subfolders", async () => {
    setGrant(key, CHAT, root, "read");
    const host = (await computerTools(client, chat))!;
    await host.call("computer_list", {});
    const modified_after = "2026-01-10T00:00:00Z";
    expect((await host.call("computer_list", { folder: root, modified_after })).text).toContain("Orbit");
    const folder = root + "/Orbit";
    expect((await host.call("computer_list", { folder, modified_after })).text).not.toContain("Notes.md");
    expect((await host.call("computer_list", { folder, modified_after: "2025-12-20T00:00:00Z" })).text).toContain("2026-01-01");
  });
  it("prevents a host or a stored permission following a token change", async () => {
    setGrant(key, CHAT, root, "read");
    const host = (await computerTools(client, chat))!;
    mocks.server.mockResolvedValue({ url: "https://mac.example", token: "replacement" });
    expect((await host.call("computer_list", {})).isError).toBe(true);
    expect(await computerTools(client, chat)).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });
});
