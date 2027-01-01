// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { expect, it, vi } from "vitest";
import { McpRuntime, type ConnectionsBackend } from "../chat/mcp.js";
import { memoryKV, SecretStore } from "../shell/secrets.js";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import { bindWorkspace } from "./googleServer.js";

const server = vi.hoisted(() => ({ url: "https://based.example", token: "owner-fixture" }));
vi.mock("../mail/store.js", () => ({ serverAccess: async () => server }));

it("connects via the Based mailbox only, keeps secrets off sync and refuses a changed server", async () => {
  const store = new WorkspaceStore({ node: "test", persistence: new MemoryPersistence() });
  const host = new AgentHost(store);
  const backend: ConnectionsBackend = { agents: async <T>(action: AgentAction) => await host.handle(action) as T };
  const vault = new SecretStore(memoryKV());
  const direct = vi.fn<typeof fetch>();
  const runtime = new McpRuntime(backend, () => vault, direct);
  const selected = { service: "google-docs", key: crypto.randomUUID() };
  const request = vi.fn<typeof fetch>(async (url, init) => {
    expect(String(url).replace(/\?op=.*/, "")).toBe("https://based.example/mail/v1/gmail/workspace");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer owner-fixture");
    const payload = JSON.parse(String(init?.body));
    expect(payload).toMatchObject({ ...selected, accountID: "mail" });
    const { method, id } = payload.message;
    const result = method === "initialize" ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } }
      : method === "tools/list" ? { tools: [{ name: "read_doc", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] }
      : { content: [{ type: "text", text: "Garden" }] };
    return Response.json({ status: id === undefined ? 202 : 200, type: "application/json", body: id === undefined ? "" : JSON.stringify({ jsonrpc: "2.0", id, result }) });
  });
  vi.stubGlobal("fetch", request);
  const original = server.url, originalToken = server.token;
  try {
    expect(await bindWorkspace(runtime, vault, original, "mail", [selected])).toBe(1);
    const connection = runtime.getState().connections[0]!;
    expect(connection.data.exposeToAgents).toBe(false);
    expect(JSON.stringify(runtime.getState())).not.toContain(selected.key);
    const tools = runtime.tools()!;
    expect((await tools.call(tools.specs[0]!.name, {})).text).toContain("Garden");
    const calls = request.mock.calls.length;
    server.token = "second-fixture";
    expect((await tools.call(tools.specs[0]!.name, {})).isError).toBe(true);
    expect(request).toHaveBeenCalledTimes(calls);
    server.token = originalToken;
    server.url = "https://elsewhere.example";
    expect((await tools.call(tools.specs[0]!.name, {})).isError).toBe(true);
    expect(request).toHaveBeenCalledTimes(calls);
    expect(direct).not.toHaveBeenCalled();
    server.url = original;
    request.mockImplementationOnce(async (_url, init) => {
      server.token = "changed-during-call";
      const { id } = JSON.parse(String(init?.body)).message;
      return Response.json({ status: 200, type: "application/json", body: JSON.stringify({
        jsonrpc: "2.0", id, result: { content: [{ type: "text", text: "Old session" }] },
      }) });
    });
    const late = await tools.call(tools.specs[0]!.name, {});
    expect(late.isError).toBe(true);
    expect(late.text).not.toContain("Old session");
    expect(server.token).toBe("changed-during-call");
    server.token = originalToken;
    await bindWorkspace(runtime, vault, original, "mail", []);
    expect(runtime.getState().connections).toHaveLength(0);
  } finally { server.token = originalToken; server.url = original; await runtime.close(); vi.unstubAllGlobals(); }
});
