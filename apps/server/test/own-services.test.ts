// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigene Dienste (own-services.ts, bridge.ts) gegen echte kleine Dienste auf diesem Rechner: erkennen, ablegen, rufen,
// Netzsperre, Programm, und der Weg vom Based-Server über den Mac.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { addConnection, AgentStore, MAIN_AGENT_ID, type NewConnection } from "@based/brain";
import { afterEach, describe, expect, it } from "vitest";
import { BridgeHub } from "../src/bridge.js";
import { splitCommand } from "@based/brain/mcp";
import { addressRefusal, serviceAddress } from "../src/own-services.js";
import { SharedAccounts, sharedAccountFiles } from "../src/shared-accounts.js";
import { runScope, SharedConnectionTools } from "../src/shared-tools.js";
import { auth, get, post, startApp, TOKEN } from "./helpers.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

async function listen(handle: (req: IncomingMessage, res: ServerResponse, body: string) => void | Promise<void>) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    await handle(req, res, Buffer.concat(chunks).toString("utf8"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanup.push(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const send = (res: ServerResponse, status: number, v: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify(v)); };

const KEY = "s3cret-garden-key";
/** „Garden“: API mit Beschreibung und Schlüssel in `X-Api-Key`. */
async function garden() {
  const seen: { at: string; key: string; body: string }[] = [];
  const url = await listen((req, res, body) => {
    if (req.url === "/openapi.json") return send(res, 200, { openapi: "3.0.0", info: { title: "Garden" }, servers: [{ url: "http://localhost:9999/api" }], paths: {
      "/plants": { get: { operationId: "listPlants", summary: "All plants" }, post: { operationId: "addPlant", requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { name: { type: "string" } } } } } } } },
      "/away": { get: { operationId: "goAway" } } } });
    if (!req.url?.startsWith("/api/")) return send(res, 404, {});
    seen.push({ at: `${req.method} ${req.url}`, key: String(req.headers["x-api-key"] ?? ""), body });
    if (req.headers["x-api-key"] !== KEY) return send(res, 401, { error: "no" });
    if (req.url === "/api/away") return send(res, 302, {}, { Location: "http://169.254.169.254/" });
    return send(res, 200, { ok: true, echo: req.headers["x-api-key"], body });
  });
  return { url, seen };
}
async function mcpService() {
  return listen(async (req, res, body) => {
    if (req.url !== "/mcp") return send(res, 404, {});
    if (req.headers.authorization !== "Bearer good") return send(res, 401, {});
    if (req.method !== "POST") return send(res, 405, {});
    const mcp = new McpServer({ name: "Lamps", version: "1" });
    mcp.registerTool("list_lamps", { description: "Lamps", annotations: { readOnlyHint: true } }, () => ({ content: [{ type: "text", text: "Kitchen" }] }));
    const transport = new StreamableHTTPServerTransport();
    await mcp.connect(transport);
    await transport.handleRequest(req, res, JSON.parse(body));
  });
}

const put = async (url: string, body: unknown, headers: Record<string, string> = auth) => { const r = await fetch(url, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
async function start(shared = new SharedAccounts()) {
  const app = await startApp({ scheduleEvery: false, shared });
  cleanup.push(() => app.close());
  return { app, shared, own: `${app.url}/connections/v1/own` };
}
const signIn = { type: "header", name: "X-Api-Key", value: KEY };
async function call(url: string, id: string, name: string, args: object = {}) {
  const r = await fetch(`${url}/connections/v1/mcp/${id}/relay`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ message: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } }) });
  const text = await r.text();
  return r.status === 200 ? text.slice(text.indexOf("\n") + 1) : `${r.status} ${text}`;
}
async function until(f: () => boolean, ms = 5000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 20)); } }

