// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AgentStore, CodingSessions, MAIN_AGENT_ID, type AgentEngineRequest } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { localPlanBackend } from "../src/plan-backend.js";
import { ServerAgents } from "../src/agent-engine.js";
import type { RunRights } from "../src/run-access.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "based-project-")));
  dirs.push(root);
  const first = join(root, "one"), second = join(root, "two"), folder = join(second, "My App");
  mkdirSync(first);
  mkdirSync(folder, { recursive: true });
  const store = new WorkspaceStore({ node: "node", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const projectID = agents.createProject("Example").id;
  agents.updateProject(projectID, { codeFolder: folder });
  const coding = new CodingSessions({
    roots: [first, second], agents: () => [],
    connect: async () => { throw new Error("Unexpected connection"); },
  });
  const create = vi.spyOn(coding, "create").mockRejectedValue(new Error("Reached session creation"));
  const host = { home: root, env: { PATH: root }, approvedEnv: {} };
  function request(id?: string): AgentEngineRequest {
    const runID = agents.createRun({ title: "Work", status: "running", kind: "subagent", agentID: MAIN_AGENT_ID, ...(id && { projectID: id }) }).id;
    return { runID, agentID: MAIN_AGENT_ID, policy: { mode: "plan" }, project: agents.projects().find(p => p.id === id)?.data };
  }
  function start(id?: string) {
    const req = request(id);
    const backend = localPlanBackend(coding, host, store, req, id);
    return () => backend.create({ agent: "claude", cwd: first, purpose: "chat", connections: { run: req.runID! } });
  }
  return { agents, store, root, first, second, folder, coding, create, host, request, projectID, start };
}

it("keeps two same-name projects in their own folders and leaves unscoped sessions alone", async () => {
  const s = setup();
  const other = s.agents.createProject("Example").id;
  s.agents.updateProject(other, { codeFolder: s.first });
  await Promise.all([s.projectID, other, undefined].map(id => expect(s.start(id)()).rejects.toThrow("Reached session creation")));
  expect(s.create.mock.calls.map(([input]) => input.cwd)).toEqual([s.folder, s.first, s.first]);
});

it("allows unscoped capture jobs which select the engine without an agent ID", async () => {
  const s = setup();
  const { runID, policy } = s.request();
  const backend = localPlanBackend(s.coding, s.host, s.store, { runID: runID!, policy }, undefined);
  await expect(backend.create({ agent: "codex", cwd: s.first })).rejects.toThrow("Reached session creation");
  expect(s.create).toHaveBeenCalledWith(expect.objectContaining({ cwd: s.first }));
});

it.each(["missing", "relative", "not found", "file", "outside", "link outside", "paused", "changed", "deleted"])("blocks a project with an unavailable folder (%s)", async reason => {
  const s = setup();
  const outside = join(s.root, "two-other");
  mkdirSync(outside);
  const file = join(s.second, "file");
  writeFileSync(file, "text");
  const link = join(s.second, "alias");
  symlinkSync(outside, link, "dir");
  const folders: Record<string, string> = { missing: "", relative: "two", "not found": join(s.second, "missing"), file, outside, "link outside": link };
  s.agents.updateProject(s.projectID, { codeFolder: folders[reason] ?? s.folder });
  const start = s.start(reason === "deleted" ? "no-such-project" : s.projectID);
  if (reason === "paused") s.agents.updateProject(s.projectID, { status: "paused" });
  if (reason === "changed") s.agents.updateProject(s.projectID, { codeFolder: s.first });
  await expect(start()).rejects.toThrow(/project/i);
  expect(s.create).not.toHaveBeenCalled();
});

it("checks a stop that arrived during sign-in before launching an agent", async () => {
  const s = setup(), req = s.request(s.projectID);
  const backend = localPlanBackend(s.coding, s.host, s.store, req, s.projectID);
  s.agents.updateRun(req.runID!, { status: "cancelled" });
  await expect(backend.create({ agent: "codex", cwd: s.first })).rejects.toThrow(/no longer active/);
  expect(s.create).not.toHaveBeenCalled();
});

it.each(["example", "claude", "codex"])("passes the project folder through the server engine to %s", async id => {
  const s = setup();
  writeFileSync(join(s.root, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n", { mode: 0o755 });
  writeFileSync(join(s.root, ".claude.json"), JSON.stringify({ oauthAccount: { organizationName: "test" } }));
  writeFileSync(join(s.root, "codex"), "#!/bin/sh\nif [ \"$1\" = login ]; then echo 'Logged in using ChatGPT'; else echo 'codex-cli 0.58.0'; fi\n", { mode: 0o755 });
  vi.spyOn(s.coding, "agents").mockReturnValue([{ id, name: id, command: process.execPath, args: [], env: {}, icon: "", enabled: true, note: "" }]);
  const server = new ServerAgents(s.store, { coding: s.coding, codingHost: s.host, env: {} });
  const req = s.request(s.projectID);
  const engine = await server.engine()({ ...req, model: id === "codex" ? "chatgpt/auto" : id + "/auto" });
  const run = async () => {
    for await (const event of engine!.run({ prompt: "Hello" }, new AbortController().signal)) void event;
  };
  await expect(run()).rejects.toThrow("Reached session creation");
  expect(s.create).toHaveBeenCalledWith(expect.objectContaining({ agentId: id, cwd: s.folder, connections: { run: req.runID } }));
});

it.each(["move", "add", "delegate"])("does not redirect waiting work to a newly selected project folder (%s)", async change => {
  const s = setup(), projectID = s.projectID;
  if (change === "add") s.agents.updateProject(projectID, { codeFolder: "" });
  const job = { kind: "subagent" as const, agentID: MAIN_AGENT_ID, status: "queued" as const, projectID, title: "Review" };
  const original = s.agents.createRun(job);
  s.agents.updateProject(projectID, { codeFolder: s.first });
  s.agents.updateRun(original.id, { status: "running" });
  const runID = change === "delegate"
    ? s.agents.createRun({ ...job, parentID: original.id, status: "running" }).id
    : original.id;
  // The engine sees the updated project when it finally comes online.
  const project = s.agents.projects().find(p => p.id === projectID)!.data;
  const backend = localPlanBackend(s.coding, s.host, s.store,
    { runID, agentID: MAIN_AGENT_ID, policy: { mode: "plan" }, project }, projectID);
  await expect(backend.create({ agent: "opencode", cwd: s.first })).rejects.toThrow(/folder changed/);
  expect(s.create).not.toHaveBeenCalled();
  await expect(s.start(projectID)()).rejects.toThrow("Reached session creation");
  expect(s.create).toHaveBeenCalledWith(expect.objectContaining({ cwd: s.first }));
});

it("gives work of another account neither the project folder nor an unlimited session", async () => {
  const s = setup(), req = s.request(s.projectID);
  let foreign = true;
  const rights: RunRights = { personal: () => !foreign, computes: () => !foreign, limit: (_run, host) => host };
  const backend = localPlanBackend(s.coding, s.host, s.store, req, s.projectID, rights);
  await expect(backend.create({ agent: "claude", cwd: s.first })).rejects.toThrow("Reached session creation");
  expect(s.create).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: s.first, contained: true }));
  foreign = false;
  const own = localPlanBackend(s.coding, s.host, s.store, req, s.projectID, rights);
  await expect(own.create({ agent: "claude", cwd: s.first })).rejects.toThrow("Reached session creation");
  expect(s.create.mock.lastCall![0]).toMatchObject({ cwd: s.folder });
  expect(s.create.mock.lastCall![0]).not.toHaveProperty("contained");
  // Another account takes part after the session started: nothing more reaches it.
  foreign = true;
  const prompt = vi.spyOn(s.coding, "prompt").mockReturnValue(undefined as never);
  await expect(own.prompt("cs-1", "Hello")).rejects.toThrow(/Someone else changed this task/);
  expect(prompt).not.toHaveBeenCalled();
});

