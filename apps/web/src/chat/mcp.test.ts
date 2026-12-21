// BSD-222: MCP-Laufzeit im Hauptthread gegen die echten Worker-Ops (AgentHost) und einen Fake-MCP-Server über fetch
// (Streamable HTTP mit JSON-Antworten): Token aus der verschlüsselten Ablage, nie im Record; Werkzeuge erst nach dem
// Verbinden; Ausschalten/Entfernen trennt; neues Token verbindet neu.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { connectionFromCatalog, MCP_CATALOG, oauthRefFor, type AgentData, type ProjectData } from "@based/brain";
import { describe, expect, it, vi } from "vitest";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import { McpRuntime, type ConnectionsBackend } from "./mcp.js";

/** Minimaler MCP-Server als fetch: initialize, tools/list, tools/call; verlangt `Bearer good`. */
function fakeMcp(onToolCall?: () => Promise<void>) {
  const calls: string[] = [];
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (headers.get("authorization") !== "Bearer good") return new Response("unauthorized", { status: 401 });
    if ((init?.method ?? "GET") !== "POST") return new Response(null, { status: 405 });
    const msg = JSON.parse(String(init!.body)) as { id?: number; method: string; params?: { name?: string; arguments?: { title?: string } } };
    calls.push(msg.method);
    if (msg.id === undefined) return new Response(null, { status: 202 });
    const reply = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }), { headers: { "Content-Type": "application/json" } });
    switch (msg.method) {
      case "initialize": return reply({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } });
      case "tools/list": return reply({ tools: [
        { name: "list_issues", description: "List", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
        { name: "create_issue", description: "Create", inputSchema: { type: "object", properties: { title: { type: "string" } } } },
      ] });
      case "tools/call":
        await onToolCall?.();
        return reply({ content: [{ type: "text", text: `${msg.params?.name}:${msg.params?.arguments?.title ?? ""}` }] });
      default: return new Response(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "no" } }), { headers: { "Content-Type": "application/json" } });
    }
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

function setup(onToolCall?: () => Promise<void>) {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const host = new AgentHost(store);
  const backend: ConnectionsBackend = { agents: <T>(a: AgentAction) => Promise.resolve(host.handle(a)).then((r) => structuredClone(r) as T) } as ConnectionsBackend;
  const secrets = new SecretStore(memoryKV());
  const mcp = fakeMcp(onToolCall);
  const rt = new McpRuntime(backend, () => secrets, mcp.fetch);
  return { store, rt, secrets, mcp };
}

