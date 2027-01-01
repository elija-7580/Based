// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Einmal anmelden, überall nutzen: zwei Geräte mit demselben Arbeitsbereich an einem Based-Server. Der Server ist hier
// nachgestellt (Form der Antworten wie apps/server/src/shared-routes.ts); gegen den echten läuft
// e2e/shared-accounts.spec.ts.
import { connectionFromCatalog, MCP_CATALOG, oauthRefFor } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CalendarStore } from "../calendar/store.js";
import { AiConfig } from "../chat/aiConfig.js";
import { McpRuntime, type ConnectionsBackend } from "../chat/mcp.js";
import { ServerRuntime } from "../chat/serverRuntime.js";
import { prompts } from "../shell/prompts.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import { bindWorkspace } from "./googleServer.js";
import { SharedAccountsClient, shareableModel } from "./shared.js";

const SERVER = "https://based.example";
type Row = { id: string; url: string; auth: string; token?: string; oauth?: { tokens: { access_token: string } }; accountID?: string; service?: string; access?: string; at: number; signIn?: boolean };

/** Der Based-Server mit einem MCP-Server dahinter, der nur `good` annimmt. */
function based(o: { old?: boolean; manage?: boolean; drive?: boolean } = {}) {
  const rows = new Map<string, Row>();
  const models = new Map<string, { kind: string; key?: string; baseURL?: string; models: string[] }>();
  const calendars = new Map<string, { id: string; name: string; url: string; paused?: boolean }>();
  const log: string[] = [];
  let at = 0;
  const state = { down: false, refuse: "" };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(SERVER, ""), method = init?.method ?? "GET";
    if (state.down) throw new TypeError("Failed to fetch");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer device");
    log.push(`${method} ${path}`);
    if (path === "/agents/v1/providers") {
      const plan = { id: "claude", name: "Claude plan", kind: "plan", ready: true, summary: "", isDefault: true };
      return Response.json({ executes: true, model: { ready: true, ref: "claude/auto", source: "plan" }, providers: [plan, ...[...models.values()].map((m) => ({ id: m.kind, name: m.kind, kind: "key", ready: true, summary: "Key added in Based.", isDefault: false, shared: true, models: m.models }))] });
    }
    if (o.old) return Response.json({ error: "not found" }, { status: 404 });
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (path === "/local/calendar/fetch") {
      const c = calendars.get(String(body.id));
      return c ? new Response(ics("Shared")) : Response.json({ error: "gone" }, { status: 404 });
    }
    const [, , , area, id, relay] = path.split("/");
    if (!area) return Response.json({ ...(o.drive ? { drive: true } : {}), manage: o.manage !== false, connections: [...rows.values()].map((r) => ({ id: r.id, url: r.url, auth: r.auth, at: r.at, signIn: r.signIn === true, ...(r.accountID ? { google: { accountID: r.accountID, service: r.service } } : {}), ...(o.drive && r.url.includes("//drivemcp.") ? { access: r.access ?? "read" } : {}) })),
      models: [...models.values()].map(({ key: _key, ...m }) => m), calendars: [...calendars.values()].map((c) => ({ id: c.id, name: c.name, host: new URL(c.url).hostname, ...(c.paused ? { paused: true } : {}) })) });
    if (relay === "access") { rows.get(id!)!.access = String(body.access); return Response.json({}); }
    if (relay?.startsWith("files")) return new Response(JSON.stringify({ status: 200, type: "application/json" }) + "\n" + JSON.stringify({ path: decodeURIComponent(relay.split("path=")[1]!) }));
    if (relay) {
      const r = rows.get(id!)!;
      if (r.token !== "good" && r.oauth?.tokens.access_token !== "good" && r.auth !== "google") { r.signIn = true; return Response.json({ error: "Sign in again.", signIn: true }, { status: 409 }); }
      const msg = body.message as { id?: number; method: string };
      const result = msg.method === "initialize" ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } }
        : msg.method === "tools/list" ? { tools: [{ name: "list_issues", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, ...(rows.get(id!)!.url.includes("//drivemcp.") ? [{ name: "trash_file", inputSchema: { type: "object" } }] : [])] }
        : { content: [{ type: "text", text: "Grüße" }] };
      const head = msg.id === undefined ? { status: 202 } : { status: 200, type: "application/json", session: "s1" };
      const bytes = new TextEncoder().encode(JSON.stringify(head) + "\n" + (msg.id === undefined ? "" : JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })));
      // In kleinen Stücken: Kopfzeile und Umlaute werden mittendrin geteilt.
      return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); } }));
    }
    if (method === "DELETE") return ({ mcp: rows, models, calendars }[area] as Map<string, unknown>).delete(id!) ? Response.json({ ok: true }) : Response.json({ error: "Nothing to remove." }, { status: 404 });
    if (state.refuse) return Response.json({ error: state.refuse }, { status: 400 });
    if (area === "mcp") rows.set(id!, { ...(body as unknown as Row), id: id!, at: ++at });
    if (area === "models") models.set(id!, { ...models.get(id!), ...(body as unknown as { models: string[] }), kind: id! });
    if (area === "calendars") {
      if (body.url && [...calendars.values()].some((c) => c.id !== id && c.url === body.url)) return Response.json({ error: "That calendar is already connected." }, { status: 409 });
      calendars.set(id!, { ...calendars.get(id!), ...(body as unknown as { name: string; url: string }), id: id! });
    }
    return Response.json({});
  }) as typeof fetch;
  return { rows, models, calendars, log, state, fetch: fetchImpl };
}

