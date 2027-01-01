// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einmal anmelden, überall nutzen: Verbindungen, API-Schlüssel und Kalender-Links am Server (shared-accounts.ts).
// Die Gegenseite ist ein echter kleiner MCP-Server mit Anmeldung (Token läuft ab, Refresh-Token wechselt jedes Mal).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { WorkspaceStore } from "@based/core";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { KEY_NEEDS_HTTPS, addConnection, AgentStore, answerToolRequest, MAIN_AGENT_ID, PROJECT_TYPE, removeConnection, updateConnection, updateRecord, type ProjectData, AGENT_TYPE, type AgentData } from "@based/brain";
import { resolveServerModel, ServerAgents } from "../src/agent-engine.js";
import { SharedAccounts, sharedAccountFiles } from "../src/shared-accounts.js";
import { runScope } from "../src/shared-tools.js";
import { withOperation } from "@based/brain/mail";
import { auth, get, post, startApp, TOKEN } from "./helpers.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

async function listen(server: Server) {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanup.push(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Kleiner Aufgaben-Dienst mit MCP und OAuth. */
async function tracker() {
  const state = { access: "a1", refresh: "r1", renewals: 0, created: [] as string[], seen: [] as string[], revoked: false };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    const json = (status: number, v: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
    if (req.url?.startsWith("/.well-known/oauth-protected-resource")) return json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
    if (req.url?.startsWith("/.well-known/")) return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] });
    if (req.url === "/token") {
      const p = new URLSearchParams(body);
      if (state.revoked || p.get("refresh_token") !== state.refresh) return json(400, { error: "invalid_grant" });
      state.renewals++;
      state.access = `a${state.renewals + 1}`; state.refresh = `r${state.renewals + 1}`;
      await new Promise((r) => setTimeout(r, 20));
      return json(200, { access_token: state.access, refresh_token: state.refresh, token_type: "Bearer", expires_in: 3600 });
    }
    if (req.url !== "/mcp") return json(404, {});
    state.seen.push(req.headers.authorization ?? "");
    if (req.headers.authorization !== `Bearer ${state.access}`) return json(401, { error: "invalid_token" });
    const mcp = new McpServer({ name: "tracker", version: "1" });
    mcp.registerTool("list_issues", { description: "Issues", annotations: { readOnlyHint: true } }, () => ({ content: [{ type: "text", text: ["Fix login", ...state.created].join("\n") }] }));
    mcp.registerTool("create_issue", { description: "New issue", inputSchema: { title: z.string() } }, ({ title }) => { state.created.push(title); return { content: [{ type: "text", text: `Created ${title}` }] }; });
    const transport = new StreamableHTTPServerTransport();
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body ? JSON.parse(body) : undefined);
  });
  const base = await listen(server);
  return { state, url: `${base}/mcp`, oauth: () => ({ tokens: { access_token: state.access, refresh_token: state.refresh, token_type: "Bearer" }, client: { client_id: "based" }, redirect: "http://127.0.0.1/cb" }) };
}

const put = async (url: string, body: unknown, headers: Record<string, string> = auth) => {
  const r = await fetch(url, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as Record<string, unknown> };
};
const del = (url: string, headers: Record<string, string> = auth) => fetch(url, { method: "DELETE", headers });

async function setup(o: { exposeToAgents?: boolean } = {}) {
  const t = await tracker();
  const shared = new SharedAccounts({ allowHttp: true });
  const app = await startApp({ scheduleEvery: false, shared });
  cleanup.push(() => app.close());
  const c = addConnection(app.sync.store, { name: "Linear", transport: "http", url: t.url, auth: "oauth", exposeToAgents: o.exposeToAgents ?? true }, "conn-1");
  const saved = await put(`${app.url}/connections/v1/mcp/conn-1`, { auth: "oauth", url: t.url, oauth: t.oauth() });
  expect(saved.status).toBe(200);
  return { t, shared, app, c };
}
const relay = async (app: { url: string }, message: unknown, headers: Record<string, string> = auth) => {
  const r = await fetch(`${app.url}/connections/v1/mcp/conn-1/relay`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ message }) });
  const text = await r.text();
  const cut = text.indexOf("\n");
  return r.status === 200 ? { status: 200, head: JSON.parse(text.slice(0, cut)) as { status: number; type?: string }, body: text.slice(cut + 1) } : { status: r.status, error: JSON.parse(text) as { error: string; signIn?: boolean } };
};
const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