describe("Netzsperre", () => {
  it("lässt innere Adressen nur mit Freigabe zu, Unverschlüsseltes nur dorthin, Metadaten nie", () => {
    expect(addressRefusal("192.168.1.4", false, false)?.needs).toBe("network");
    expect(addressRefusal("192.168.1.4", false, true)).toBeUndefined();
    expect(addressRefusal("::1", true, true)).toBeUndefined();
    expect(addressRefusal("93.184.216.34", true, false)).toBeUndefined();
    expect(addressRefusal("93.184.216.34", false, true)?.message).toMatch(/https/);
    for (const a of ["169.254.169.254", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "0.0.0.0", "224.0.0.1", "fe80::1", "fd00:ec2::254", "100.100.100.200"]) expect(addressRefusal(a, true, true), a).toBeDefined();
  });
  it("prüft auch Namen, die auf innere Adressen zeigen", async () => {
    const g = await garden(), { own } = await start();
    for (const url of [g.url, g.url.replace("127.0.0.1", "localhost")]) expect(await post(`${own}/check`, { url })).toMatchObject({ status: 400, body: { needs: "network" } });
    expect(g.seen).toEqual([]);
  });
  it("liest Adressen, wie Menschen sie tippen", () => {
    expect(serviceAddress("nas.local:8123")).toBe("http://nas.local:8123/");
    expect(serviceAddress("192.168.1.4:80/x")).toBe("http://192.168.1.4/x");
    expect(serviceAddress("api.example.com")).toBe("https://api.example.com/");
    expect(() => serviceAddress("https://me:pw@example.com")).toThrow(/sign-in/);
    expect(splitCommand(`npx -y "my pkg" --dir '/a b'`)).toEqual(["npx", "-y", "my pkg", "--dir", "/a b"]);
  });
});