const ics = (title: string) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${title}\r\nSUMMARY:${title}\r\nDTSTART:20261211T090000\r\nDTEND:20261211T100000\r\nEND:VEVENT\r\nEND:VCALENDAR`;

const open: McpRuntime[] = [];
afterEach(async () => { for (const rt of open.splice(0)) await rt.close(); });

/** Ein Gerät: eigene Ablage für Geheimnisse, gemeinsamer Arbeitsbereich. */
function device(server: ReturnType<typeof based>, store: WorkspaceStore) {
  const host = new AgentHost(store);
  const backend: ConnectionsBackend = { agents: <T>(a: AgentAction) => Promise.resolve(host.handle(a)).then((r) => structuredClone(r) as T) } as ConnectionsBackend;
  const secrets = new SecretStore(memoryKV());
  let now = 1;
  const client = new SharedAccountsClient({ server: () => ({ url: SERVER, token: "device" }), fetch: server.fetch, now: () => (now += 60_000) });
  // Ohne den Server ginge es hier direkt an den Dienst; das darf nach dem Teilen nicht mehr passieren.
  const direct: string[] = [];
  const rt = new McpRuntime(backend, () => secrets, (async (url: RequestInfo | URL) => { direct.push(String(url)); return new Response("unauthorized", { status: 401 }); }) as typeof fetch, {}, client);
  open.push(rt);
  return { rt, secrets, client, direct };
}
const workspace = () => new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
const tracker = { name: "Tracker", transport: "http" as const, url: "https://tracker.example/mcp" };

describe("Verbindungen am Based-Server", () => {
  it("ein Token gilt auf dem zweiten Gerät ohne neue Eingabe und liegt auf keinem Gerät", async () => {
    const server = based(), store = workspace();
    const mac = device(server, store), phone = device(server, store);
    const c = await mac.rt.add(tracker, "good", true);
    await mac.rt.verify(c.id);
    expect(await mac.secrets.getSecret(c.data.secretRef!)).toBeUndefined();
    await phone.rt.refresh();
    await phone.rt.verify(c.id);
    expect(phone.rt.getState().status[c.id]).toMatchObject({ status: "ready", tools: 1, place: "everywhere" });
    expect((await phone.rt.tools()!.call("mcp__tracker__list_issues", {})).text).toBe("Grüße");
    expect([...mac.direct, ...phone.direct]).toEqual([]);
    expect(JSON.stringify([phone.rt.getState(), phone.client.getState(), mac.rt.getState()])).not.toContain("good");
    await phone.rt.remove(c.id);
    expect(server.rows.size).toBe(0);
  });

  it("lehnt der Server ab, bleibt keine halbe Verbindung stehen", async () => {
    const server = based(), mac = device(server, workspace());
    server.state.refuse = "Only https:// servers can be used on every device.";
    await expect(mac.rt.add(tracker, "good", true)).rejects.toThrow(/Only https/);
    await mac.rt.refresh();
    expect(mac.rt.getState().connections).toEqual([]);
  });

  it("eine Anmeldung vom Gerät wandert zum Server; abgelaufen heißt überall neu anmelden, einmal", async () => {
    const server = based(), store = workspace();
    const mac = device(server, store), phone = device(server, store);
    const c = await mac.rt.add(connectionFromCatalog(MCP_CATALOG.find((e) => e.id === "linear")!));
    expect(mac.rt.getState().status[c.id]).toMatchObject({ signIn: true });
    await expect(mac.rt.share(c.id)).rejects.toThrow("Sign in on this device first.");
    const record = (token: string) => JSON.stringify({ tokens: { access_token: token, token_type: "Bearer", refresh_token: "r" }, client: { client_id: "dyn" }, redirect: SERVER, verifier: "v" });
    await mac.secrets.setSecret(oauthRefFor(c.id), record("good"));
    await mac.rt.share(c.id);
    expect(await mac.secrets.getSecret(oauthRefFor(c.id))).toBeUndefined();
    expect(server.rows.get(c.id)).toMatchObject({ auth: "oauth", oauth: { client: { client_id: "dyn" } } });
    expect(JSON.stringify(server.rows.get(c.id))).not.toContain("verifier");
    await phone.rt.refresh();
    expect((await phone.rt.test(c.id)).status).toBe("ready");
    server.rows.get(c.id)!.oauth!.tokens.access_token = "expired";
    expect(await phone.rt.test(c.id)).toMatchObject({ status: "failed", signIn: true, error: "Sign in again.", place: "everywhere" });
    // Am Handy neu angemeldet: gilt auch am Mac wieder.
    await phone.secrets.setSecret(oauthRefFor(c.id), record("good"));
    await phone.rt.share(c.id);
    expect((await phone.rt.test(c.id)).status).toBe("ready");
    await mac.client.refresh(true);
    await mac.rt.verifyNew([c.id]);
    expect(mac.rt.getState().status[c.id]).toMatchObject({ status: "ready" });
  });

  it("ein geteiltes Token geht nie an eine andere Adresse", async () => {
    const server = based(), mac = device(server, workspace());
    const c = await mac.rt.add(tracker, "good", true);
    await expect(mac.rt.update(c.id, { url: "https://elsewhere.example/mcp" })).rejects.toThrow(/Enter the token again/);
    expect(mac.rt.getState().connections[0]!.data.url).toBe(tracker.url);
    await mac.rt.update(c.id, { url: "https://elsewhere.example/mcp" }, "good");
    expect(server.rows.get(c.id)).toMatchObject({ url: "https://elsewhere.example/mcp", token: "good" });
    await mac.rt.update(c.id, { name: "Renamed" });
    expect((await mac.rt.test(c.id)).status).toBe("ready");
  });

  it("ohne passenden Server, nur gekoppelt oder Google Drive an einem älteren Server: alles bleibt auf dem Gerät", async () => {
    for (const o of [{ old: true }, { manage: false }]) {
      const server = based(o), mac = device(server, workspace());
      const c = await mac.rt.add(tracker, "good", true);
      expect(await mac.secrets.getSecret(c.data.secretRef!)).toBe("good");
      expect(mac.rt.canShare(c)).toBe(false);
      expect(mac.rt.getState().status[c.id]?.place).toBe(o.old ? undefined : "device");
      expect(server.log.some((l) => l.startsWith("PUT"))).toBe(false);
    }
    const mac = device(based(), workspace());
    const drive = await mac.rt.add(connectionFromCatalog(MCP_CATALOG.find((e) => e.id === "google-drive")!));
    expect(mac.rt.canShare(drive)).toBe(false);
  });

  it("Google Drive zieht mit seiner Einstellung um: Dateiansicht über den Server, KI nur wie erlaubt", async () => {
    const server = based({ drive: true }), store = workspace();
    const mac = device(server, store), phone = device(server, store);
    const c = await mac.rt.add(connectionFromCatalog(MCP_CATALOG.find((e) => e.id === "google-drive")!));
    await mac.secrets.setSecret(oauthRefFor(c.id), JSON.stringify({ tokens: { access_token: "good", token_type: "Bearer", refresh_token: "r" }, client: { client_id: "web" }, redirect: SERVER }));
    expect(mac.rt.canShare(c)).toBe(true);
    // Auf Ordner begrenzt: der Server kennt das nicht, also zieht nichts still auf das ganze Drive um.
    const policies = new Map([["based.drive.google.access.v1." + c.id, JSON.stringify({ mode: "read", folders: [{ id: "deals", name: "Deals" }] })]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => policies.get(k) ?? null });
    await expect(mac.rt.share(c.id)).rejects.toThrow(/limited to chosen folders/);
    expect(server.rows.size).toBe(0);
    expect(await mac.secrets.getSecret(oauthRefFor(c.id))).toContain("good");
    policies.clear();
    await mac.rt.share(c.id);
    expect(server.rows.get(c.id)).toMatchObject({ auth: "oauth", access: "read" });
    expect(await mac.secrets.getSecret(oauthRefFor(c.id))).toBeUndefined();

    await phone.rt.refresh();
    await phone.rt.verify(c.id);
    expect(phone.rt.serverDrive(c.id)).toBe("read");
    expect(phone.rt.tools()!.specs.map((s) => s.name)).toEqual(["mcp__google_drive__list_issues"]);
    expect(await (await phone.rt.serverDriveFile(c.id, "?q=x&pageSize=1")).json()).toEqual({ path: "?q=x&pageSize=1" });
    const before = phone.rt.tools()!;
    await phone.rt.setServerDrive(c.id, "edit");
    expect(phone.rt.tools()!.specs).toHaveLength(2);
    await phone.rt.setServerDrive(c.id, "off");
    expect(phone.rt.tools()).toBeUndefined();
    expect((await before.call("mcp__google_drive__list_issues", {})).isError).toBe(true);
    expect([...mac.direct, ...phone.direct].filter((u) => u.includes("www.googleapis"))).toEqual([]);
    vi.unstubAllGlobals();
  });

  it("ein kurzer Ausfall nimmt nichts weg", async () => {
    const server = based(), mac = device(server, workspace());
    const c = await mac.rt.add(tracker, "good", true);
    server.state.down = true;
    await mac.client.refresh(true);
    expect(mac.client.getState()).toMatchObject({ available: true, unreachable: true, connections: [{ id: c.id }] });
    server.state.down = false;
    expect((await mac.rt.test(c.id)).status).toBe("ready");
  });

  it("die Google-Werkzeuge eines Gmail-Kontos gelten auf jedem Gerät; eine neue Anmeldung ersetzt sie", async () => {
    const server = based(), store = workspace();
    const mac = device(server, store), phone = device(server, store);
    const docs = { service: "google-docs", key: "k1" };
    expect(await bindWorkspace(mac.rt, mac.secrets, SERVER, "mail", [docs], mac.client)).toBe(1);
    await phone.rt.refresh();
    const [c] = phone.rt.getState().connections;
    expect((await phone.rt.test(c!.id)).status).toBe("ready");
    expect(await bindWorkspace(phone.rt, phone.secrets, SERVER, "mail", [{ ...docs, key: "k2" }], phone.client)).toBe(1);
    expect(phone.rt.getState().connections).toHaveLength(1);
    expect(server.rows.get(c!.id)).toMatchObject({ auth: "google", key: "k2" });
    await bindWorkspace(phone.rt, phone.secrets, SERVER, "mail", [], phone.client);
    expect(server.rows.size).toBe(0);
  });
});

describe("API-Schlüssel am Based-Server", () => {
  function ai(server: ReturnType<typeof based>) {
    const kept = new Map<string, string>();
    const secrets = new SecretStore(memoryKV());
    const at = { url: SERVER, token: "device" };
    const runtime = new ServerRuntime({ server: () => at, fetch: server.fetch });
    const client = new SharedAccountsClient({ server: () => at, fetch: server.fetch });
    const config = new AiConfig({ server: () => at, runtime: () => runtime, automaticServer: () => true, shared: () => client, secrets: () => secrets, storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) } });
    const load = async () => { await config.load(); await client.refresh(true); await config.refreshProviders(); };
    return { config, secrets, load };
  }
  const claude = { baseURL: "https://api.anthropic.com", models: ["claude-opus-5-6"] };

  it("ein Schlüssel vom Mac steht am Handy im Chat zur Wahl, ohne dort zu liegen", async () => {
    const server = based(), mac = ai(server), phone = ai(server);
    await mac.load(); await phone.load();
    await mac.config.shareKey("anthropic", claude, "sk-secret");
    await mac.config.saveProvider("anthropic", claude, "sk-secret");
    await phone.load();
    const choice = phone.config.models().find((m) => m.ref === "anthropic/claude-opus-5-6");
    expect(choice).toMatchObject({ source: "server", usable: true });
    // Das Abo am Server bleibt der Standard, der Schlüssel ist eine Wahl.
    expect(phone.config.activeModel()?.ref).toBe("claude/auto");
    phone.config.setModel(choice!.ref);
    expect(phone.config.activeModel()).toMatchObject({ ref: choice!.ref, source: "server" });
    expect(phone.config.needsApproval()).toBe(false);
    expect((await phone.config.provider(choice!)).id).toBe("anthropic");
    expect(await phone.secrets.getSecret("ai:anthropic")).toBeUndefined();
    expect(JSON.stringify(phone.config.sharedKey("anthropic"))).not.toContain("sk-secret");
    // Am Mac bleibt der eigene Schlüssel der kürzere Weg.
    expect(mac.config.models().filter((m) => m.ref === choice!.ref)).toEqual([expect.not.objectContaining({ source: "server" })]);
    await phone.config.unshareKey("anthropic");
    expect(phone.config.models().some((m) => m.kind === "anthropic")).toBe(false);
    expect(phone.config.activeModel()).toBeUndefined();
  });

  it("vorhandene Schlüssel bleiben am Gerät, bis man sie freigibt; lokale Server nie", async () => {
    const server = based(), mac = ai(server);
    await mac.config.saveProvider("anthropic", claude, "sk-old");
    await mac.load();
    expect(server.models.size).toBe(0);
    expect(mac.config.canShareKey("anthropic", claude.baseURL)).toBe(true);
    await mac.config.shareKey("anthropic");
    expect(server.models.get("anthropic")).toMatchObject({ key: "sk-old", models: claude.models });
    for (const [kind, url] of [["compatible", "http://localhost:1234/v1"], ["compatible", "http://127.0.0.1:1234"], ["ollama", "https://ollama.example"], ["compatible", ""]] as const) expect(shareableModel(kind, url)).toBe(false);
    expect(shareableModel("compatible", "https://models.example/v1")).toBe(true);
  });

  it("a key for a public http address is not handed to the server either", async () => {
    const server = based(), mac = ai(server);
    await mac.load();
    await expect(mac.config.shareKey("compatible", { baseURL: "http://models.example/v1", models: ["m"] }, "sk-secret")).rejects.toThrow("Use an https:// address");
    expect(server.models.size).toBe(0);
    await mac.config.shareKey("compatible", { baseURL: "http://192.168.1.4:1234/v1", models: ["m"] }, "sk-secret");
    expect(server.models.size).toBe(1);
  });
});

describe("Kalender-Links am Based-Server", () => {
  function calendar(server: ReturnType<typeof based>) {
    const kept = new Map<string, string>();
    const vault = { getSecret: async (n: string) => kept.get(n), setSecret: async (n: string, v: string | undefined) => void (v === undefined ? kept.delete(n) : kept.set(n, v)) };
    const client = new SharedAccountsClient({ server: () => ({ url: SERVER, token: "device" }), fetch: server.fetch });
    const store = new CalendarStore({ vault, shared: client, now: () => new Date(2026, 11, 11, 8).getTime(), fetch: async () => ics("Local") });
    return { kept, client, store };
  }
  const url = "https://calendar.google.com/ical/secret/basic.ics";

  it("ein Link gilt überall, lässt sich überall anhalten und entfernen und steht auf keinem Gerät", async () => {
    const server = based(), mac = calendar(server), phone = calendar(server);
    await mac.client.refresh(); await phone.client.refresh();
    const c = await mac.store.add({ url, name: "Work", everywhere: true });
    expect(c).toMatchObject({ place: "everywhere", host: "calendar.google.com", events: 1 });
    expect(mac.kept.size).toBe(0);
    await phone.client.refresh(true);
    await phone.store.refresh(true);
    expect(phone.store.getState().events.map((e) => [e.title, e.calendar])).toEqual([["Shared", "Work"]]);
    expect(JSON.stringify(phone.store.getState())).not.toContain("secret");
    await phone.store.setPaused(c.id, true);
    expect(server.calendars.get(c.id)).toMatchObject({ paused: true, url });
    await mac.client.refresh(true);
    expect(mac.store.getState().calendars[0]).toMatchObject({ paused: true });
    await phone.store.remove(c.id);
    await mac.client.refresh(true);
    expect(mac.store.getState()).toMatchObject({ calendars: [], events: [] });
  });

  it("ein vorhandener Link lässt sich freigeben; liegt er schon am Server, bleibt einer", async () => {
    const server = based(), mac = calendar(server), phone = calendar(server);
    await mac.client.refresh(); await phone.client.refresh();
    const a = await mac.store.add({ url }), b = await phone.store.add({ url });
    expect(a.place).toBe("device");
    await mac.store.share(a.id);
    expect(mac.store.getState().calendars).toEqual([expect.objectContaining({ id: a.id, place: "everywhere" })]);
    await phone.client.refresh(true);
    await phone.store.share(b.id);
    expect(phone.store.getState().calendars.map((c) => c.id)).toEqual([a.id]);
    expect(phone.kept.size).toBe(0);
  });
});

describe("Google Drive am Based-Server, während eine Änderung bestätigt wird", () => {
  it("checks the access again after the answer", async () => {
    const server = based({ drive: true }), mac = device(server, workspace());
    const c = await mac.rt.add(connectionFromCatalog(MCP_CATALOG.find((e) => e.id === "google-drive")!));
    await mac.secrets.setSecret(oauthRefFor(c.id), JSON.stringify({ tokens: { access_token: "good", token_type: "Bearer" }, client: { client_id: "web" }, redirect: SERVER }));
    vi.stubGlobal("localStorage", { getItem: () => null });
    await mac.rt.share(c.id);
    await mac.rt.setServerDrive(c.id, "edit");
    await mac.rt.verify(c.id);
    const host = mac.rt.tools()!;
    const calls = () => server.log.filter((l) => /\/relay(\?|$)/.test(l)).length;
    const change = async (access: "read" | "edit") => {
      const before = calls();
      const result = host.call("mcp__google_drive__trash_file", { id: "f1" });
      await vi.waitFor(() => expect(prompts.current()?.title).toBe("Allow this Google Drive change?"));
      await mac.rt.setServerDrive(c.id, access);
      prompts.settle(prompts.current()!.id, true);
      return { result: await result, sent: calls() - before };
    };
    expect(await change("read")).toEqual({ result: { text: "Drive access changed.", isError: true }, sent: 0 });
    await mac.rt.setServerDrive(c.id, "edit");
    expect(await change("edit")).toMatchObject({ result: { isError: false }, sent: 1 });
    vi.unstubAllGlobals();
  });
});

describe("Bindung an Server und Verbindung", () => {
  const conn = (url = tracker.url) => ({ id: "c1", data: { transport: "http", url } }) as unknown as Parameters<SharedAccountsClient["fetchFor"]>[0];
  /** Zwei Server mit derselben Verbindungskennung; `log` zeigt, wer welche Nachricht bekam. */
  function two() {
    const log: string[] = [];
    const urls: Record<string, string> = { "https://a.example": tracker.url, "https://b.example": tracker.url };
    let at = { url: "https://a.example", token: "t1" };
    const client = new SharedAccountsClient({ server: () => at, fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const { origin, pathname } = new URL(String(input));
      if (!pathname.endsWith("/relay")) return Response.json({ manage: true, connections: [{ id: "c1", url: urls[origin], auth: "token", at: 1, signIn: false }] });
      log.push(`${origin} ${new Headers(init?.headers).get("authorization")}`);
      return new Response(JSON.stringify({ status: 200, type: "application/json" }) + "\n{}");
    }) as typeof fetch });
    return { client, log, urls, move: (url: string, token: string) => { at = { url, token }; } };
  }
  const post = (f: typeof fetch, url = tracker.url) => f(url, { method: "POST", body: "{}" });

  it("nach einem Serverwechsel geht keine Anfrage der alten Verbindung an den neuen Server", async () => {
    const { client, log, move } = two();
    await client.refresh();
    const old = client.fetchFor(conn());
    await post(old);
    move("https://b.example", "t2");
    await expect(post(old)).rejects.toThrow("This connection has changed. Try again.");
    await client.refresh(true);
    await expect(post(old)).rejects.toThrow("This connection has changed. Try again.");
    expect(log).toEqual(["https://a.example Bearer t1"]);
    await post(client.fetchFor(conn()));
    expect(log.at(-1)).toBe("https://b.example Bearer t2");
  });

  it("does not reuse a transport for a second Google account at the same address", async () => {
    const server = based(), { client } = device(server, workspace());
    const set = (accountID: string) => client.putConnection(conn().id, tracker.url, { auth: "google", accountID, service: "google-docs", key: "fixture" });
    await set("first");
    const old = client.fetchFor(conn());
    await set("second");
    await expect(post(old)).rejects.toThrow("has changed");
    expect(server.log.some(entry => entry.includes("/relay"))).toBe(false);
    expect((await post(client.fetchFor(conn()))).ok).toBe(true);
  });

  it("dasselbe Based mit erneuertem Token gilt weiter", async () => {
    const { client, log, move } = two();
    await client.refresh();
    const f = client.fetchFor(conn());
    move("https://a.example/", "t9");
    await post(f);
    expect(log).toEqual(["https://a.example Bearer t9"]);
  });

  it("eine andere Adresse als die der Verbindung wird nicht weitergereicht", async () => {
    const { client, log, urls } = two();
    await client.refresh();
    const f = client.fetchFor(conn());
    await expect(post(f, "https://elsewhere.example/mcp")).rejects.toThrow("has changed");
    urls["https://a.example"] = "https://elsewhere.example/mcp";
    await client.refresh(true);
    await expect(post(f)).rejects.toThrow("has changed");
    expect(log).toEqual([]);
  });
});

describe("Entfernen am Based-Server", () => {
  const listed = { connections: [{ id: "c1", url: tracker.url, auth: "token", at: 1, signIn: false }], models: [{ kind: "openai", models: [] }], calendars: [{ id: "k1", name: "Work", host: "x" }] };
  const server = (o: { list: object; get?: number }) => new SharedAccountsClient({ server: () => ({ url: SERVER, token: "device" }), fetch: (async (_url: RequestInfo | URL, init?: RequestInit) =>
    init?.method === "DELETE" ? Response.json({ error: "not found" }, { status: 404 }) : Response.json({ manage: true, ...o.list }, { status: o.get ?? 200 })) as typeof fetch });
  const removals = (c: SharedAccountsClient) => [c.removeConnection("c1"), c.removeModel("openai"), c.removeCalendar("k1")];

  it("ein 404 vom falschen Weg ist kein Erfolg, solange der Eintrag noch in der Liste steht", async () => {
    for (const r of await Promise.allSettled(removals(server({ list: listed })))) expect(r).toMatchObject({ status: "rejected", reason: { status: 404, message: expect.stringContaining("could not remove") } });
  });
  it("wirklich weg (ein anderes Gerät war schneller) ist erledigt", async () => {
    for (const r of await Promise.allSettled(removals(server({ list: {} })))) expect(r.status).toBe("fulfilled");
  });
  it("lässt sich die Liste nicht lesen, gilt nichts als entfernt", async () => {
    for (const get of [404, 503]) for (const r of await Promise.allSettled(removals(server({ list: {}, get })))) expect(r.status).toBe("rejected");
  });
});

it("keeps Google tool choices separate for two accounts and disconnects only the selected account", async () => {
  const server = based(), mac = device(server, workspace());
  const bind = (id: string, key: string) => bindWorkspace(mac.rt, mac.secrets, SERVER, id,
    key ? [{ service: "google-docs", key }] : [], mac.client);
  await bind("primary", "first");
  await bind("secondary", "second");
  expect(server.rows.size).toBe(2);
  await bind("primary", "renewed");
  expect(server.rows.size).toBe(2);
  expect([...server.rows.values()]).toMatchObject([{ accountID: "primary", key: "renewed" }, { accountID: "secondary", key: "second" }]);
  await bind("primary", "");
  expect([...server.rows.values()]).toMatchObject([{ accountID: "secondary", key: "second" }]);
});

it("does not install a Google binding when the Based session changes during discovery", async () => {
  const server = based(), mac = device(server, workspace());
  const at = { url: SERVER, token: "device" };
  const shared = new SharedAccountsClient({ server: () => at, fetch: server.fetch });
  const refresh = vi.spyOn(mac.rt, "refresh").mockImplementationOnce(async () => { at.token = "other"; });
  try {
    await expect(bindWorkspace(mac.rt, mac.secrets, SERVER, "mail", [{ service: "google-docs", key: "first" }], shared))
      .rejects.toThrow("Based account changed");
    expect(server.rows.size).toBe(0);
    expect(mac.rt.getState().connections).toHaveLength(0);
  } finally { refresh.mockRestore(); }
});
