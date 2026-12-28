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

  it("beim Start kurz ohne Netz: der nächste Abgleich verbindet von selbst, ohne „Reconnect“", async () => {
    const { rt, mcp } = setup();
    const answer = mcp.fetch;
    let down = true;
    const net = new McpRuntime((rt as unknown as { backend: ConnectionsBackend }).backend, (rt as unknown as { secrets: () => SecretStore }).secrets,
      (async (...a: Parameters<typeof fetch>) => { if (down) throw new TypeError("Failed to fetch"); return answer(...a); }) as typeof fetch);
    const c = await net.add({ name: "Tracker", transport: "http", url: "https://mcp.example/mcp" }, "good");
    await net.ready();
    expect(net.getState().status[c.id]!.status).toBe("failed");
    down = false;
    // Nicht bei jedem Abgleich sofort wieder: erst nach einer Pause, oder wenn das Netz zurück ist.
    await net.refresh();
    await net.ready();
    expect(net.getState().status[c.id]!.status).toBe("failed");
    await net.retryNow();
    await net.ready();
    expect(net.getState().status[c.id]!.status).toBe("ready");
    expect(net.tools()?.specs).toHaveLength(2);
    await net.close();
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

describe("where a saved token goes", () => {
  const url = "https://mcp.example/mcp", other = "https://other.example/mcp";
  const later = () => new Promise((r) => setTimeout(r, 15));
  /** Jede Anfrage mit Adresse und Token. Wie im Betrieb antwortet der Worker später, und jede Änderung löst einen Abgleich aus. */
  function watched(refreshAlso: "before" | "after" = "after") {
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const host = new AgentHost(store);
    const secrets = new SecretStore(memoryKV());
    const seen: string[] = [];
    const mcp = fakeMcp();
    const backend = { agents: async (a: AgentAction) => {
      if (a.op === "updateConnection" && refreshAlso === "before") void rt.refresh();
      const r = structuredClone(await host.handle(a));
      if (a.op === "updateConnection" && refreshAlso === "after") void rt.refresh();
      if (a.op === "connections" ? refreshAlso === "before" : a.op === "updateConnection" && refreshAlso === "after") await later();
      return r;
    } } as unknown as ConnectionsBackend;
    const rt: McpRuntime = new McpRuntime(backend, () => secrets, (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new URL(String(input)).hostname + " " + (new Headers(init?.headers).get("authorization") ?? "none"));
      return mcp.fetch(input, init);
    }) as typeof fetch);
    return { rt, secrets, seen };
  }

  it("asks for the token again when the address changes and keeps the connection as it was", async () => {
    const { rt, secrets, seen } = watched();
    const c = await rt.add({ name: "Tracker", transport: "http", url }, "good");
    await rt.ready();
    await expect(rt.update(c.id, { url: other })).rejects.toThrow("Enter the token again");
    expect(rt.getState().connections[0]!.data.url).toBe(url);
    expect(await secrets.getSecret(c.data.secretRef!)).toBe("good");
    await rt.update(c.id, { name: "Renamed", url });
    expect(seen.some((s) => s.startsWith("other."))).toBe(false);
    await rt.close();
  });

  it.each(["before", "after"] as const)("sends the new token only to the new address and the old one only to the old (refresh %s the change)", async (order) => {
    const { rt, secrets, seen } = watched(order);
    const c = await rt.add({ name: "Tracker", transport: "http", url }, "good");
    await rt.ready();
    await rt.update(c.id, { url: other }, "fresh");
    await rt.ready();
    expect(await secrets.getSecret(c.data.secretRef!)).toBe("fresh");
    expect([...new Set(seen)].sort()).toEqual(["mcp.example Bearer good", "other.example Bearer fresh"]);
    await expect(rt.update(c.id, { url: "http://not-local.example" }, "third")).rejects.toThrow("Use https");
    expect(await secrets.getSecret(c.data.secretRef!)).toBe("fresh");
    await rt.close();
  });

  it("E4-007: when the server has the new address but the workspace refused it, the next refresh catches up", async () => {
    const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const host = new AgentHost(store);
    let refuse = false;
    const backend = { agents: async (a: AgentAction) => {
      if (refuse && a.op === "updateConnection" && Object.keys(a.patch).length) throw new Error("busy");
      return structuredClone(await host.handle(a));
    } } as unknown as ConnectionsBackend;
    const there: { id: string; url: string; auth: string }[] = [];
    const shared = { canShare: () => true, subscribe: () => () => undefined, refresh: async () => undefined, getState: () => ({ available: true, connections: there }), url: () => "https://server.example", fetchFor: () => fakeMcp().fetch,
      find: (c: { id: string; data: { url?: string } }) => there.find((x) => x.id === c.id && x.url === c.data.url),
      putConnection: vi.fn(async (id: string, next: string) => { there.splice(0, there.length, { id, url: next, auth: "none" }); }) };
    const rt = new McpRuntime(backend, () => new SecretStore(memoryKV()), undefined, undefined, shared as never);
    const c = await rt.add({ name: "Tracker", transport: "http", url }, undefined, true);
    refuse = true;
    await expect(rt.update(c.id, { url: other })).rejects.toThrow("could not save it yet");
    expect(there[0]!.url).toBe(other);
    refuse = false;
    await rt.refresh();
    expect(rt.getState().connections[0]!.data.url).toBe(other);
    await rt.close();
  });

  it("E4-016: refresh and connecting share one time limit", async () => {
    let hold = false;
    const { rt } = watched();
    const slow = rt as unknown as { doRefresh: () => Promise<void> }, real = slow.doRefresh.bind(rt);
    slow.doRefresh = () => (hold ? new Promise(() => undefined) : real());
    await rt.refresh();
    hold = true;
    void rt.refresh();
    const from = Date.now();
    await rt.ready(40);
    expect(Date.now() - from).toBeLessThan(1000);
  });

  it("forgets a browser sign-in when its address changes", async () => {
    const { rt, secrets, seen } = watched();
    const c = await rt.add({ name: "Notes", transport: "http", url, auth: "oauth" });
    await secrets.setSecret(oauthRefFor(c.id), JSON.stringify({ tokens: { access_token: "good", token_type: "Bearer" } }));
    await rt.update(c.id, { url: other });
    expect(await secrets.getSecret(oauthRefFor(c.id))).toBeUndefined();
    expect(rt.getState().status[c.id]).toMatchObject({ status: "failed", signIn: true });
    expect(seen.some((s) => s.startsWith("other."))).toBe(false);
    await rt.close();
  });

  it("does not connect without the token a connection needs", async () => {
    const { rt, secrets, seen } = watched();
    const c = await rt.add({ name: "Tracker", transport: "http", url }, "good");
    await rt.ready();
    await secrets.setSecret(c.data.secretRef!, undefined);
    seen.length = 0;
    expect(await rt.test(c.id)).toMatchObject({ status: "failed", error: "Enter the token for this connection on this device." });
    expect(seen.filter((s) => s.endsWith(" none"))).toEqual([]);
    await rt.close();
  });
});