describe("Eigener Dienst am Based-Server", () => {
  it("findet die Beschreibung, bleibt bei der eingetragenen Adresse und ruft mit der Anmeldung", async () => {
    const g = await garden(), { app, own } = await start();
    const check = await post(`${own}/check`, { url: g.url, signIn, network: true });
    expect(check).toMatchObject({ status: 200, body: { service: "api", name: "Garden", url: `${g.url}/api`, total: 3 } });
    const saved = await put(`${own}/c1`, { ticket: check.body!.ticket });
    expect(saved).toMatchObject({ status: 200, body: { id: "c1", own: { service: "api", actions: 3, signIn: "header", label: "X-Api-Key", network: true } } });
    const answer = await call(app.url, "c1", "addPlant", { body: { name: "Rose" } });
    expect(g.seen.at(-1)).toEqual({ at: "POST /api/plants", key: KEY, body: '{"name":"Rose"}' });
    expect(answer).toContain("[hidden]");
    expect(answer).not.toContain(KEY);
    // Umleitungen (hier auf Cloud-Metadaten) folgt Based nicht.
    expect(await call(app.url, "c1", "goAway")).toContain("does not follow");
    expect(JSON.stringify((await get(`${app.url}/connections/v1`)).body)).not.toContain(KEY);
    // Ein Ticket gilt einmal.
    expect((await put(`${own}/c2`, { ticket: check.body!.ticket })).status).toBe(409);
  });
  it("bearbeiten ohne neue Anmeldung geht nur für denselben Rechner", async () => {
    const g = await garden(), other = await garden(), { own, app } = await start();
    const first = await post(`${own}/check`, { url: g.url, signIn, network: true });
    await put(`${own}/c1`, { ticket: first.body!.ticket });
    const again = await post(`${own}/check`, { id: "c1", url: `${g.url}/openapi.json`, network: true });
    // Hier hat der Mensch die Beschreibung selbst eingetragen: ihre Adresse gilt, und die zeigt woandershin.
    expect(again.body).toMatchObject({ url: "http://localhost:9999/api" });
    expect(await post(`${own}/check`, { id: "c1", url: other.url, network: true })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/Enter the sign-in again/) } });
    const same = await post(`${own}/check`, { id: "c1", url: g.url, network: true });
    await put(`${own}/c1`, { ticket: same.body!.ticket, readOnly: true });
    expect(await call(app.url, "c1", "listPlants")).toContain("ok");
    expect(await call(app.url, "c1", "addPlant", { body: {} })).toContain("Unknown action");
  });
  it("erkennt MCP-Server und sagt, wenn die Anmeldung fehlt", async () => {
    const url = await mcpService(), { own, app } = await start();
    expect(await post(`${own}/check`, { url: `${url}/mcp`, network: true })).toMatchObject({ status: 400, body: { needs: "signIn", error: "This service asks for a sign-in." } });
    const check = await post(`${own}/check`, { url, signIn: { type: "token", token: "good" }, network: true });
    expect(check.body).toMatchObject({ service: "mcp", name: "Lamps", url: `${url}/mcp`, actions: [{ name: "list_lamps", write: false }] });
    await put(`${own}/c1`, { ticket: check.body!.ticket });
    expect(await call(app.url, "c1", "list_lamps")).toContain("Kitchen");
  });
  it("ohne Beschreibung bleiben freie Anfragen; nichts am anderen Ende gibt einen klaren Satz", async () => {
    const url = await listen((req, res) => send(res, req.url === "/" ? 200 : 404, { hello: req.method })), { own } = await start();
    expect((await post(`${own}/check`, { url, network: true })).body).toMatchObject({ service: "api", described: false, actions: [{ name: "read", write: false }, { name: "send", write: true }] });
    expect(await post(`${own}/check`, { url: "http://127.0.0.1:1", network: true })).toMatchObject({ status: 400, body: { error: "Nothing answers at this address. Is the service running?" } });
  });
  it("nur der Besitzer trägt ein; Programme gibt es am Based-Server nicht", async () => {
    const { own, app } = await start();
    const phone = (await post(`${app.url}/devices`, { name: "Phone" })).body as { token: string };
    const paired = { Authorization: `Bearer ${phone.token}` };
    expect((await post(`${own}/check`, { url: "https://example.com" }, paired)).status).toBe(403);
    expect((await put(`${own}/c1/bridge`, { url: "http://127.0.0.1:1", key: "k".repeat(43), computer: "x", service: "api", actions: 0 }, paired)).status).toBe(403);
    expect((await post(`${app.url}/connections/v1/bridge/poll`, { key: "k".repeat(43) }, paired)).status).toBe(403);
    expect((await post(`${own}/check`, { program: { command: "ls", args: [] } }))).toMatchObject({ status: 400, body: { error: expect.stringMatching(/only run on a Mac/) } });
    expect((await get(`${app.url}/local/bridge`)).status).toBe(404);
  });
  it("Agenten bekommen die Werkzeuge, und jede Änderung fragt auch bei freier Hand", async () => {
    const g = await garden(), { own, app, shared } = await start();
    const check = await post(`${own}/check`, { url: g.url, signIn, network: true });
    addConnection(app.sync.store, { name: "Garden", transport: "http", url: String(check.body!.url), service: "api", exposeToAgents: true } satisfies NewConnection, "c1");
    await put(`${own}/c1`, { ticket: check.body!.ticket });
    const agents = new AgentStore(app.sync.store), run = agents.createRun({ agentID: MAIN_AGENT_ID, title: "t", status: "running" } as never);
    const tools = new SharedConnectionTools(app.sync.store, shared);
    cleanup.push(() => tools.close());
    const host = (await tools.host(() => runScope(app.sync.store, run.id)))!;
    expect(host.specs.map((s) => s.name)).toEqual(["mcp__garden__listPlants", "mcp__garden__addPlant", "mcp__garden__goAway"]);
    expect([host.asks!("mcp__garden__listPlants"), host.asks!("mcp__garden__addPlant")]).toEqual([false, true]);
    expect((await host.call("mcp__garden__listPlants", {})).text).toContain('"ok":true');
  });
  it("liegt versiegelt in der Datei und übersteht einen Neustart", async () => {
    const files = sharedAccountFiles(join(mkdtempSync(join(tmpdir(), "own-")), "based.sqlite")), g = await garden();
    const a = new SharedAccounts(files), check = await a.checkOwn({ url: g.url, signIn: signIn as never, network: true }, AbortSignal.timeout(5000));
    a.putOwn("c1", { ticket: check.ticket });
    expect(readFileSync(files.file!, "utf8")).not.toContain(KEY);
    const { app } = await start(new SharedAccounts(files));
    expect(await call(app.url, "c1", "listPlants")).toContain("ok");
  });
});

// tsx mit vollem Pfad: die CI startet die Tests im Hauptordner, und dort gibt es das Paket nicht.
const program = { command: process.execPath, args: ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href, fileURLToPath(new URL("./own-program.ts", import.meta.url))], env: { GARDEN: "roses" } };

