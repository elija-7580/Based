// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, vi } from "vitest";
import { AiConfig } from "./aiConfig.js";
import { ServerRuntime } from "./serverRuntime.js";
import { applyRow, currentChoice, modelChoices } from "./modelChoices.js";
import { refreshProgramHosts, type ProgramHost } from "./cliPrograms.js";

function host(source: ProgramHost["source"]): ProgramHost {
  const server = { url: source === "local" ? "http://127.0.0.1:4820" : "https://example.test", token: source + "-mock-token" };
  const runtime = new ServerRuntime({ server: () => server });
  const plan = { kind: "plan" as const, ready: true, summary: "Installed" };
  runtime.note({providers: [
    {...plan, id:"antigravity", name:"Google Antigravity"},
    {...plan, id:"program-123", name:"Custom"},
    {...plan, id:"gemini", name:"Missing", ready:false},
    {...plan, id:"claude", name:"Claude"},
  ]});
  return { ...server, runtime, source };
}

test("chat offers installed agents per computer without falling back after a disconnect", async () => {
  const mac = host("local"), server = host("server");
  const config = new AiConfig({ storage: undefined, programHosts: () => [mac, server], runtime: () => server.runtime, server: () => server });
  const rows = modelChoices(config).filter(r => r.choice?.program);
  expect(rows.map(r => r.label)).toEqual(["Google Antigravity","Custom","Claude","Google Antigravity","Custom"]);
  expect(new Set(rows.map(r => r.id)).size).toBe(5);
  expect(JSON.stringify(rows)).not.toContain("mock-token");
  const picked = rows.find(r => r.detail === "Your server" && r.label === "Google Antigravity")!;
  applyRow(config, picked, undefined);
  expect(config.activeModel()?.ref).toBe(picked.id);
  expect(currentChoice(config, rows)).toBe(picked.id);
  const calls: string[] = [];
  const engine = await config.engine(config.activeModel()!, { key:"test", fetch: async (target, init) => {
    calls.push(String(target));
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer server-mock-token");
    if (String(target).endsWith("/agents")) return Response.json({cwd:"/workspace", agents:[{id:"antigravity"}]});
    expect(JSON.parse(String(init?.body))).toMatchObject({agent:"antigravity", cwd:"/workspace", purpose:"chat", mode:"askEdits"});
    return Response.json({state:"failed", error:"end of fixture"});
  }});
  await expect(engine.run({prompt:"hello"},new AbortController().signal)[Symbol.asyncIterator]().next()).rejects.toThrow("end of fixture");
  expect(calls).toEqual(["https://example.test/coding/agents","https://example.test/coding/sessions"]);
  server.runtime.disconnect();
  expect(config.activeModel()).toBeUndefined();
  await expect(config.engine(picked.choice!)).rejects.toThrow("unavailable");
  applyRow(config, rows[0]!, undefined);
  expect(config.activeModel()?.program?.source).toBe("local");
});

test("opening the model picker preserves a known offline server while refreshing the Mac", async () => {
  const mac = host("local"), server = host("server");
  const remoteRefresh = vi.spyOn(server.runtime, "refresh").mockResolvedValue(undefined);
  const localRefresh = vi.spyOn(mac.runtime, "refresh").mockResolvedValue(undefined);
  await refreshProgramHosts([mac, server]);
  expect(remoteRefresh).toHaveBeenCalledTimes(1);
  expect(localRefresh).toHaveBeenCalledTimes(1);

  server.runtime.disconnect();
  await refreshProgramHosts([mac, server]);
  expect(remoteRefresh).toHaveBeenCalledTimes(1);
  expect(localRefresh).toHaveBeenCalledTimes(2);
  expect(server.runtime.getState().reachable).toBe(false);

  server.runtime.note({ providers: [] });
  await refreshProgramHosts([mac, server]);
  expect(remoteRefresh).toHaveBeenCalledTimes(2);
  expect(localRefresh).toHaveBeenCalledTimes(3);
});

test("keeping a program explicit survives saving an API provider and changing servers", async () => {
  const remote = host("server"), mac = host("local");
  const config = new AiConfig({ storage: undefined, programHosts: () => [remote, mac] });
  const picked = modelChoices(config).find(row => row.label === "Google Antigravity" && row.detail === "Your server")!;
  applyRow(config, picked, undefined);
  await config.saveProvider("ollama", { baseURL: "http://localhost:11434", models: ["test-model"] }, "");
  expect(config.activeModel()?.ref).toBe(picked.id);
  remote.url = "https://other.example.test";
  expect(config.activeModel()).toBeUndefined();
  await expect(config.engine(picked.choice!)).rejects.toThrow("unavailable");
});
