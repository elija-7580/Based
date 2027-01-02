// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { said } from "@based/brain";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, vi } from "vitest";
import {
  AgentStore, CodingSessions, MAIN_AGENT_ID, ScriptedEngine, WorkspaceTools, type AgentDefinition,
} from "@based/brain";
import { spawnAgent } from "@based/brain/acp-node";
import { WorkspaceStore } from "@based/core";
import { SqlitePersistence } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { ServerAgents } from "../src/agent-engine.js";
import { OwnerDevices } from "../src/devices.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { Scheduler } from "../src/scheduler.js";

const fixture = fileURLToPath(new URL("../../../packages/brain/test/fixtures/fake-acp-agent.mjs", import.meta.url));
const cli: AgentDefinition = { id: "fixture", name: "Fixture", command: process.execPath, args: [fixture], env: {}, icon: "", enabled: true, note: "" };

interface Launch { cwd: string; allowedRoots: readonly string[] }

function open(home: string, folders: string[], starts: Launch[]) {
  const db = openNodeDatabase(join(home, "workspace.sqlite"));
  new OwnerDevices(db);
  const store = new WorkspaceStore({ node: "server", persistence: new SqlitePersistence(db) });
  const agents = new AgentStore(store);
  const tools = new WorkspaceTools(store);
  const coding = new CodingSessions({
    roots: folders, agents: () => [cli],
    connect: (agent, cwd, allowedRoots, permissions) => {
      starts.push({ cwd, allowedRoots });
      return spawnAgent(agent, { cwd, allowedRoots, permissions, baseEnv: { HOME: home } });
    },
  });
  const codingHost = { home, env: { PATH: home }, approvedEnv: {} };
  const engine = new ServerAgents(store, { coding, codingHost, env: {} }).engine();
  const scheduler = new Scheduler(store, {
    ledger: new EffectLedger(db),
    // The main agent requests a handoff by project ID only. The project lead opens
    // a real stdio session with the local ACP fixture and reads the file via Based.
    engine: req => req.agentID === MAIN_AGENT_ID
      ? new ScriptedEngine({ policy: req.policy, tools: tools.host(req.runID), script: [
        { tool: "start_background_task", input: JSON.parse(req.task!) },
        { text: "Delegated." },
      ] })
      : engine(req),
  });
  return { agents, scheduler, runner: scheduler.runner!, close: async () => {
    await scheduler.stop();
    coding.closeAll();
    tools.dispose();
    db.close();
  } };
}

it("routes ten approved handoffs to two identically named project leads across restarts", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "based-handoff-")));
  const folders = ["east", "west"].map(side => join(home, side, "Atlas"));
  const starts: Launch[] = [];
  let server = open(home, folders, starts);
  const restart = async () => {
    await server.close();
    server = open(home, folders, starts);
  };
  try {
    server.agents.saveMain(d => { d.permissions.mode = "ask"; });
    const projects = folders.map(folder => {
      mkdirSync(folder, { recursive: true });
      const project = server.agents.createProject("Atlas", { createLead: true });
      const lead = project.data.lead!.agentID;
      server.agents.updateAgent(lead, { model: "fixture/auto" });
      server.agents.updateProject(project.id, { codeFolder: folder });
      return { id: project.id, lead, folder, marker: join(folder, "receipt.txt") };
    });
    const expected = new Map<string, string>();
    for (let i = 0; i < 10; i++) {
      const project = projects[i % 2]!;
      const receipt = "order-" + i;
      writeFileSync(project.marker, receipt);
      const input = { project_id: project.id, task: "read " + project.marker };
      const turn = server.agents.say(said(JSON.stringify(input)));
      await server.runner.start(turn.id);
      const approval = server.agents.run(turn.id)!.data.approval!;
      expect(approval).toMatchObject({ name: "start_background_task", arguments: input, server: expect.any(String) });
      expect(server.agents.runs().some(r => r.data.parentID === turn.id)).toBe(false);
      expect(starts).toHaveLength(i);
      if (i === 5) {
        await restart();
        expect(server.agents.run(turn.id)!.data.approval).toEqual(approval);
      }
      await server.runner.tick();
      expect(server.runner.pendingApprovals.map(a => a.runID)).toEqual([turn.id]);
      expect(await server.runner.approve(turn.id, approval.callID, true)).toBe(true);
      expect(await server.runner.approve(turn.id, approval.callID, true)).toBe(false);
      await server.runner.start(turn.id);
      expect(server.agents.run(turn.id)!.data).toMatchObject({ status: "done", result: "Delegated." });
      if (i === 8) await restart(); // The handoff is persisted but the CLI has not started yet.
      const children = server.agents.runs().filter(r => r.data.parentID === turn.id);
      expect(children).toHaveLength(1);
      const child = children[0]!;
      expect(child.data).toMatchObject({
        projectID: project.id, agentID: project.lead, projectFolderAtDispatch: project.folder, status: "queued",
      });
      await server.scheduler.cycle();
      await vi.waitFor(() => expect(server.runner.activeRuns).toEqual([]), { timeout: 5000, interval: 10 });
      const result = "content: " + receipt;
      expect(server.agents.run(child.id)!.data).toMatchObject({ result, status: "done" });
      expect(starts).toHaveLength(i + 1);
      expect(starts[i]).toEqual({ cwd: project.folder, allowedRoots: [project.folder] });
      expected.set(child.id, result);
    }
    await server.scheduler.cycle();
    expect(server.runner.activeRuns).toEqual([]);
    expect(server.runner.pendingApprovals).toEqual([]);
    const answers = server.agents.conversation().filter(e => e.kind === "background");
    expect(answers).toHaveLength(10);
    expect(new Map(answers.map(e => [e.id, e.run.data.result]))).toEqual(expected);
  } finally {
    await server.close();
    rmSync(home, { recursive: true, force: true });
  }
}, 20_000);
