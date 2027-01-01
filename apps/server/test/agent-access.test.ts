// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agenten am Server können, was der Chat in der App kann (Elijá, 25.12.2026): Google Drive mit der Anmeldung am Server,
// und Läufe über ein Abo bekommen über `/mcp?run=` auch GitHub, freigegebene Ordner und Kalender-Links.
// Google ist hier nachgestellt; mit einem echten Konto ist nichts davon geprüft.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { addConnection, AgentStore, answerToolRequest, executeTool, MAIN_AGENT_ID, updateConnection } from "@based/brain";
import { calendarToolHost } from "@based/brain/calendar";
import { afterEach, describe, expect, it } from "vitest";
import { approvedCloudFolders, type CloudFolder } from "../src/cloud-folders.js";
import { DRIVE_MCP_URL, driveFileURL } from "../src/google-drive.js";
import { SharedAccounts } from "../src/shared-accounts.js";
import { runScope } from "../src/shared-tools.js";
import { auth, get, post, startApp, TOKEN } from "./helpers.js";
import { until } from "./mail-helpers.js";

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

/** Googles Drive-Server und die Drive-Schnittstelle; nur `state.access` gilt. */
function google() {
  const state = { access: "a1", renewals: 0, calls: [] as string[], files: [] as { url: string; method: string; body: string; type: string }[] };
  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/.well-known/oauth-protected-resource")) return Response.json({ resource: DRIVE_MCP_URL, authorization_servers: ["https://accounts.google.com"] });
    if (url.includes("/.well-known/")) return Response.json({ issuer: "https://accounts.google.com", authorization_endpoint: "https://accounts.google.com/auth", token_endpoint: "https://oauth2.googleapis.com/token", response_types_supported: ["code"], code_challenge_methods_supported: ["S256"] });
    if (url === "https://oauth2.googleapis.com/token") { state.renewals++; return Response.json({ access_token: state.access, token_type: "Bearer", expires_in: 3600 }); }
    if (new Headers(init?.headers).get("authorization") !== `Bearer ${state.access}`) return new Response("unauthorized", { status: 401 });
    if (url.startsWith("https://www.googleapis.com/")) {
      state.files.push({ url, method: init?.method ?? "GET", type: new Headers(init?.headers).get("content-type") ?? "", body: init?.body ? Buffer.from(init.body as Uint8Array).toString("utf8") : "" });
      return Response.json({ files: [{ id: "f1", name: "Offer.pdf" }] });
    }
    const msg = JSON.parse(String(init?.body)) as { id?: number; method: string; params?: { name?: string } };
    if (msg.id === undefined) return new Response(null, { status: 202 });
    if (msg.method === "tools/call") state.calls.push(msg.params!.name!);
    const schema = { type: "object" };
    const result = msg.method === "initialize" ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "drive", version: "1" } }
      : msg.method === "tools/list" ? { tools: [
        { name: "search_files", description: "Search", inputSchema: schema, annotations: { readOnlyHint: true } },
        { name: "read_file_content", description: "Read", inputSchema: schema }, // ohne Hinweis: gilt trotzdem als Lesen
        { name: "trash_file", description: "Trash", inputSchema: schema },
      ] }
      : { content: [{ type: "text", text: "Offer: 12,000 EUR" }] };
    return Response.json({ jsonrpc: "2.0", id: msg.id, result });
  }) as typeof fetch;
  return { state, request };
}

