// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { McpRuntime, type ConnectionsBackend } from "../chat/mcp.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import { programName } from "./OwnServiceForm.js";
import { readVariables } from "./ownServices.js";
import { shareableConnection, SharedAccountsClient } from "./shared.js";

/** Based-Server mit einem eigenen Dienst; `online`: Stand des Macs, auf dem er läuft. */
async function setup(online?: boolean) {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() }), host = new AgentHost(store);
  const backend = { agents: <T>(a: AgentAction) => Promise.resolve(host.handle(a)).then((r) => structuredClone(r) as T) } as ConnectionsBackend;
  const rows: object[] = [], direct: string[] = [];
  const shared = new SharedAccountsClient({ server: () => ({ url: "https://based.example", token: "t" }), fetch: (async (url: string, init?: RequestInit) => {
    if (!String(url).endsWith("/relay")) return Response.json({ manage: true, own: { manage: true, programs: false, computer: null }, connections: rows });
    const m = (JSON.parse(String(init!.body)) as { message: { id?: number; method: string } }).message;
    const result = m.method === "initialize" ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "g", version: "1" } }
      : { tools: [{ name: "list_plants", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, { name: "add_plant", inputSchema: { type: "object" } }] };
    return new Response(JSON.stringify(m.id === undefined ? { status: 202 } : { status: 200, type: "application/json" }) + "\n" + (m.id === undefined ? "" : JSON.stringify({ jsonrpc: "2.0", id: m.id, result })));
  }) as typeof fetch });
  const rt = new McpRuntime(backend, () => new SecretStore(memoryKV()), (async (u: string) => { direct.push(String(u)); return new Response(null, { status: 500 }); }) as typeof fetch, {}, shared);
  const c = await rt.addOwn({ name: "Garden", transport: "stdio", service: "program", command: "garden", computer: "Studio Mac" }, async (id) => {
    rows.push({ id, url: `program:${id}`, auth: "bridge", signIn: false, at: 1, own: { service: "program", actions: 2, computer: "Studio Mac", ...(online === undefined ? {} : { online }) } });
    await shared.refresh(true);
  });
  await rt.verifyNew([c.id]);
  return { rt, c, rows, shared, direct };
}

describe("eigene Dienste in der App", () => {
  it("läuft nur über den Server, und jede Änderung fragt immer", async () => {
    const { rt, c, rows, shared, direct } = await setup(true);
    expect(rt.getState().status[c.id]).toMatchObject({ status: "ready", tools: 2, place: "everywhere" });
    const tools = rt.tools()!, name = (end: string) => tools.specs.find((s) => s.name.endsWith(end))!.name;
    expect([tools.asks!(name("add_plant")), tools.asks!(name("list_plants"))]).toEqual([true, false]);
    expect(rt.canShare(c) || shareableConnection(c)).toBe(false);
    rows.length = 0;
    await shared.refresh(true);
    await rt.refresh();
    expect(rt.getState().status[c.id]).toMatchObject({ status: "failed", tools: 0, error: "This service is not on your Based server. Open Edit to set it up again." });
    expect(direct).toEqual([]);
  });
  it("sagt, welcher Rechner fehlt", async () => {
    const { rt, c } = await setup(false);
    expect(rt.getState().status[c.id]?.error).toBe("Studio Mac is not reachable. Open Based there.");
  });
  it("lässt keine Verbindung zurück, wenn der Server ablehnt", async () => {
    const { rt } = await setup(true);
    await expect(rt.addOwn({ name: "X", transport: "http", service: "api", url: "http://nas.local" }, () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    await rt.refresh();
    expect(rt.getState().connections.map((x) => x.name)).toEqual(["Garden"]);
  });
  it("liest Variablen und findet einen Namen für Programme", () => {
    expect(readVariables("A=1\n export B='x y'\n")).toEqual({ env: { A: "1", B: "x y" } });
    expect(readVariables("secret")).toEqual({ problem: "Write one variable per line, as NAME=value." });
    expect(["npx -y @modelcontextprotocol/server-filesystem /Users/me", "uvx mcp-server-git@1.2", "/opt/bin/garden-mcp", "node --import tsx /x/lamp.ts"].map(programName)).toEqual(["filesystem", "git", "garden", "lamp"]);
  });
});
