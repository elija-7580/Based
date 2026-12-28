// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// MCP 2026-07-28 (mcp-modern.ts): der offizielle Client der neuen Fassung arbeitet mit demselben Server wie die alten,
// mit denselben Rechten; Kopfzeilen, die nicht zum Inhalt passen, werden abgelehnt.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { AgentBrain, AgentStore, openToolRequests } from "@based/brain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MODERN_VERSION, modernRequest } from "../src/mcp-modern.js";
import { get, post, startApp, TOKEN } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { app = await startApp({ scheduleEvery: false, allowedOrigin: ["https://app.example"] }); });
afterAll(async () => { await app.close(); });

type Mode = "auto" | "legacy" | { pin: string };
async function connect(mode: Mode, token = TOKEN) {
  const client = new Client({ name: "Newer app", version: "1" }, { versionNegotiation: { mode } });
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp"), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
}
const words = (r: unknown) => ((r as { content: { text?: string }[] }).content.map((c) => c.text ?? "").join("\n"));

const V = "io.modelcontextprotocol/protocolVersion", C = "io.modelcontextprotocol/clientCapabilities";
const message = (method: string, params: Record<string, unknown> = {}, version = MODERN_VERSION) => ({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { [V]: version, [C]: {} } } });
async function send(body: unknown, headers: Record<string, string> = {}, token = TOKEN) {
  const r = await fetch(app.url + "/mcp", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, body: (text ? JSON.parse(text) : undefined) as { id?: unknown; result?: Record<string, unknown>; error?: { code: number; data?: unknown } } | undefined };
}
const named = (method: string, name?: string, version = MODERN_VERSION) => ({ "MCP-Protocol-Version": version, "Mcp-Method": method, ...(name !== undefined ? { "Mcp-Name": name } : {}) });