const send = async (method: string, url: string, body: unknown, headers: Record<string, string> = auth) => {
  const r = await fetch(url, { method, headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as Record<string, unknown> };
};
const oauth = { tokens: { access_token: "a1", refresh_token: "r1", token_type: "Bearer" }, client: { client_id: "web" } };

async function drive(access?: string) {
  const g = google();
  const shared = new SharedAccounts({ fetch: g.request });
  const app = await startApp({ scheduleEvery: false, shared });
  cleanup.push(() => app.close());
  addConnection(app.sync.store, { name: "Google Drive", transport: "http", url: DRIVE_MCP_URL, auth: "oauth", catalogID: "google-drive", exposeToAgents: true }, "drive");
  const at = `${app.url}/connections/v1/mcp/drive`;
  const saved = await send("PUT", at, { auth: "oauth", url: DRIVE_MCP_URL, oauth, client: { client_id: "web", client_secret: "client-secret" }, ...(access ? { access } : {}) });
  expect(saved.status).toBe(200);
  return { ...g, shared, app, at, saved };
}
const startRun = (app: Awaited<ReturnType<typeof startApp>>, extra: Record<string, unknown> = {}) =>
  new AgentStore(app.sync.store).createRun({ kind: "run", status: "running", agentID: MAIN_AGENT_ID, title: "Work", ...extra } as unknown as Parameters<AgentStore["createRun"]>[0]).id;
async function client(url: string) {
  const c = new Client({ name: "claude-code", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
  cleanup.push(() => c.close());
  return c;
}
const names = async (c: Client) => (await c.listTools()).tools.map((t) => t.name);
const textOf = (r: unknown) => (r as { content: { text: string }[] }).content.map((c) => c.text).join("\n");
const READ = ["mcp__google_drive__search_files", "mcp__google_drive__read_file_content"];

describe("Google Drive für Agenten am Server", () => {
  it("ein Lauf über das Abo liest Drive; ohne Angabe nur lesen, „Off“ gilt sofort", async () => {
    const { app, state, at, saved } = await drive();
    expect(saved.body).toMatchObject({ id: "drive", access: "read" });
    const c = await client(`${app.url}/mcp?run=${startRun(app)}`);
    expect((await names(c)).filter((n) => n.startsWith("mcp__"))).toEqual(READ);
    expect(textOf(await c.callTool({ name: READ[1]!, arguments: { fileId: "f1" } }))).toContain("12,000 EUR");
    // Was fehlt, lässt sich auch nicht blind aufrufen.
    expect((await c.callTool({ name: "mcp__google_drive__trash_file", arguments: {} }).catch(() => ({ isError: true }))).isError).toBe(true);
    expect((await send("PUT", `${at}/access`, { access: "off" })).body).toMatchObject({ access: "off" });
    expect((await names(c)).filter((n) => n.startsWith("mcp__"))).toEqual([]);
    expect(state.calls).toEqual(["read_file_content"]);
    expect((await send("PUT", `${at}/access`, { access: "all" })).status).toBe(400);
  });

  it("Ändern wartet auf „Allow“, auch wenn der Agent frei arbeiten darf und eine Regel es erlaubt", async () => {
    const { app, state } = await drive("edit");
    const id = startRun(app);
    const c = await client(`${app.url}/mcp?run=${id}`);
    const trash = "mcp__google_drive__trash_file";
    expect(textOf(await c.callTool({ name: trash, arguments: { fileId: "f1" } }))).toContain("Asked the user");
    const host = (await app.connections.host(() => runScope(app.sync.store, id)))!;
    const asked: string[] = [];
    const run = (name: string) => executeTool(host, { id: "1", name, arguments: {} }, { mode: "free", rules: () => "allow", approve: async (call) => { asked.push(call.name); return false; } }, new AbortController().signal, () => undefined);
    expect((await run(READ[0]!)).isError).toBe(false);
    expect(await run(trash)).toMatchObject({ isError: true, text: expect.stringContaining("declined") });
    expect(asked).toEqual([trash]);
    expect(state.calls).toEqual(["search_files"]);
    const agents = new AgentStore(app.sync.store);
    const request = agents.runs().find((r) => r.data.approval)!;
    answerToolRequest(app.sync.store, request.id, true);
    await until(() => agents.run(request.id)?.data.status === "done");
    expect(state.calls).toEqual(["search_files", "trash_file"]);
  });

  it("nur mit „Let agents use it“; die Einstellung überlebt eine neue Anmeldung", async () => {
    const { app, shared, at } = await drive("edit");
    const c = await client(`${app.url}/mcp?run=${startRun(app)}`);
    updateConnection(app.sync.store, "drive", { exposeToAgents: false });
    expect((await names(c)).filter((n) => n.startsWith("mcp__"))).toEqual([]);
    await send("PUT", at, { auth: "oauth", url: DRIVE_MCP_URL, oauth });
    expect(shared.driveAccess("drive")).toBe("edit");
    shared.putConnection("other", "https://x.dev/mcp", { auth: "none" }, "edit");
    expect(shared.driveAccess("other")).toBeUndefined();
    expect(() => shared.setDriveAccess("other", "edit")).toThrow(/not on the server/);
  });

  it("die Dateiansicht läuft über den Server, erneuert die Anmeldung und gibt kein Token heraus", async () => {
    const { app, state, at } = await drive("off");
    state.access = "a2";
    const list = await fetch(`${at}/files?path=${encodeURIComponent("?q=trashed = false&pageSize=100")}`, { headers: auth });
    const text = await list.text();
    expect(text).toContain("Offer.pdf");
    expect(text).not.toMatch(/a1|a2|r1/);
    expect(state.renewals).toBe(1);
    const type = "multipart/related; boundary=based_1";
    const up = await fetch(`${at}/files?path=${encodeURIComponent("?uploadType=multipart&supportsAllDrives=true&fields=id,name")}`, { method: "POST", headers: { ...auth, "Content-Type": type }, body: "--based_1\r\nÜ" });
    expect(up.status).toBe(200);
    expect(state.files.at(-1)).toMatchObject({ method: "POST", type, body: "--based_1\r\nÜ", url: expect.stringMatching(/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?/) });
    const before = state.files.length;
    for (const path of ["/../../oauth2/v1/userinfo", "/f1/permissions", "//evil.example", "/f1?key=x", "https://evil.example"]) {
      expect((await fetch(`${at}/files?path=${encodeURIComponent(path)}`, { headers: auth })).status, path).toBe(400);
    }
    const app2 = (await post(`${app.url}/devices/mcp`, { name: "Claude" })).body as { token: string };
    expect((await fetch(`${at}/files?path=`, { headers: { Authorization: `Bearer ${app2.token}` } })).status).toBeGreaterThanOrEqual(401);
    expect(state.files).toHaveLength(before);
    expect((await get(`${app.url}/connections/v1`)).body).toMatchObject({ drive: true, connections: [{ access: "off" }] });
  });

  it("ein nur gekoppeltes Gerät sieht Dateien, ändert aber nicht, was Agenten dürfen", async () => {
    const { app, at, shared } = await drive();
    const phone = (await post(`${app.url}/devices`, { name: "Phone" })).body as { token: string };
    const headers = { Authorization: `Bearer ${phone.token}` };
    expect((await fetch(`${at}/files?path=`, { headers })).status).toBe(200);
    expect((await send("PUT", `${at}/access`, { access: "edit" }, headers)).status).toBe(403);
    expect(shared.driveAccess("drive")).toBe("read");
  });

  it("baut nur Adressen der Dateiansicht", () => {
    expect(driveFileURL("/f1?alt=media&supportsAllDrives=true")).toBe("https://www.googleapis.com/drive/v3/files/f1?alt=media&supportsAllDrives=true");
    expect(driveFileURL("/f1/export?mimeType=text%2Fplain")).toBe("https://www.googleapis.com/drive/v3/files/f1/export?mimeType=text%2Fplain");
    expect(driveFileURL("/f1", true)).toBeUndefined();
    expect(driveFileURL("?uploadType=media", true)).toBeUndefined();
  });
});

describe("Läufe über ein Abo", () => {
  it("lesen freigegebene Ordner über mehrere Anfragen, bis der Lauf endet oder die Freigabe fällt", async () => {
    const dir = mkdtempSync(join(tmpdir(), "based-run-folders-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, "Quotes"));
    writeFileSync(join(dir, "Quotes", "Offer.txt"), "Budget 12");
    const folder: CloudFolder = { path: join(dir, "Quotes"), provider: "google", backgroundAgents: [MAIN_AGENT_ID] };
    const source = async () => [folder];
    const root = (await approvedCloudFolders(source))[0]!.id;
    const app = await startApp({ scheduleEvery: false, runFolders: source });
    cleanup.push(() => app.close());
    expect(await names(await client(`${app.url}/mcp`))).not.toContain("computer_read");
    expect(await names(await client(`${app.url}/mcp?connections=chat`))).not.toContain("computer_read");
    const id = startRun(app), c = await client(`${app.url}/mcp?run=${id}`);
    expect(await names(c)).toContain("computer_read");
    const file = { name: "computer_read", arguments: { id: `${root}/Offer.txt` } };
    expect((await c.callTool(file)).isError).toBe(true); // erst auflisten
    await c.callTool({ name: "computer_list", arguments: {} });
    await c.callTool({ name: "computer_list", arguments: { folder: root } });
    expect(textOf(await c.callTool(file))).toContain("Budget 12");
    new AgentStore(app.sync.store).saveMain((d) => { d.permissions.rules = "deny based.computer_read"; });
    expect((await c.callTool(file)).isError).toBe(true);
    new AgentStore(app.sync.store).saveMain((d) => { d.permissions.rules = ""; });
    const other = new AgentStore(app.sync.store).createRun({ kind: "run", status: "running", agentID: "gone", title: "x" } as unknown as Parameters<AgentStore["createRun"]>[0]).id;
    expect(await names(await client(`${app.url}/mcp?run=${other}`))).not.toContain("computer_read");
    new AgentStore(app.sync.store).updateRun(id, { status: "done" });
    expect(await names(c)).not.toContain("computer_read");
  });

  it("sehen GitHub; ein Kommentar wartet auf „Allow“ und wird dann wirklich ausgeführt", async () => {
    const app = await startApp({ scheduleEvery: false, github: { projects: { "studio/site": "p1" }, token: "gh-token", fetch: (async () => Response.json({}, { status: 404 })) as never } });
    cleanup.push(() => app.close());
    expect(await names(await client(`${app.url}/mcp`))).not.toContain("github_issue");
    const c = await client(`${app.url}/mcp?run=${startRun(app)}`);
    expect(await names(c)).toContain("github_issue");
    expect(textOf(await c.callTool({ name: "github_comment", arguments: { issue: "studio/site#7", body: "Done" } }))).toContain("Asked the user");
    const agents = new AgentStore(app.sync.store);
    const request = agents.runs().find((r) => r.data.approval)!;
    answerToolRequest(app.sync.store, request.id, true);
    // Das Issue gibt es hier nicht: das Werkzeug lief also und hat selbst geantwortet.
    const done = await until(() => { const d = agents.run(request.id)?.data; return d && !["needsYou", "queued", "running"].includes(d.status) ? d : undefined; });
    expect(done.result).toContain("No connected GitHub issue matches");
  });

  it("lesen Kalender-Links vom Server in der Zeit des Menschen", async () => {
    const shared = new SharedAccounts();
    const now = Date.parse("2026-12-25T23:30:00Z"); // in Berlin schon der 26.
    const text = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Standup\r\nDTSTART:20261226T080000Z\r\nDTEND:20261226T083000Z\r\nEND:VEVENT\r\nEND:VCALENDAR";
    const { createServer } = await import("node:http");
    const ics = createServer((q, r) => { r.end(q.url === "/offline.ics" ? "Unavailable" : text); });
    await new Promise<void>((r) => ics.listen(0, "127.0.0.1", r));
    cleanup.push(() => new Promise<void>((r) => { ics.closeAllConnections(); ics.close(() => r()); }));
    const port = (ics.address() as { port: number }).port;
    const app = await startApp({ scheduleEvery: false, shared, nowMillis: () => now, calendar: { allowHttp: true, lookup: ((_h: string, _o: unknown, cb: (e: null, a: unknown, f?: number) => void) => cb(null, [{ address: "127.0.0.1", family: 4 }], 4)) as never } });
    cleanup.push(() => app.close());
    const at = `${app.url}/connections/v1/calendars/work`;
    const c = await client(`${app.url}/mcp?run=${startRun(app)}`);
    expect(await names(c)).not.toContain("calendar_events");
    expect((await send("PUT", at, { name: "Work", url: `http://calendar.test:${port}/secret.ics`, zone: "Nowhere/Else" })).status).toBe(400);
    await send("PUT", at, { name: "Work", url: `http://calendar.test:${port}/secret.ics`, zone: "Europe/Berlin" });
    const got = textOf(await c.callTool({ name: "calendar_events", arguments: { days: 1 } }));
    expect(got).toContain("Saturday 26 December 2026 (times in Europe/Berlin)");
    expect(got).toContain("09:00–09:30: Standup");
    expect(got).not.toContain("secret");
    shared.putCalendar("other", { name: "Personal", url: `http://calendar.test:${port}/offline.ics` });
    const partial = textOf(await c.callTool({ name: "calendar_events", arguments: { days: 1 } }));
    expect(partial).toContain("Incomplete calendar coverage");
    expect(partial).toContain("Unavailable calendars: Personal");
    expect(partial).toContain("09:00–09:30: Standup");
    expect(partial).not.toMatch(/\.ics|secret/);
    await send("PUT", at, { name: "Work", paused: true });
    const unavailable = await c.callTool({ name: "calendar_events", arguments: { days: 1 } });
    expect(unavailable.isError).toBe(true);
    expect(textOf(unavailable)).not.toMatch(/No events|Standup|\.ics/);
    shared.putCalendar("other", { name: "Personal", paused: true });
    expect(await names(c)).not.toContain("calendar_events");
  });

  it("die Tage stimmen auch über eine Zeitumstellung", async () => {
    const asked: number[][] = [];
    const host = calendarToolHost({ calendars: async () => ["Work"], events: async (a, b) => { asked.push([a, b]); return []; } }, Date.now, () => "Europe/Berlin");
    await host.call("calendar_events", { from: "2026-10-25", days: 1 });
    expect(asked).toEqual([[Date.parse("2026-10-24T22:00:00Z"), Date.parse("2026-10-25T23:00:00Z")]]);
  });
});

it("a revoked Drive tool host stays retired after re-enabling the same account", async () => {
  const { app, shared, state } = await drive("edit");
  const id = startRun(app);
  const scope = () => runScope(app.sync.store, id);
  const old = (await app.connections.host(scope))!;
  shared.setDriveAccess("drive", "off");
  shared.setDriveAccess("drive", "edit");
  expect(await old.call(READ[0]!, {})).toMatchObject({ isError: true });
  expect(state.calls).toEqual([]);
  const fresh = (await app.connections.host(scope))!;
  expect((await fresh.call(READ[0]!, {})).isError).toBe(false);
  expect(state.calls).toEqual(["search_files"]);
});