describe("McpRuntime", () => {
  it("keeps completed Google tools ready while later credentials are still loading", async () => {
    const { rt, secrets, mcp } = setup();
    for (const id of ["google-drive", "google-docs"]) {
      await rt.add(connectionFromCatalog(MCP_CATALOG.find(c => c.id === id)!));
    }
    const ids = rt.getState().connections.map(c => c.id);
    for (const id of ids) {
      await secrets.setSecret(oauthRefFor(id), JSON.stringify({ tokens: { access_token: "good", token_type: "Bearer" } }));
    }
    const firstReady = new Promise<void>(resolve => {
      const stop = rt.subscribe(() => {
        if (rt.getState().status[ids[0]!]?.status === "ready") { stop(); resolve(); }
      });
    });
    const get = secrets.getSecret.bind(secrets);
    vi.spyOn(secrets, "getSecret").mockImplementation(async key => {
      if (key === oauthRefFor(ids[1]!)) await firstReady;
      return get(key);
    });
    try {
      const result = await rt.verifyNew(ids);
      expect(ids.map(id => result[id]?.status)).toEqual(["ready", "ready"]);
      expect(mcp.calls.filter(c => c === "initialize")).toHaveLength(2);
    } finally { await rt.close(); }
  });

  it("checks sharing for the exact connection again when a running agent calls a tool", async () => {
    const { rt, mcp } = setup();
    for (const domain of ["first", "second"]) {
      const c = await rt.add({ name: "Tracker", transport: "http", url: "https://" + domain + ".example/mcp" }, "good");
      await rt.update(c.id, { exposeToAgents: true });
    }
    await rt.ready();
    const agent: AgentData = { v: 1, kind: "main", permissions: { mode: "ask", rules: "" } };
    const host = rt.tools({ agent })!;
    const first = rt.getState().connections.find(c => c.data.url?.includes("first.example"))!;
    await rt.update(first.id, { exposeToAgents: false });
    expect((await host.call("mcp__tracker__list_issues", {})).isError).toBe(true);
    expect((await host.call("mcp__tracker_2__list_issues", {})).isError).toBe(false);
    expect(mcp.calls.filter(c => c === "tools/call")).toHaveLength(1);
    await rt.close();
  });

  it("withholds an in-flight result after the user revokes agent access", async () => {
    let finish!: () => void, started!: () => void;
    const request = new Promise<void>(resolve => { started = resolve; });
    const response = new Promise<void>(resolve => { finish = resolve; });
    const { rt } = setup(async () => { started(); await response; });
    const c = await rt.add({ name: "Tracker", transport: "http", url: "https://example.com/mcp" }, "good");
    await rt.update(c.id, { exposeToAgents: true });
    await rt.ready();
    const host = rt.tools({ agent: { v: 1, kind: "main", permissions: { mode: "ask", rules: "" } } })!;
    const result = host.call("mcp__tracker__list_issues", { title: "private content" });
    await request;
    await rt.update(c.id, { exposeToAgents: false });
    finish();
    expect(await result).toEqual({ isError: true, text: "Connection access changed." });
    await rt.close();
  });

  it("eigener Server mit Token: verbindet, Werkzeuge im Chat-Host, Token nur verschlüsselt", async () => {
    const { store, rt, secrets } = setup();
    const c = await rt.add({ name: "Tracker", transport: "http", url: "https://mcp.example/mcp" }, "good");
    await rt.ready();
    expect(rt.getState().status[c.id]).toMatchObject({ status: "ready", tools: 2, server: "fake" });
    const host = rt.tools()!;
    expect(host.specs.map((s) => s.name)).toEqual(["mcp__tracker__list_issues", "mcp__tracker__create_issue"]);
    expect(host.isWrite("mcp__tracker__create_issue")).toBe(true);
    expect(await host.call("mcp__tracker__create_issue", { title: "A" })).toEqual({ text: "create_issue:A", isError: false });
    expect(await secrets.getSecret(c.data.secretRef!)).toBe("good");
    expect(JSON.stringify(store.allRecords())).not.toContain("good");
  });

  it("falsches Token: Fehler im Zustand, keine Werkzeuge; neues Token verbindet neu", async () => {
    const { rt } = setup();
    const c = await rt.add({ name: "Tracker", transport: "http", url: "https://mcp.example/mcp" }, "bad");
    await rt.ready();
    expect(rt.getState().status[c.id]!.status).toBe("failed");
    expect(rt.getState().status[c.id]!.error).not.toContain("bad");
    expect(rt.tools()).toBeUndefined();
    await expect(rt.verify(c.id)).rejects.toThrow();
    await rt.update(c.id, {}, "good");
    await expect(rt.verify(c.id)).resolves.toBeUndefined();
    await rt.ready();
    expect(rt.getState().status[c.id]!.status).toBe("ready");
    expect(rt.tools()?.specs).toHaveLength(2);
  });

  it("aus, nicht für Agenten, entfernen", async () => {
    const { rt, secrets } = setup();
    const c = await rt.add({ name: "Tracker", transport: "http", url: "https://mcp.example/mcp" }, "good");
    await rt.ready();
    const agent = { v: 1 as const, kind: "main" as const, permissions: { mode: "ask" as const, rules: "" } };
    expect(rt.tools({ agent })).toBeUndefined();
    expect(rt.tools()?.specs).toHaveLength(2);
    await rt.update(c.id, { exposeToAgents: true });
    expect(rt.tools({ agent })?.specs).toHaveLength(2);
    await rt.update(c.id, { exposeToAgents: false });
    expect(rt.tools({ agent })).toBeUndefined();
    await rt.update(c.id, { enabled: false });
    expect(rt.getState().status[c.id]!.status).toBe("disabled");
    expect(rt.tools()).toBeUndefined();
    await rt.remove(c.id);
    expect(rt.getState().connections).toEqual([]);
    expect(await secrets.getSecret(c.data.secretRef!)).toBeUndefined();
  });
});