async function client(url: string) {
  const c = new Client({ name: "claude-code", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
  cleanup.push(() => c.close());
  return c;
}
const textOf = (r: unknown) => (r as { content: { text: string }[] }).content.map((c) => c.text).join("\n");
async function until<T>(f: () => T | undefined | false, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = f(); if (v) return v; if (Date.now() > end) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 20)); }
}

describe("Verbindungen für alle Geräte", () => {
  it("reicht Anfragen mit der Anmeldung des Servers durch und gibt nie ein Geheimnis heraus", async () => {
    const { app, t } = await setup();
    const r = await relay(app, listTools);
    expect(r.head?.status).toBe(200);
    expect(r.body).toContain("list_issues");
    const list = await get(`${app.url}/connections/v1`);
    expect(list.body).toMatchObject({ manage: true, connections: [{ id: "conn-1", url: t.url, auth: "oauth", signIn: false }] });
    expect(JSON.stringify(list.body)).not.toMatch(/a1|r1/);
    expect((await get(`${app.url}/server/info`)).body).toMatchObject({ capabilities: { sharedConnections: 1 } });
  });

  it("only the owner's signed-in devices see live Notion proposals", async () => {
    const { app, t } = await setup();
    const prefix = app.url + "/connections/v1/mcp/conn-1";
    const grant = { auth:"oauth", url:"https://mcp.notion.com/mcp", oauth:t.oauth() };
    expect((await put(prefix, grant)).status).toBe(200);
    const phone = (await post(app.url+"/devices", {name:"Visitor"})).body as {token:string};
    const visitor = {Authorization:"Bearer " + phone.token};
    expect((await get(app.url+"/connections/v1",visitor)).body?.connections).toEqual([]);
    expect((await post(prefix+"/proposals",{},visitor)).status).toBe(403);
    expect((await fetch(prefix,{method:"DELETE", headers:visitor})).status).toBe(403);
    expect((await post(prefix+"/proposals",{})).status).toBe(200);
  });

  it("erneuert eine abgelaufene Anmeldung genau einmal, auch bei gleichzeitigen Anfragen", async () => {
    const { app, t } = await setup();
    t.state.access = "expired-elsewhere";
    const all = await Promise.all([relay(app, listTools), relay(app, listTools), relay(app, listTools)]);
    expect(all.map((r) => r.head?.status)).toEqual([200, 200, 200]);
    expect(t.state.renewals).toBe(1);
    t.state.access = "expired-again";
    expect((await relay(app, listTools)).head?.status).toBe(200);
    expect(t.state.renewals).toBe(2);
  });

  it("sagt „Sign in again“, wenn der Anbieter die Anmeldung zurückzieht, und vergisst das nach neuer Anmeldung", async () => {
    const { app, t } = await setup();
    t.state.revoked = true; t.state.access = "gone";
    expect(await relay(app, listTools)).toEqual({ status: 409, error: { error: "Sign in again.", signIn: true } });
    expect((await get(`${app.url}/connections/v1`)).body).toMatchObject({ connections: [{ signIn: true }] });
    t.state.revoked = false; t.state.access = "new";
    await put(`${app.url}/connections/v1/mcp/conn-1`, { auth: "oauth", url: t.url, oauth: t.oauth() });
    expect((await relay(app, listTools)).head?.status).toBe(200);
    expect((await get(`${app.url}/connections/v1`)).body).toMatchObject({ connections: [{ signIn: false }] });
  });

  it("gekoppelte Geräte nutzen Verbindungen, dürfen aber keine ablegen; Fremde gar nichts", async () => {
    const { app, t } = await setup();
    const device = (await post(`${app.url}/devices`, { name: "Phone" })).body as { token: string };
    const phone = { Authorization: `Bearer ${device.token}` };
    expect((await relay(app, listTools, phone)).head?.status).toBe(200);
    expect((await get(`${app.url}/connections/v1`, phone)).body).toMatchObject({ manage: false });
    expect((await put(`${app.url}/connections/v1/mcp/conn-2`, { auth: "token", url: t.url, token: "x" }, phone)).status).toBe(403);
    for (const path of ["mcp/conn-1", "models/openai", "calendars/work", "kdrive"]) {
      expect((await del(app.url + "/connections/v1/" + path, phone)).status, path).toBe(403);
    }
    expect((await relay(app, listTools, phone)).head?.status).toBe(200);
    const mcp = (await post(`${app.url}/devices/mcp`, { name: "Claude" })).body as { token: string };
    for (const h of [{}, { Authorization: `Bearer ${mcp.token}` }] as Record<string, string>[]) {
      expect((await relay(app, listTools, h)).status).toBeGreaterThanOrEqual(401);
      expect((await get(`${app.url}/connections/v1`, h)).status).toBeGreaterThanOrEqual(401);
    }
  });

  it("nimmt nur https-Adressen ohne Zugangsdaten und nennt bei falschen Angaben keinen Wert", async () => {
    const app = await startApp({ scheduleEvery: false });
    cleanup.push(() => app.close());
    const at = `${app.url}/connections/v1/mcp/x`;
    expect((await put(at, { auth: "token", url: "http://10.0.0.1/mcp", token: "secret-value" })).status).toBe(400);
    expect((await put(at, { auth: "token", url: "https://me:secret-value@x.dev/mcp", token: "t" })).status).toBe(400);
    const wrong = await put(at, { auth: "token", url: "https://x.dev/mcp", token: "", headerName: "secret value" });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(wrong.body)).not.toContain("secret");
  });

  it("die Datei ist versiegelt, nur für den Besitzer lesbar und überlebt einen Neustart", async () => {
    const db = join(mkdtempSync(join(tmpdir(), "shared-")), "based.sqlite");
    const files = sharedAccountFiles(db);
    const a = new SharedAccounts(files);
    a.putConnection("c", "https://x.dev/mcp", { auth: "token", token: "plain-token" });
    a.putModel("openai", { key: "sk-plain", models: ["gpt-x"] });
    a.putCalendar("k", { name: "Work", url: "https://calendar.example/private-link.ics" });
    const raw = readFileSync(files.file!, "utf8");
    expect(raw).not.toMatch(/plain|private-link/);
    expect(statSync(files.file!).mode & 0o777).toBe(0o600);
    const b = new SharedAccounts(files);
    expect(b.connections()).toHaveLength(1);
    expect(b.modelKey("openai")?.key).toBe("sk-plain");
    expect(b.calendarURL("k")).toContain("private-link");
    // Neue Adresse ohne neuen Schlüssel: der alte Schlüssel geht nicht an den neuen Anbieter.
    expect(() => b.putModel("openai", { baseURL: "https://other.dev/v1", models: [] })).toThrow(/API key again/);
  });

  it("nimmt Adressen für einen Schlüssel wie die App: https überall, http im eigenen Netz und im Tailnet", () => {
    const a = new SharedAccounts({});
    const put = (baseURL: string, key?: string) => a.putModel("compatible", { ...(key ? { key } : {}), baseURL, models: ["m"] });
    for (const url of ["https://api.example.com/v1", "http://127.0.0.1:11434/v1", "http://192.168.178.20:1234/v1", "http://100.64.0.1:1234", "http://box.tail1234.ts.net:1234", "http://nas:11434"]) {
      expect(put(url, "sk-test").baseURL).toBe(url);
    }
    for (const url of ["http://api.example.com/v1", "HTTP://api.example.com/v1", "http://93.184.216.34"]) expect(() => put(url, "sk-test"), url).toThrow(KEY_NEEDS_HTTPS);
    // Abgelehnt ändert nichts, und ein Server ohne Schlüssel („none“ der App) darf http.
    expect(a.modelKey("compatible")).toMatchObject({ key: "sk-test", baseURL: "http://nas:11434" });
    expect(put("http://api.example.com/v1", "none").baseURL).toBe("http://api.example.com/v1");
  });

  it("vergisst Anmeldungen, deren Verbindung seit einer Woche fehlt, und behält alle anderen", () => {
    let now = 1000;
    const a = new SharedAccounts({ now: () => now });
    for (const id of ["keep", "gone"]) a.putConnection(id, "https://x.dev/mcp", { auth: "token", token: "t" });
    a.prune(new Set(["keep"]));
    now += 6 * 86_400_000; a.prune(new Set(["keep"]));
    expect(a.connections()).toHaveLength(2);
    now += 2 * 86_400_000; a.prune(new Set(["keep"]));
    expect(a.connections().map((c) => c.id)).toEqual(["keep"]);
  });
});