it("keeps files and commands in a run with text from nobody in particular, and takes them once an account takes part", async () => {
  const s = setup();
  writeFileSync(join(s.root, "claude"), "#!/bin/sh\necho '2.1.0 (Claude Code)'\n", { mode: 0o755 });
  writeFileSync(join(s.root, ".claude.json"), JSON.stringify({ oauthAccount: { organizationName: "test" } }));
  vi.spyOn(s.coding, "agents").mockReturnValue([{ id: "claude", name: "claude", command: process.execPath, args: [], env: {}, icon: "", enabled: true, note: "" }]);
  const request = s.request(), RUN_ID = request.runID!;
  const session = { own: {}, nobody: { run: { id: RUN_ID, personal: false } }, account: { run: { id: RUN_ID, personal: false }, contained: true } };
  for (const [personal, computes, expected] of [[true, true, session.own], [false, true, session.nobody], [false, false, session.account]] as const) {
    const server = new ServerAgents(s.store, { coding: s.coding, codingHost: s.host, env: {}, access: { personal: () => personal, computes: () => computes, limit: (_run, host) => host } });
    const engine = await server.engine()({ ...request, model: "claude/auto" });
    await expect((async () => { for await (const event of engine!.run({ prompt: "Hello" }, new AbortController().signal)) void event; })()).rejects.toThrow("Reached session creation");
    const { run, contained } = s.create.mock.lastCall![0];
    expect({ ...(run ? { run } : {}), ...(contained ? { contained } : {}) }).toEqual(expected);
  }
});
