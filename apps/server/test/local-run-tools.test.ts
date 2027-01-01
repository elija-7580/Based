// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { AgentStore, MAIN_AGENT_ID, Permissions } from "@based/brain";
import { ServerAgents } from "../src/agent-engine.js";
import { InteractiveBrowsers } from "../src/interactive-browser.js";
import { LocalRunTools } from "../src/local-run-tools.js";
import { PythonPrograms } from "../src/python.js";
import { startApp } from "./helpers.js";

it("requires a decision for each sensitive action, even after a broad allow", () => {
  const permissions = Permissions.from("allow based.*", "free");
  for (const tool of ["python", "local_app_control", "browser_open", "browser_click", "browser_fill", "browser_select", "browser_snapshot"]) {
    expect(permissions.decide({ tool: "based." + tool }, true).effect).toBe("ask");
    expect(permissions.layered("deny based." + tool).decide({ tool: "based." + tool }, true).effect).toBe("deny");
  }
});

it("a device-pinned API run saves a program only after explicit approval, once", async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), "based-integration-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const env = { BASED_AGENT_DEVICE_ID: "mac", BASED_OPENAI_API_KEY: "fixture", BASED_AGENT_MODEL: "openai/test",
    BASED_BROWSER_ORIGINS: "https://example.org", BASED_WASI_PYTHON: join(root, "fake-python"), BASED_PYTHON_DIR: root };
  const requests: string[] = [];
  const execute = vi.spyOn(PythonPrograms.prototype, "execute");
  onTestFinished(() => { execute.mockRestore(); });
  const args = { action: "save", name: "average", code: "print(sum(data)/len(data))" };
  const app = await startApp({ mail: false, scheduleEvery: false, agentDeviceID: "mac",
    agentEngine: store => new ServerAgents(store, { env, fetch: async (_url, init) => {
      requests.push(String(init?.body));
      const call = requests.length === 1;
      if (!call) {
        const { messages } = JSON.parse(requests.at(-1)!) as { messages: { role: string; tool_call_id?: string; content: string }[] };
        const receipts = messages.filter(m => m.role === "tool" && m.tool_call_id === "t1");
        expect(receipts).toHaveLength(1);
        expect(JSON.parse(receipts[0]!.content)).toEqual({ ok: true, name: args.name, revision: expect.any(String) });
      }
      const delta = call ? { tool_calls: [{ index: 0, id: "t" + requests.length, type: "function", function: { name: "python", arguments: JSON.stringify(args) } }] } : { content: "Saved." };
      const data = { choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }] };
      return new Response("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
    } }).engine(),
  });
  onTestFinished(() => app.close());
  const agents = new AgentStore(app.sync.store);
  agents.saveMain(main => { main.permissions = { mode: "free", rules: "allow based.*" }; });
  const { id } = agents.assign({ agentID: MAIN_AGENT_ID }, "Keep a function for computing averages", { deviceID: "mac" });
  await app.scheduler.cycle();
  await vi.waitFor(() => expect(agents.run(id)?.data.status).toBe("needsYou"));
  expect(requests[0]).toContain('"browser_open"');
  expect(requests[0]).not.toContain(root);
  expect(agents.run(id)?.data.approval).toMatchObject({ callID: "t1", name: "python", arguments: args, server: expect.any(String) });
  expect(existsSync(join(root, "programs.sqlite"))).toBe(false);
  await app.scheduler.cycle();
  app.scheduler.runner!.approve(id, agents.run(id)!.data.approval!.callID, true);
  await vi.waitFor(() => expect(agents.run(id)?.data.status).toBe("queued"));
  await app.scheduler.cycle();
  await vi.waitFor(() => expect(agents.run(id)?.data.status).toBe("done"));
  await app.scheduler.cycle();
  expect(requests).toHaveLength(2);
  expect(agents.run(id)?.data.result).toBe("Saved.");
  expect(execute).toHaveBeenCalledTimes(1);
  expect(await new PythonPrograms(root).execute({ action: "read", name: "average" })).toMatchObject({ code: args.code });
  const req = { runID: id, agentID: MAIN_AGENT_ID, policy: { mode: "free" as const } };
  expect(new LocalRunTools().forRun(agents, req, env)).toHaveLength(0);
});