describe("Agenten und Abo-Chats", () => {
  const run = (app: Awaited<ReturnType<typeof setup>>["app"], extra: Record<string, unknown> = {}) => {
    const agents = new AgentStore(app.sync.store);
    return agents.createRun({ kind: "run", status: "running", agentID: MAIN_AGENT_ID, title: "Work", ...extra } as unknown as Parameters<AgentStore["createRun"]>[0]).id;
  };
  const names = async (c: Client) => (await c.listTools()).tools.map((t) => t.name).filter((n) => n.startsWith("mcp__"));

  it("ein Chat über das Abo liest direkt, Ändern wartet auf „Allow“ im Eingang", async () => {
    const { app, t } = await setup({ exposeToAgents: false });
    expect(await names(await client(`${app.url}/mcp`))).toEqual([]);
    const c = await client(`${app.url}/mcp?connections=chat`);
    expect(await names(c)).toEqual(["mcp__linear__list_issues", "mcp__linear__create_issue"]);
    expect(textOf(await c.callTool({ name: "mcp__linear__list_issues", arguments: {} }))).toBe("Fix login");
    expect(textOf(await c.callTool({ name: "mcp__linear__create_issue", arguments: { title: "New" } }))).toContain("Asked the user");
    expect(t.state.created).toEqual([]);
    const agents = new AgentStore(app.sync.store);
    const request = agents.runs().find((r) => r.data.approval)!;
    expect(request.data.title).toBe("Linear: create issue");
    answerToolRequest(app.sync.store, request.id, true);
    await until(() => agents.run(request.id)?.data.status === "done");
    expect(t.state.created).toEqual(["New"]);
  });

  it("eine Freigabe gilt nicht für eine andere Verbindung, die inzwischen denselben Namen trägt", async () => {
    const { app, t, shared } = await setup();
    const c = await client(`${app.url}/mcp?connections=chat`);
    await c.callTool({ name: "mcp__linear__create_issue", arguments: { title: "Wrong place" } });
    const agents = new AgentStore(app.sync.store);
    const request = agents.runs().find((r) => r.data.approval)!;
    removeConnection(app.sync.store, "conn-1");
    addConnection(app.sync.store, { name: "Linear", transport: "http", url: t.url, auth: "oauth" }, "conn-2");
    shared.putConnection("conn-2", t.url, { auth: "oauth", oauth: t.oauth() });
    answerToolRequest(app.sync.store, request.id, true);
    await until(() => agents.run(request.id)?.data.status === "failed");
    expect(t.state.created).toEqual([]);
  });

  it("ein Lauf sieht nur, was für Agenten freigegeben ist, und verliert es sofort", async () => {
    const { app } = await setup({ exposeToAgents: false });
    const id = run(app);
    expect(await names(await client(`${app.url}/mcp?run=${id}`))).toEqual([]);
    updateConnection(app.sync.store, "conn-1", { exposeToAgents: true });
    const c = await client(`${app.url}/mcp?run=${id}`);
    expect(await names(c)).toHaveLength(2);
    new AgentStore(app.sync.store).saveMain((d) => { d.permissions.rules = "deny mcp__linear__list_*"; });
    expect(textOf(await c.callTool({ name: "mcp__linear__list_issues", arguments: {} }))).toContain("Not allowed by the permission rules");
    new AgentStore(app.sync.store).updateRun(id, { status: "done" });
    expect(await names(c)).toEqual([]);
    expect(await names(await client(`${app.url}/mcp?run=unknown`))).toEqual([]);
  });

  it("Regeln von Agent und Projekt sehen die Angaben des Aufrufs", async () => {
    const { app, t } = await setup();
    const agents = new AgentStore(app.sync.store);
    const project = agents.createProject("Site"), writer = agents.createAgent({ name: "Writer" });
    agents.updateProject(project.id, { permissions: "deny mcp__linear__create_issue(Internal*)" });
    app.sync.store.transact("rules", (tx) => updateRecord<AgentData>(tx, AGENT_TYPE, writer.id, (d) => { d.permissions = { mode: "free", rules: "deny mcp__linear__create_issue(*salary*)\ndeny mcp__linear__list_issues(Internal)" }; }));
    const c = await client(`${app.url}/mcp?run=${run(app, { projectID: project.id, agentID: writer.id })}`);
    const call = async (name: string, args: Record<string, unknown>) => textOf(await c.callTool({ name, arguments: args }));
    for (const title of ["Internal plan", "New salary"]) expect(await call("mcp__linear__create_issue", { title })).toContain("Not allowed by the permission rules");
    expect(await call("mcp__linear__list_issues", { query: "Internal" })).toContain("Not allowed by the permission rules");
    expect(agents.runs().some((r) => r.data.approval)).toBe(false);
    expect(t.state.created).toEqual([]);
    expect(await call("mcp__linear__list_issues", { query: "Open" })).toBe("Fix login");
    expect(await call("mcp__linear__create_issue", { title: "Public" })).toContain("Asked the user");
  });

  it("die Liste des Projekts schränkt ein; ein pausiertes Projekt gibt nichts", async () => {
    const { app } = await setup();
    const agents = new AgentStore(app.sync.store);
    const project = agents.createProject("Site");
    const id = run(app, { projectID: project.id });
    const host = () => app.connections.host(() => runScope(app.sync.store, id));
    expect((await host())?.specs).toHaveLength(2);
    const set = (f: (d: ProjectData) => void) => app.sync.store.transact("p", (tx) => updateRecord<ProjectData>(tx, PROJECT_TYPE, project.id, f));
    set((d) => { d.connections = ["other"]; });
    expect(await host()).toBeUndefined();
    set((d) => { delete d.connections; d.status = "paused"; });
    expect(await host()).toBeUndefined();
  });

  it("ein langsamer Dienst hält einen Lauf nicht auf", async () => {
    const slow = await listen(createServer(() => { /* antwortet nie */ }));
    const { app, shared } = await setup();
    addConnection(app.sync.store, { name: "Slow", transport: "http", url: `${slow}/mcp`, exposeToAgents: true }, "conn-slow");
    shared.putConnection("conn-slow", `${slow}/mcp`, { auth: "token", token: "t" });
    const started = Date.now();
    const host = await app.connections.host(() => ({}), 300);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(host?.specs.map((s) => s.name)).toEqual(["mcp__linear__list_issues", "mcp__linear__create_issue"]);
    // Dieselbe Verbindung hält auch den nächsten Aufruf nicht noch einmal auf (sonst liefe der Test in seine Frist).
    expect((await app.connections.host(() => ({}), 60_000))?.specs).toHaveLength(2);
  });

  it("eine CLI verbindet sich mit /mcp, ohne auf einen langsamen Dienst zu warten; erst die Werkzeugliste wartet", async () => {
    let asked = 0;
    const slow = await listen(createServer(() => { asked++; }));
    const { app, shared } = await setup();
    addConnection(app.sync.store, { name: "Slow", transport: "http", url: `${slow}/mcp`, exposeToAgents: true }, "conn-slow");
    shared.putConnection("conn-slow", `${slow}/mcp`, { auth: "token", token: "t" });
    // `initialize` und `notifications/initialized` warteten bisher je acht Sekunden, eigene Werkzeuge ebenso.
    const c = await client(`${app.url}/mcp?connections=chat`);
    expect(textOf(await c.callTool({ name: "list_databases", arguments: {} }))).toBeDefined();
    // Der Dienst wird trotzdem schon gefragt.
    await until(() => asked > 0);
  });
});

