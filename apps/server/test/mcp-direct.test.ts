// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Der kurze Weg für tools/call und tools/list (mcp-direct.ts): dieselben Bytes wie über das SDK, und nichts wandert
// zwischen Anfragen – Rechte gelten je Aufrufer und sofort.
import { Agent, request } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { directRequest } from "../src/mcp-direct.js";
import { post, startApp, TOKEN } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { app = await startApp({ scheduleEvery: false }); });
// macOS nimmt standardmäßig nur 128 wartende Verbindungen an. Alle 150 Anfragen
// gleichzeitig einreichen, dabei bestehende Verbindungen für beide Clients nutzen.
const agent = new Agent({ keepAlive: true, maxSockets: process.platform === "darwin" ? 120 : Infinity });
afterAll(async () => { agent.destroy(); await app.close(); });

const ACCEPT = "application/json, text/event-stream";
/** Diese Schreibweise des Inhaltstyps nimmt nur das SDK an: derselbe Aufruf, der lange Weg. */
const VIA_SDK = "application/json; charset=utf-8; via=sdk";

const send = (message: unknown, { token = TOKEN, type = "application/json" } = {}) => new Promise<{ status: number; type: string | undefined; text: string }>((ok, fail) => {
  const q = request(app.url + "/mcp", { agent, method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": type, Accept: ACCEPT } }, (r) => {
    let text = "";
    r.setEncoding("utf8").on("data", (c: string) => (text += c)).on("end", () => ok({ status: r.statusCode!, type: r.headers["content-type"], text }));
  });
  q.on("error", fail);
  q.end(JSON.stringify(message));
});
const call = (name: unknown, args?: unknown, id: unknown = 1) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, ...(args !== undefined ? { arguments: args } : {}) } });
const LIST = { jsonrpc: "2.0", id: 7, method: "tools/list" };
const direct = (m: unknown) => directRequest({ accept: ACCEPT, "content-type": "application/json" }, m) !== undefined;

describe("MCP: der kurze Weg", () => {
  it("antwortet Byte für Byte wie das SDK", async () => {
    const made = JSON.parse((await send(call("create_page", { title: "Grüße “€”", markdown: "Text\u2028mit 🙂" }))).text) as { result: { content: { text: string }[] } };
    const id = /\(id: ([^)]+)\)/.exec(made.result.content[0]!.text)![1]!;
    const same: [boolean, unknown][] = [
      [true, LIST], [true, { ...LIST, id: "a€", params: {} }], [true, { ...LIST, params: { cursor: "x" } }],
      [true, call("read_page", { id })], [true, call("list_pages")], [true, call("list_pages", { limit: 2 }, "s")], [true, { ...call("read_page", { id }), params: { ...call("read_page", { id }).params, _meta: { progressToken: 3 } } }],
      // Fehler: unbekanntes Werkzeug, falsche und fehlende Argumente, fehlende Seite.
      [true, call("nope")], [true, call("read_page", {})], [true, call("read_page", { id: 5 })], [true, call("read_page", { id: "missing" })], [true, call("list_pages", { limit: "x", more: 1 })],
      // Nur über das SDK.
      [false, call("read_page", null)], [false, call("read_page", [])], [false, call(5)], [false, { ...LIST, params: { cursor: 5 } }], [false, { ...LIST, extra: 1 }], [false, { ...LIST, id: 1.5 }], [false, { ...LIST, id: null }],
      [false, { jsonrpc: "2.0", id: 1, method: "ping" }], [false, { jsonrpc: "2.0", method: "notifications/initialized" }], [false, [LIST, call("list_pages")]], [false, { ...call("list_pages"), params: { name: "list_pages", task: { ttl: 5 } } }],
    ];
    for (const [short, m] of same) {
      expect(direct(m), JSON.stringify(m)).toBe(short);
      expect(await send(m), JSON.stringify(m)).toEqual(await send(m, { type: VIA_SDK }));
    }
  });

  it("nimmt nur an, was das SDK auch annimmt", () => {
    const h = { accept: ACCEPT, "content-type": "application/json" };
    expect(directRequest({ ...h, accept: "application/json" }, LIST)).toBeUndefined();
    expect(directRequest({ ...h, "content-type": "text/plain" }, LIST)).toBeUndefined();
    expect(directRequest({ ...h, "mcp-protocol-version": "1999-01-01" }, LIST)).toBeUndefined();
    expect(directRequest({ ...h, "mcp-protocol-version": "2025-06-18" }, LIST)).toBeDefined();
    expect(directRequest(h, JSON.parse('{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"x","arguments":{"__proto__":{"a":1}}}}'))).toBeUndefined();
  });

  it("zwei Clients mit verschiedenen Rechten beeinflussen sich nicht; Änderung und Widerruf gelten sofort", async () => {
    const connect = async (commands: string[]) => {
      const r = await post(app.url + "/devices/mcp", { name: "Client " + commands.join(), commands });
      return { token: String(r.body!.token), id: (r.body!.device as { id: string }).id };
    };
    const reader = await connect(["list_pages", "read_page"]), writer = await connect(["create_page"]);
    const tools = (text: string) => (JSON.parse(text) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    const failed = (text: string) => { const m = JSON.parse(text) as { error?: unknown; result?: { isError?: boolean } }; return m.error !== undefined || m.result?.isError === true; };
    const pages = () => [...app.sync.store.blocks.values()].filter((b) => b.type === "page").length;
    const before = pages();
    const rounds = 25;
    await Promise.all(Array.from({ length: rounds }, async (_, i) => {
      const [rl, wl, rr, rw, ww, wr] = await Promise.all([
        send(LIST, reader), send(LIST, writer),
        send(call("list_pages"), reader), send(call("create_page", { title: `no ${i}` }), reader),
        send(call("create_page", { title: `yes ${i}` }), writer), send(call("list_pages"), writer),
      ]);
      expect(tools(rl.text)).toEqual(expect.arrayContaining(["list_pages", "read_page"]));
      expect(tools(rl.text)).not.toContain("create_page");
      expect(tools(wl.text)).toContain("create_page");
      expect(tools(wl.text)).not.toContain("list_pages");
      expect([rr, rw, ww, wr].map((r) => failed(r.text))).toEqual([false, true, false, true]);
    }));
    expect(pages()).toBe(before + rounds);

    // Rechte ändern: schon der nächste Aufruf folgt ihnen, der andere Client bleibt, wie er war.
    expect((await post(`${app.url}/devices/mcp/${writer.id}/commands`, { commands: ["read_page"] })).status).toBe(200);
    expect(failed((await send(call("create_page", { title: "too late" }), writer)).text)).toBe(true);
    expect(tools((await send(LIST, writer)).text)).not.toContain("create_page");
    expect(failed((await send(call("list_pages"), reader)).text)).toBe(false);
    // Widerruf: das Token gilt nicht mehr.
    const gone = await fetch(`${app.url}/devices/${reader.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(gone.status).toBe(200);
    expect((await send(call("list_pages"), reader)).status).toBe(401);
    expect(pages()).toBe(before + rounds);
  });
});
