// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRunner, AgentStore, ChatStore, ScriptedEngine, WorkspaceTools, type ScriptStep, type ToolHost } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it, vi } from "vitest";
import { OwnerDevices } from "../src/devices.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { RunOwners } from "../src/run-owners.js";
import { Scheduler, storeRunBackend } from "../src/scheduler.js";
import { SyncService } from "../src/sync.js";

const mail = { to: "review@example.invalid", subject: "Workshop", text: "The studio is ready." };
const finding = "capacity.csv · checked 4 rows · 37 seats";
const receipt = "Workshop notice delivered. Receipt 42.";
const fixtures = ["allow", "deny", "retarget", "cancel"] as const;

// Real SQLite close/reopen, real server push logic, no network listener, account or external transport.
it.each(fixtures)("project handoff across restart, stale sync and two decisions · %s", async outcome => {
  const dir = mkdtempSync(join(tmpdir(), "based-handoff-"));
  const file = join(dir, "server.sqlite");
  const capacity = join(dir, "capacity.csv");
  writeFileSync(capacity, "seats\n12\n7\n10\n8\n");
  const effects: unknown[] = [];
  let projectID = "", restarted = false, context = "";
  const open = () => {
    const db = openNodeDatabase(file);
    const sync = new SyncService(db, { executesTasks: true });
    const agents = new AgentStore(sync.store);
    new OwnerDevices(db);
    const owners = new RunOwners(db);
    const tools = new WorkspaceTools(sync.store, { groups: ["team"] });
    const scheduler = new Scheduler(sync.store, {
      owner: owners.owner, deadOwner: owners.dead, ledger: new EffectLedger(db),
      engine: ({ runID, policy, task }) => {
        const workspace = tools.host(runID);
        const host: ToolHost = {
          specs: [...workspace.specs, { name: "mail_send", description: "Test only", inputSchema: { type: "object" } }],
          isWrite: name => name === "mail_send" || workspace.isWrite(name),
          call: async (name, args, signal) => {
            if (name !== "mail_send") return workspace.call(name, args, signal);
            effects.push(args);
            return { text: "Receipt 42", isError: false };
          },
        };
        return new ScriptedEngine({ policy, tools: host, script: (request): ScriptStep[] => {
          if (task === "Prepare the workshop") return [
            { tool: "start_background_task", input: { project_id: projectID, task: "Coordinate the workshop" } },
            { text: "I assigned the workshop." },
          ];
          if (task === "Coordinate the workshop") return [
            { tool: "delegate_task", input: { agent: "Analyst", task: "Count seats" } },
            { tool: "delegate_task", input: { agent: "Editor", task: "Notify reviewers" } },
            { text: "I handed out both checks." },
          ];
          if (task === "Count seats") {
            if (!restarted) return [{ text: "Reading rows…" }, { hold: true }];
            const rows = readFileSync(capacity, "utf8").trim().split("\n").slice(1).map(Number);
            return [{ text: "capacity.csv · checked " + rows.length + " rows · " + rows.reduce((a, b) => a + b, 0) + " seats" }];
          }
          if (task === "Notify reviewers") return [
            { id: "notice", tool: "mail_send", input: restarted && outcome === "retarget" ? { ...mail, to: "changed@example.invalid" } : mail },
            { text: receipt },
          ];
          context = request.system ?? "";
          return [{ tool: "delegate_task", input: { agent: "Editor", task: "Do it again" } }, { text: "37 seats and receipt 42." }];
        } });
      },
    });
    return { agents, sync, runner: scheduler.runner!, close: async () => { await scheduler.stop(); tools.dispose(); sync.close(); db.close(); } };
  };
  let s = open();
  const replica = (node: string) => {
    const store = new WorkspaceStore({ node, persistence: new MemoryPersistence() });
    store.applyRemote(s.sync.store.allRecords());
    const agents = new AgentStore(store);
    const runner = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(store)), engine: () => undefined });
    runner.syncStored(agents.runs());
    return { agents, runner, record: (id: string) => store.allRecords().find(r => r.kind === "block" && r.data.id === id)! };
  };
  const clients: ReturnType<typeof replica>[] = [];
  try {
    const p = s.agents.createProject("Workshop", { createLead: true });
    projectID = p.id;
    const other = s.agents.createProject(p.name, { createLead: true });
    const memberIDs = ["Analyst", "Editor"].map(name => s.agents.createAgent({ name }).id);
    const team = s.agents.createSquad({ name: "Studio", leaderID: p.data.lead!.agentID, memberIDs });
    const target = { ...p.data.lead!, squadID: team.id };
    s.agents.updateProject(p.id, { lead: target });
    const turn = s.agents.say("Prepare the workshop");
    await s.runner.start(turn.id);
    const lead = s.agents.runs().find(r => r.data.parentID === turn.id)!;
    expect(lead.data).toMatchObject({ projectID, ...target });
    await s.runner.start(lead.id);
    const parts = s.agents.runs().filter(r => r.data.parentID === lead.id);
    expect(parts).toHaveLength(2);
    const late = parts.find(r => r.data.agentID === memberIDs[0])!.id;
    const notice = parts.find(r => r.data.agentID === memberIDs[1])!.id;
    const running = s.runner.start(late);
    await s.runner.start(notice);
    const originalPosition = s.agents.conversation().find(e => e.id === lead.id)!.at;
    const entry = () => {
      const entries = s.agents.conversation().filter(e => e.kind === "background");
      expect(entries.map(e => e.id)).toEqual([lead.id]);
      expect(entries[0]!.at).toBe(originalPosition);
      return entries[0]!.team!;
    };
    await vi.waitFor(() => expect(s.agents.run(late)?.data.status).toBe("running"));
    expect(entry().status).toBe("needsYou");
    const approval = s.agents.run(notice)!.data.approval!;
    expect(approval.server).toBeTruthy();
    const a = replica("phone"), b = replica("mac");
    clients.push(a, b);
    const stale = a.record(notice);
    await s.close();
    await running;
    restarted = true;
    s = open();
    expect(entry().status).toBe("needsYou");
    expect(s.agents.run(notice)?.data.approval).toEqual(approval);
    if (outcome === "cancel") s.agents.stopRun(lead.id);
    const yes = outcome !== "deny";
    expect(await Promise.all([a.runner.approve(notice, approval.callID, yes, approval), b.runner.approve(notice, approval.callID, !yes, approval)])).toEqual([true, true]);
    const push = (record: typeof stale) => s.sync.push({ records: [record] });
    push(a.record(notice));
    push(stale);
    push(b.record(notice));
    await Promise.all([s.runner.start(notice), s.runner.start(notice)]);
    expect(entry().result).toBeUndefined();
    await s.runner.start(late);
    push(stale);
    push(a.record(notice));
    expect(effects).toEqual(outcome === "allow" ? [mail] : []);
    expect(s.agents.runs().filter(r => r.data.projectID === other.id)).toEqual([]);
    expect(s.agents.tasks()).toEqual([]);
    expect(entry().parts.map(r => r.id).sort()).toEqual([late, notice].sort());
    if (outcome === "allow") {
      expect(entry().status).toBe("done");
      expect(entry().result).toContain(receipt);
      expect(entry().result).toContain(finding);
      const reply = s.agents.messageProject(projectID, "What did both find?", { ...target, replyTo: lead.id });
      await s.runner.start(reply.id);
      expect(context).toContain(finding);
      expect(context).toContain(receipt);
      expect(s.agents.run(reply.id)?.data).toMatchObject({ parentID: lead.id, projectID, role: "advisor", status: "done" });
      expect(s.agents.runs()).toHaveLength(5);
      expect(effects).toEqual([mail]);
      expect(s.agents.tasks()).toHaveLength(0);
    } else {
      expect(entry().result).toBeUndefined();
      expect(entry().status).toBe(outcome === "cancel" ? "cancelled" : outcome === "deny" ? "failed" : "needsYou");
      if (outcome === "retarget") expect(s.agents.run(notice)?.data.approval?.arguments).toMatchObject({ to: "changed@example.invalid" });
      if (outcome === "cancel") expect(entry().parts.map(r => r.data.status)).toEqual(["cancelled", "cancelled"]);
      expect(() => s.agents.messageProject(projectID, "Why?", { ...target, replyTo: lead.id })).toThrow();
    }
  } finally {
    for (const client of clients) await client.runner.shutdown();
    await s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