describe("API-Schlüssel und Kalender-Links", () => {
  it("ein Schlüssel aus der App führt Chats auf allen Geräten aus, wird aber nie Standard vor einem Abo", async () => {
    const shared = new SharedAccounts();
    const seen: string[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get("authorization") ?? "");
      return new Response('data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "Content-Type": "text/event-stream" } });
    }) as typeof fetch;
    const make = (store: WorkspaceStore) => new ServerAgents(store, { env: {}, shared, fetch: fakeFetch as never });
    const app = await startApp({ scheduleEvery: false, shared, agentModels: make });
    cleanup.push(() => app.close());
    const at = `${app.url}/connections/v1/models`;
    expect((await put(`${at}/unknown`, { key: "k", models: [] })).status).toBe(400);
    expect((await put(`${at}/compatible`, { key: "k", models: ["m"] })).status).toBe(400);
    const saved = await put(`${at}/openai`, { key: "sk-secret", models: ["gpt-x"] });
    expect(saved.body).toEqual({ kind: "openai", models: ["gpt-x"] });
    const providers = await get(`${app.url}/agents/v1/providers`);
    expect(JSON.stringify(providers.body)).not.toContain("sk-secret");
    expect((providers.body as { providers: { id: string }[] }).providers.find((p) => p.id === "openai")).toMatchObject({ ready: true, shared: true, models: ["gpt-x"] });
    const chat = (ref: string) => fetch(`${app.url}/agents/v1/model`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ ref, messages: [], tools: [], maxTokens: 100 }) });
    const ok = await chat("openai/gpt-x");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("Hi");
    expect(seen).toEqual(["Bearer sk-secret"]);
    expect((await chat("openai/gpt-other")).status).toBe(409);
    expect((await del(`${at}/openai`)).status).toBe(200);
    expect((await chat("openai/gpt-x")).status).toBe(409);
  });

  it("keeps explicit shared chats available without guessing a default for scheduled work", async () => {
    const shared = new SharedAccounts();
    shared.putModel("openai", { key: "test", models: ["example", "other"] });
    const make = (model: string) => new ServerAgents(undefined as never, {
      env: { BASED_AGENT_PROVIDER: "openai", BASED_AGENT_MODEL: model }, shared,
    });
    const unspecified = make("");
    const status = await unspecified.status();
    expect(status.find(p => p.isDefault)).toMatchObject({ id: "openai", ready: true, shared: true });
    expect(resolveServerModel(status)).toMatchObject({ ready: false, fix: expect.stringContaining("BASED_AGENT_MODEL=openai/<model>") });
    expect(await unspecified.chatProvider("openai/example")).toMatchObject({ model: "example" });
    expect(await unspecified.chatProvider("openai/unknown")).toBeUndefined();
    expect(resolveServerModel(await make("openai/other").status())).toMatchObject({ ready: true, ref: "openai/other" });
  });

  it("ein Schlüssel in der Umgebung des Servers geht vor", () => {
    const shared = new SharedAccounts();
    shared.putModel("anthropic", { key: "from-app", models: ["claude-a"] });
    const env = { BASED_ANTHROPIC_API_KEY: "from-env" };
    const agents = new ServerAgents(undefined as never, { env, shared });
    expect(agents.keyed()).toEqual(["anthropic"]);
    return agents.status().then((s) => expect(s.find((p) => p.id === "anthropic")).not.toHaveProperty("shared"));
  });

  it("holt einen Kalender über seine Kennung; die Adresse bleibt am Server", async () => {
    const ics = await listen(createServer((_req, res) => { res.end("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"); }));
    const app = await startApp({ scheduleEvery: false, calendar: { allowHttp: true, lookup: ((_h: string, _o: unknown, cb: (e: null, a: unknown, f?: number) => void) => cb(null, [{ address: "127.0.0.1", family: 4 }], 4)) as never } });
    cleanup.push(() => app.close());
    const link = `${ics.replace("127.0.0.1", "calendar.test")}/secret-link.ics`;
    const saved = await put(`${app.url}/connections/v1/calendars/work`, { name: "Work", url: link });
    expect(saved.body).toEqual({ id: "work", name: "Work", host: "calendar.test" });
    const r = await fetch(`${app.url}/local/calendar/fetch`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ id: "work" }) });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("VCALENDAR");
    expect((await put(`${app.url}/connections/v1/calendars/work`, { name: "Office", paused: true })).body).toEqual({ id: "work", name: "Office", host: "calendar.test", paused: true });
    expect(JSON.stringify((await get(`${app.url}/connections/v1`)).body)).not.toContain("secret-link");
    await del(`${app.url}/connections/v1/calendars/work`);
    expect((await post(`${app.url}/local/calendar/fetch`, { id: "work" })).status).toBe(404);
  });
});