describe("Über den Mac", () => {
  const key = "bridge-key-".padEnd(43, "x");
  it("Handy und Server erreichen einen Dienst, den nur der Mac kennt; Adresse und Schlüssel bleiben dort", async () => {
    const g = await garden(), server = await start(), mac = await start(new SharedAccounts({ programs: true }));
    const check = await post(`${mac.own}/check`, { url: g.url, signIn, network: true });
    const saved = await put(`${mac.own}/c1`, { ticket: check.body!.ticket, bridge: key });
    expect(saved.body).toMatchObject({ own: { bridge: true, computer: expect.any(String) } });
    await put(`${server.own}/c1/bridge`, { url: check.body!.url, key, computer: "Elijas MacBook", service: "api", actions: 3 });
    expect(await call(server.app.url, "c1", "listPlants")).toMatch(/^503.*Elijas MacBook is not reachable/);
    expect((await put(`${mac.app.url}/local/bridge`, { url: server.app.url, token: TOKEN, key })).status).toBe(200);
    await until(() => server.shared.connections()[0]!.own!.online === true);
    const both = await Promise.all([call(server.app.url, "c1", "listPlants"), call(server.app.url, "c1", "addPlant", { body: { name: "Rose" } })]);
    expect(both.every((t) => t.includes("ok"))).toBe(true);
    expect((await get(`${server.app.url}/connections/v1`)).body).toMatchObject({ connections: [{ auth: "bridge", own: { computer: "Elijas MacBook", online: true } }] });
    // Was am Mac nicht als Brücke eingetragen ist, führt er für den Server nicht aus.
    const own = await post(`${mac.own}/check`, { url: g.url, signIn, network: true });
    await put(`${mac.own}/c2`, { ticket: own.body!.ticket });
    await put(`${server.own}/c2/bridge`, { url: check.body!.url, key, computer: "Elijas MacBook", service: "api", actions: 3 });
    expect(await call(server.app.url, "c2", "listPlants")).toContain("no longer set up on this computer");
    await fetch(`${mac.app.url}/local/bridge`, { method: "DELETE", headers: auth });
    await until(() => server.shared.connections()[0]!.own!.online === false, 10_000);
  }, 20_000);
  it("startet ein Programm einmal, reicht Variablen weiter und beendet es mit der Verbindung", async () => {
    const mac = await start(new SharedAccounts({ programs: true }));
    const check = await post(`${mac.own}/check`, { program });
    expect(check.body).toMatchObject({ service: "program", total: 2, actions: [{ name: "garden", write: false }, { name: "pid", write: true }] });
    await put(`${mac.own}/c1`, { ticket: check.body!.ticket });
    expect(await call(mac.app.url, "c1", "garden")).toContain("roses");
    const pid = async () => /"text":"(\d+)"/.exec(await call(mac.app.url, "c1", "pid"))![1]!;
    const one = await pid();
    expect(await pid()).toBe(one);
    await fetch(`${mac.app.url}/connections/v1/mcp/c1`, { method: "DELETE", headers: auth });
    await until(() => { try { process.kill(Number(one), 0); return false; } catch { return true; } });
    expect(await post(`${mac.own}/check`, { program: { command: "no-such-program-here", args: [] } })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/was not found/) } });
  }, 30_000);
  it("ein fremder Schlüssel holt nichts ab und beantwortet nichts; Abgebrochenes wird nicht mehr ausgeführt", async () => {
    const hub = new BridgeHub({ waitMs: 50 }), none = new AbortController().signal;
    void hub.poll("a", none);
    const running = hub.call("a", "Mac", { id: "c", message: {} }, none);
    void running.catch(() => undefined);
    expect(await hub.poll("b", none)).toEqual([]);
    expect(hub.answer("b", { call: "x", status: 200 })).toBe(false);
    const hub2 = new BridgeHub({ waitMs: 50 });
    await hub2.poll("a", none);
    const stop = new AbortController(), gone = hub2.call("a", "Mac", { id: "c", message: {} }, stop.signal);
    stop.abort();
    await expect(gone).rejects.toThrow();
    expect(await hub2.poll("a", none)).toEqual([]);
  });
});