it("uses the same Google Drive account and connection permissions for REST and MCP", async () => {
  const { rt, secrets } = setup();
  const source = connectionFromCatalog(MCP_CATALOG.find((c) => c.id === "google-drive")!);
  const connection = await rt.add(source);
  const agent: AgentData = { v: 1, kind: "main", connections: [connection.id], permissions: { mode: "askEdits", rules: "" } };
  const project: ProjectData = { v: 1, status: "active", createdAt: 1, connections: [] };
  expect(rt.googleDrive()?.id).toBe(connection.id);
  expect(rt.googleDrive({ agent })).toBeUndefined();
  await rt.update(connection.id, { exposeToAgents: true });
  await secrets.setSecret(oauthRefFor(connection.id), JSON.stringify({ tokens: { access_token: "good", token_type: "Bearer" } }));
  expect(rt.googleDrive({ agent })?.id).toBe(connection.id);
  expect(rt.googleDrive({ agent, project })).toBeUndefined();
  await expect(rt.googleDriveToken(connection.id, false, { agent, project })).rejects.toThrow("allow access");
  project.connections = [connection.id];
  expect(await rt.googleDriveToken(connection.id, false, { agent, project })).toBe("good");
  await rt.update(connection.id, { enabled: false });
  await expect(rt.googleDriveToken(connection.id, false)).rejects.toThrow("allow access");
  await rt.close();
});

describe("Artifact read access", () => {
  it("only offers declared reads, pins the account and checks the project at call time", async () => {
    const { rt, mcp } = setup();
    const a = await rt.add({ name: "Tracker", transport: "http", exposeToAgents: true, url: "https://a.example/mcp" }, "good");
    await rt.add({ name: "Tracker", transport: "http", exposeToAgents: true, url: "https://b.example/mcp" }, "good");
    await rt.ready();
    const project = { connections: [a.id] } as ProjectData;
    const all = rt.artifactReaders(() => ({}));
    expect(all).toHaveLength(2);
    expect(all[0]!.id).not.toBe(all[1]!.id);
    expect(rt.artifactReaders(() => undefined)).toEqual([]);
    const readers = rt.artifactReaders(() => ({ project }));
    expect(readers).toHaveLength(1);
    expect(readers[0]!.label).toContain("list_issues");
    const signal = new AbortController().signal;
    project.connections = [];
    await expect(readers[0]!.read({}, signal)).rejects.toThrow(/no longer/);
    await rt.update(a.id, { enabled: false });
    await rt.update(a.id, { enabled: true });
    await rt.ready();
    await expect(all[0]!.read({}, signal)).rejects.toThrow(/no longer/);
    expect(mcp.calls.filter(c => c === "tools/call")).toEqual([]);
    await rt.close();
  });

  it("discards a late result after revoking a project connection", async () => {
    let finish!: () => void, notify!: () => void;
    const started = new Promise<void>(resolve => { notify = resolve; });
    const reply = new Promise<void>(resolve => { finish = resolve; });
    const { rt } = setup(async () => { notify(); await reply; });
    const c = await rt.add({ name: "Tracker", transport: "http", exposeToAgents: true, url: "https://tracker.example/mcp" }, "good");
    await rt.ready();
    const project = { connections: [c.id] } as ProjectData;
    const result = rt.artifactReaders(() => ({ project }))[0]!.read({}, new AbortController().signal);
    await started;
    project.connections = [];
    finish();
    await expect(result).rejects.toThrow(/no longer/);
    await rt.close();
  });
});