it("mit Kennung kommt die Antwort eines Werkzeugs, sobald sie da ist, auch wenn die Gegenseite den Strom offen lässt", async () => {
  let closed = 0;
  const provider = createServer((req, res) => {
    req.resume();
    res.on("close", () => { closed++; });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write('event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\r\n\r\ndata: {"jsonrpc":"2.0","id":1,"resu');
    setTimeout(() => res.write('lt":{"content":[{"type":"text","text":"Größe"}]}}\r\n\r\n'), 20);
  });
  const url = `${await listen(provider)}/mcp`, app = await startApp({ scheduleEvery: false, shared: new SharedAccounts({ allowHttp: true }) });
  cleanup.push(() => app.close());
  addConnection(app.sync.store, { name: "Slow", transport: "http", url, exposeToAgents: true }, "conn-1");
  await put(`${app.url}/connections/v1/mcp/conn-1`, { auth: "token", url, token: "x" });
  const ask = () => fetch(app.url + withOperation("/connections/v1/mcp/conn-1/relay", "4f0c1c1e-0000-4000-8000-000000000009"), {
    method: "POST", headers: { ...auth, "Content-Type": "application/json" }, signal: AbortSignal.timeout(3000),
    body: JSON.stringify({ message: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create", arguments: {} } } }),
  }).then((r) => r.text());
  const first = await ask();
  expect(first).toContain('"text":"Größe"');
  expect(await ask()).toBe(first);
  await until(() => closed === 1);
});