it("keeps local tools on the selected device and declines a second route after an uncertain action", async () => {
  const agents = new AgentStore(new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() }));
  const { id } = agents.createRun({ agentID: MAIN_AGENT_ID, kind: "subagent", title: "Read agenda", deviceID: "mac", status: "running" });
  const req = { runID: id, agentID: MAIN_AGENT_ID, policy: { mode: "free" as const } };
  const env = { BASED_AGENT_DEVICE_ID: "mac", BASED_BROWSER_ORIGINS: "https://example.org" };
  const local = new LocalRunTools();
  const [host] = local.forRun(agents, req, env);
  expect(host?.specs.find(s => s.name === "browser_open")?.description).toContain("Prefer a matching Based function");
  expect(host?.specs.some(s => s.name === "local_app_control")).toBe(false);
  expect((await host!.call("browser_open", {})).text).toContain("Review this action");
  env.BASED_AGENT_DEVICE_ID = "another";
  expect(local.forRun(agents, req, env)).toHaveLength(0);
  expect(await host!.call("browser_snapshot", {})).toMatchObject({ isError: true, text: expect.stringContaining("no longer grants") });
  env.BASED_AGENT_DEVICE_ID = "mac";
  agents.updateRun(id, { pendingEffect: "awaiting-confirmation" });
  expect(local.forRun(agents, req, env)).toHaveLength(0);
  expect((await host!.call("browser_snapshot", {})).text).toContain("previous action");
  agents.updateRun(id, { writeAttempt: "browser_open" });
  expect((await host!.call("browser_open", {})).text).toContain("approved action changed");
  agents.updateRun(id, { grantedCall: { name: "browser_open", arguments: {} } });
  expect((await host!.call("browser_open", { url: "https://example.org/other" })).text).toContain("approved action changed");
  expect((await host!.call("browser_open", {})).text).toContain("Invalid browser arguments");
  expect((await host!.call("browser_open", {})).text).toContain("previous action");
});

it("requires a pinned desktop and stops a prepared browser when another runner takes over", async () => {
  const agents = new AgentStore(new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() }));
  const { id } = agents.createRun({ agentID: MAIN_AGENT_ID, kind: "subagent", title: "Read agenda", status: "running" });
  const req = { runID: id, agentID: MAIN_AGENT_ID, policy: { mode: "free" as const } };
  const env = { BASED_AGENT_DEVICE_ID: "mac", BASED_DESKTOP_APPS: '{"com.example.App":["Open"]}', BASED_BROWSER_ORIGINS: "https://example.org" };
  const hosts = new LocalRunTools().forRun(agents, req, env);
  expect(hosts.flatMap(h => h.specs.map(s => s.name))).not.toContain("local_app_control");
  agents.updateRun(id, { lease: { owner: "another", until: 9999999999 } });
  expect(await hosts[0]!.call("browser_snapshot", {})).toMatchObject({ isError: true, text: expect.stringContaining("no longer grants") });
});

it("reuses structured browser state only within the approved account, attempt and device", ({ onTestFinished }) => {
  const agents = new AgentStore(new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() }));
  const run = agents.createRun({ agentID: MAIN_AGENT_ID, kind: "subagent", title: "Agenda", account: "first", status: "running" });
  const req = { runID: run.id, agentID: MAIN_AGENT_ID, policy: { mode: "free" as const } };
  const env = { BASED_AGENT_DEVICE_ID: "mac", BASED_BROWSER_ORIGINS: "https://example.org" };
  const local = new LocalRunTools();
  const host = vi.spyOn(InteractiveBrowsers.prototype, "host");
  const read = vi.spyOn(agents, "run");
  onTestFinished(() => { host.mockRestore(); read.mockRestore(); });
  const session = () => {
    local.forRun(agents, req, env);
    return host.mock.calls.at(-1)![0];
  };
  const first = session();
  expect(session()).toBe(first);
  read.mockReturnValue({ ...run, data: { ...run.data, account: "second" } });
  const second = session();
  read.mockReturnValue({ ...run, data: { ...run.data, retryCount: 1 } });
  const retry = session();
  env.BASED_AGENT_DEVICE_ID = "other";
  expect(new Set([first, second, retry, session()]).size).toBe(4);
});