describe("MCP 2026-07-28", () => {
  it("der offizielle Client wählt von selbst die neue Fassung und erreicht Werkzeuge, Ressourcen und Prompts", async () => {
    const c = await connect("auto");
    expect(c.getNegotiatedProtocolVersion()).toBe(MODERN_VERSION);
    expect(c.getServerVersion()?.name).toBe("based");
    expect(c.getInstructions()).toContain("recall");
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name)).toContain("create_page");
    const made = words(await c.callTool({ name: "create_page", arguments: { title: "Aus der neuen Fassung", markdown: "Hallo" } }));
    const id = /\(id: ([^)]+)\)/.exec(made)![1]!;
    expect((await c.listResources()).resources.map((r) => r.uri)).toContain(`based://page/${id}`);
    expect((await c.listResourceTemplates()).resourceTemplates).toHaveLength(1);
    expect((await c.readResource({ uri: `based://page/${id}` })).contents[0]).toMatchObject({ mimeType: "text/markdown", text: expect.stringContaining("Hallo") });
    // Ohne Skill eine leere Liste, kein Fehler.
    expect((await c.listPrompts()).prompts).toEqual([]);
    new AgentBrain(app.pages.store).saveSkill({ name: "Weekly review", description: "How to", body: "1. Collect done tasks." });
    expect((await c.listPrompts()).prompts.map((p) => p.name)).toEqual(["weekly-review"]);
    expect(JSON.stringify(await c.getPrompt({ name: "weekly-review", arguments: { input: "KW 52" } }))).toContain("Collect done tasks.\\n\\n---\\nKW 52");
    // Was eine Zustimmung braucht, wird auch hier eine Rückfrage, mit dem Namen, den der Client nennt.
    await c.callTool({ name: "trash_page", arguments: { id } });
    expect(app.pages.read(id)).toContain("Hallo");
    const store = app.sync.store;
    expect(openToolRequests(new AgentStore(store).runs()).map((r) => r.app)).toEqual(["Newer app"]);
    expect(store.workspace.authors?.[store.blocks.get(id)!.author!]).toMatchObject({ kind: "agent", name: "Newer app" });
    await c.close();
  });

  it("ältere Clients arbeiten weiter, auch solche, die nur `initialize` kennen", async () => {
    const c = await connect("legacy");
    expect(c.getNegotiatedProtocolVersion()).toBe("2025-11-25");
    expect((await c.listTools()).tools.length).toBeGreaterThan(5);
    await c.close();
  });

  it("ein Zugang mit ausgewählten Werkzeugen sieht nur diese und keine Seiten", async () => {
    const made = await post(app.url + "/devices/mcp", { name: "Only search", commands: ["search"] });
    const token = String(made.body!.token);
    const c = await connect({ pin: MODERN_VERSION }, token);
    expect((await c.listTools()).tools.map((t) => t.name)).toEqual(["search"]);
    expect(c.getServerCapabilities()).toEqual({ tools: {} });
    expect(await c.callTool({ name: "create_page", arguments: { title: "x" } })).toMatchObject({ isError: true });
    await c.close();
    const direct = await send(message("resources/list"), named("resources/list"), token);
    expect([direct.status, direct.body!.error!.code]).toEqual([404, -32601]);
    const id = String((made.body!.device as { id: string }).id);
    expect((await get(app.url + "/devices")).status).toBe(200);
    await fetch(`${app.url}/devices/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${TOKEN}` } });
    expect((await send(message("tools/list"), named("tools/list"), token)).status).toBe(401);
  });

  it("jedes Ergebnis sagt, dass es fertig ist, wer antwortet und wie lange es gilt", async () => {
    const list = await send(message("tools/list"), named("tools/list"));
    expect(list.body!.result).toMatchObject({ resultType: "complete", ttlMs: 0, cacheScope: "private", _meta: { "io.modelcontextprotocol/serverInfo": { name: "based" } } });
    const call = await send(message("tools/call", { name: "list_pages" }), named("tools/call", "list_pages"));
    expect(call.body!.result).toMatchObject({ resultType: "complete" });
    expect(call.body!.result).not.toHaveProperty("ttlMs");
  });

  it("lehnt ab, was nicht zusammenpasst, mit den Fehlern der Fassung", async () => {
    const cases: [string, unknown, Record<string, string>, number, number][] = [
      ["andere Fassung im Kopf", message("tools/list"), named("tools/list", undefined, "2025-11-25"), 400, -32020],
      ["keine Fassung im Kopf", message("tools/list"), { "Mcp-Method": "tools/list" }, 400, -32020],
      ["andere Methode im Kopf", message("tools/list"), named("tools/call"), 400, -32020],
      ["keine Methode im Kopf", message("tools/list"), { "MCP-Protocol-Version": MODERN_VERSION }, 400, -32020],
      ["anderes Werkzeug im Kopf", message("tools/call", { name: "trash_page" }), named("tools/call", "search"), 400, -32020],
      ["kein Werkzeug im Kopf", message("tools/call", { name: "search" }), named("tools/call"), 400, -32020],
      ["unbekannte Fassung", message("tools/list", {}, "2099-01-01"), named("tools/list", undefined, "2099-01-01"), 400, -32022],
      ["Angaben fehlen", { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, named("tools/list"), 400, -32602],
      ["Fähigkeiten fehlen", { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { [V]: MODERN_VERSION } } }, named("tools/list"), 400, -32602],
      ["unbekannte Methode", message("ping"), named("ping"), 404, -32601],
      ["Meldungen abonnieren", message("subscriptions/listen"), named("subscriptions/listen"), 404, -32601],
      ["falsche Argumente", message("tools/call", { name: "search", arguments: [] }), named("tools/call", "search"), 200, -32602],
      ["Seite fehlt", message("resources/read", { uri: "based://nothing/here" }), named("resources/read", "based://nothing/here"), 200, -32602],
    ];
    for (const [what, body, headers, status, code] of cases) {
      const r = await send(body, headers);
      expect([r.status, r.body!.error?.code, r.body!.id], what).toEqual([status, code, 1]);
    }
    expect((await send(message("tools/list", {}, "2099-01-01"), named("tools/list", undefined, "2099-01-01"))).body!.error!.data).toEqual({ supported: [MODERN_VERSION], requested: "2099-01-01" });
  });

  it("liest Namen außerhalb von ASCII aus dem Kopf und nimmt Meldungen ohne Antwort an", async () => {
    const encoded = `=?base64?${Buffer.from("Größe").toString("base64")}?=`;
    const r = await send(message("tools/call", { name: "Größe" }), named("tools/call", encoded));
    expect([r.status, (r.body!.result as { isError?: boolean }).isError]).toEqual([200, true]);
    expect(modernRequest({ "mcp-protocol-version": MODERN_VERSION, "mcp-method": "tools/call", "mcp-name": "=?base64?/w==?=" }, message("tools/call", { name: "x" }))).toMatchObject({ kind: "refused", error: { code: -32020 } });
    const note = await send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } }, named("notifications/cancelled"));
    expect([note.status, note.text]).toEqual([202, ""]);
  });

  it("nimmt keine Anfragen von fremden Webseiten an", async () => {
    expect((await send(message("tools/list"), { ...named("tools/list"), Origin: "https://evil.example" })).status).toBe(403);
    expect((await send(message("tools/list"), { ...named("tools/list"), Origin: "https://app.example" })).status).toBe(200);
  });
});
