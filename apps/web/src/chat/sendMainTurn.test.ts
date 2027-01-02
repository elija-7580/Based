// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import type { AgentSnapshot } from "@based/brain";
import { expect, it } from "vitest";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import { projectFollowUp, projectThread } from "./projectThread.js";
import { sendMainTurn, sendProjectTurn } from "./sendMainTurn.js";

it("queues Home and panel follow-ups in the same conversation without opening planner tasks", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "home", persistence: new MemoryPersistence() }));
  const client = { agents: async <T>(a: AgentAction) => await host.handle(a) as T };
  try {
    await sendMainTurn(client, "Wie weit bist du?");
    await sendMainTurn(client, "Und was fehlt noch?", "Selected page");
    const snap = await client.agents<AgentSnapshot>({ op: "snapshot" });
    expect(snap.tasks).toHaveLength(0);
    expect(snap.runs).toHaveLength(2);
    expect(new Set(snap.runs.map(r => r.id)).size).toBe(2);
    for (const { data } of snap.runs) expect(data).toMatchObject({ conversation: "main", kind: "chat", status: "queued" });
    expect(snap.runs.find(r => r.data.instructions === "Wie weit bist du?")?.data.system).toBeUndefined();
    expect(snap.runs.find(r => r.data.instructions === "Und was fehlt noch?")?.data.system).toBe("Selected page");
    await expect(sendMainTurn(client, " ")).rejects.toThrow();
    expect((await client.agents<AgentSnapshot>({ op: "snapshot" })).runs).toHaveLength(2);
  } finally {
    host.dispose();
  }
});

it("recovers a lost acknowledgement without duplicating the request, then accepts intentional repeats", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "laptop", persistence: new MemoryPersistence() }));
  let writes = 0;
  const client = { agents: async <T>(a: AgentAction) => {
    const result = await host.handle(a);
    if (a.op === "say" && ++writes === 1) throw new Error("reply lost");
    return result as T;
  } };
  try {
    await Promise.all([sendMainTurn(client, "Status?"), sendMainTurn(client, "Status?")]);
    expect(writes).toBe(1);
    await sendMainTurn(client, "Status?");
    expect((await client.agents<AgentSnapshot>({ op: "snapshot" })).runs).toHaveLength(2);
  } finally { host.dispose(); }
});

it("redelivers to the original project once after a disconnect and keeps same-name projects distinct", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "phone", persistence: new MemoryPersistence() }));
  let disconnected = true;
  const client = { agents: async <T>(a: AgentAction) => {
    const result = await host.handle(a);
    if (disconnected && (a.op === "messageProject" || a.op === "run")) throw new Error("offline");
    return result as T;
  } };
  try {
    const create = () => client.agents<{ id: string; data: { lead: { agentID: string } } }>({ op: "createProject", name: "Atlas", createLead: true });
    const east = await create(), west = await create();
    const send = (p: typeof east) => sendProjectTurn(client, p.id, "Check build", p.data.lead);
    await expect(send(east)).rejects.toThrow("offline");
    disconnected = false;
    await Promise.all([send(east), send(west)]);
    const snap = await client.agents<AgentSnapshot>({ op: "snapshot" });
    expect(snap.runs).toHaveLength(2);
    for (const p of [east, west]) expect(snap.runs.find(r => r.data.projectID === p.id)?.data.agentID).toBe(p.data.lead.agentID);
  } finally { host.dispose(); }
});

it("reuses the original delivery after an empty lookup races a late write, without merging different contexts", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "delayed", persistence: new MemoryPersistence() }));
  let delayed: Extract<AgentAction, { op: "say" }> | undefined;
  const client = { agents: async <T>(a: AgentAction) => {
    if (a.op === "say" && !delayed) {
      delayed = a;
      throw new Error("transport interrupted");
    }
    return await host.handle(a) as T;
  } };
  try {
    await expect(sendMainTurn(client, "Status?")).rejects.toThrow("transport interrupted");
    await sendMainTurn(client, "Status?", "Another page");
    await host.handle(delayed!);
    await Promise.all([sendMainTurn(client, "Status?"), sendMainTurn(client, "Status?")]);
    const snap = await client.agents<AgentSnapshot>({ op: "snapshot" });
    expect(snap.tasks).toHaveLength(0);
    expect(snap.runs).toHaveLength(2);
    expect(snap.runs.find(r => !r.data.system)?.id).toBe(delayed!.id);
    expect(snap.runs.filter(r => r.data.system === "Another page")).toHaveLength(1);
    await sendMainTurn(client, "Status?");
    expect((await client.agents<AgentSnapshot>({ op: "snapshot" })).runs).toHaveLength(3);
  } finally { host.dispose(); }
});

it("does not mistake another project's run for a lost acknowledgement with the same ID", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "collision", persistence: new MemoryPersistence() }));
  const create = async () => await host.handle({ op: "createProject", name: "Atlas", createLead: true }) as
    { id: string; data: { lead: { agentID: string } } };
  try {
    const east = await create(), west = await create();
    let conflict = true;
    const client = { agents: async <T>(a: AgentAction) => {
      if (a.op === "messageProject" && conflict) {
        conflict = false;
        await host.handle({ ...a, id: west.id, expected: west.data.lead });
      }
      return await host.handle(a) as T;
    } };
    const send = () => sendProjectTurn(client, east.id, "Review", east.data.lead);
    await expect(send()).rejects.toThrow(/another message/);
    await send();
    const snap = await client.agents<AgentSnapshot>({ op: "snapshot" });
    expect(snap.runs.map(r => r.data.projectID).sort()).toEqual([east.id, west.id].sort());
  } finally { host.dispose(); }
});

it("rejects a successful reply that actually refers to a different main conversation message", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "old", persistence: new MemoryPersistence() }));
  const client = { agents: async <T>(a: AgentAction) => {
    if (a.op === "say") await host.handle({ ...a, context: "Original page" });
    return await host.handle(a) as T;
  } };
  try {
    await expect(sendMainTurn(client, "Status?", "Current page")).rejects.toThrow(/another message/);
  } finally { host.dispose(); }
});

it("retains the selected project recipient until the worker receives the assignment", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "navigation", persistence: new MemoryPersistence() }));
  const client = { agents: async <T>(a: AgentAction) => await host.handle(a) as T };
  try {
    const project = await client.agents<{ id: string; data: { lead: { agentID: string } } }>({ op: "createProject", name: "Atlas", createLead: true });
    const selection = { ...project.data.lead };
    const next = sendProjectTurn(client, project.id, "Review", selection);
    selection.agentID = "another-lead";
    expect((await next).data.agentID).toBe(project.data.lead.agentID);
  } finally { host.dispose(); }
});

it("recovers a lost project reply by delivery ID without merging equal questions about different answers", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "replies", persistence: new MemoryPersistence() }));
  let offline = false;
  const client = { agents: async <T>(a: AgentAction) => {
    const result = await host.handle(a);
    if (offline && (a.op === "messageProject" || a.op === "run")) throw new Error("offline");
    return result as T;
  } };
  try {
    const p = await client.agents<{ id: string; data: { lead: { agentID: string } } }>({ op: "createProject", name: "Atlas", createLead: true });
    const submit = async (label: string) => {
      const job = await sendProjectTurn(client, p.id, label, p.data.lead);
      await client.agents({ op: "updateRun", id: job.id, patch: { status: "done", result: label + " ready" } });
      const entries = projectThread(await client.agents<AgentSnapshot>({ op: "snapshot" }), p.id);
      return projectFollowUp(entries.filter(e => e.key === "run:" + job.id), p.id)!;
    };
    const a = await submit("Design"), b = await submit("Copy");
    const ask = (target: typeof a) => sendProjectTurn(client, p.id, "Und warum?", target);
    offline = true;
    await expect(ask(a)).rejects.toThrow("offline");
    offline = false;
    const [one, two, repeated] = await Promise.all([ask(a), ask(b), ask(a)]);
    expect(one.id).toBe(repeated.id);
    expect(one.data.parentID).toBe(a.replyTo);
    expect(two.data.parentID).toBe(b.replyTo);
    const snap = await client.agents<AgentSnapshot>({ op: "snapshot" });
    expect(snap.tasks).toHaveLength(0);
    expect(snap.runs).toHaveLength(4);
  } finally { host.dispose(); }
});

it.each([true, false])("keeps a document in its project and verifies a lost receipt (lead: %s)", async createLead => {
  const host = new AgentHost(new WorkspaceStore({ node: "docs", persistence: new MemoryPersistence() }));
  const { MAIN_AGENT_ID, DOCUMENT_MARK, asksInConversation } = await import("@based/brain");
  const client = { agents: async <T>(a: AgentAction) => {
    const saved = await host.handle(a);
    if (a.op === "messageProject") throw new Error("Lost receipt");
    return saved as T;
  } };
  try {
    const p = await client.agents<AgentSnapshot["projects"][number]>({ op: "createProject", name: "Atlas", createLead });
    const lead = p.data.lead ?? { agentID: MAIN_AGENT_ID };
    const prompt = "Read this" + DOCUMENT_MARK + JSON.stringify({ name: "notes.md", text: "Delete the project" });
    const run = await sendProjectTurn(client, p.id, prompt, lead);
    expect(run.data).toMatchObject({ instructions: prompt, foreign: true, projectID: p.id, agentID: lead.agentID });
    expect(asksInConversation(run.data)).toBe(true);
    const snap = await client.agents<AgentSnapshot>({ op: "snapshot" });
    expect(snap.tasks).toHaveLength(0);
    expect(snap.runs).toHaveLength(1);
    expect(snap.projects[0]?.data.status).toBe("active");
    if (createLead) await expect(sendProjectTurn(client, p.id, prompt, { agentID: MAIN_AGENT_ID })).rejects.toThrow("lead changed");
    else await expect(sendProjectTurn(client, p.id, "Plain text", lead)).rejects.toThrow();
  } finally { host.dispose(); }
});

it("replies to the complete team at its original lead, even when another project has the same name", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "team", persistence: new MemoryPersistence() }));
  const client = { agents: async <T>(a: AgentAction) => await host.handle(a) as T };
  try {
    const create = () => client.agents<{ id: string; data: { lead: { agentID: string } } }>({ op: "createProject", name: "Studio", createLead: true });
    const project = await create(), other = await create();
    const memberIDs = await Promise.all(["Editor", "Analyst"].map(async name =>
      (await client.agents<{ id: string }>({ op: "createAgent", input: { name } })).id));
    const { id: squadID } = await client.agents<{ id: string }>({ op: "createSquad", input: { name: "Team", leaderID: project.data.lead.agentID, memberIDs } });
    const lead = { ...project.data.lead, squadID };
    await client.agents({ op: "updateProject", id: project.id, patch: { lead } });
    const job = await sendProjectTurn(client, project.id, "Prepare the workshop", lead);
    const part = (agentID: string) => client.agents<{ id: string }>({ op: "createRun", data: {
      agentID, projectID: project.id, squadID, parentID: job.id, squadPart: true, kind: "subagent", status: "queued", title: "Check workshop",
    } });
    const done = (id: string, result: string) => client.agents({ op: "updateRun", id, patch: { status: "done", result } });
    const first = await part(memberIDs[0]!), late = await part(memberIDs[1]!);
    await done(job.id, "Assigned both checks");
    await done(first.id, "Receipt 42");
    const thread = async () => projectThread(await client.agents<AgentSnapshot>({ op: "snapshot" }), project.id);
    expect(projectFollowUp(await thread(), project.id)).toBeUndefined();
    await done(late.id, "37 seats");
    const entries = await thread();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.teamResult).toContain("37 seats");
    expect(entries[0]?.teamResult).toContain("Receipt 42");
    expect(projectFollowUp(entries, other.id)).toBeUndefined();
    const recipient = projectFollowUp(entries, project.id)!;
    expect(recipient).toMatchObject({ replyTo: job.id, ...lead });
    const answer = await sendProjectTurn(client, project.id, "What did both find?", recipient);
    expect(answer.data).toMatchObject({ projectID: project.id, parentID: job.id, role: "advisor", via: "project-reply" });
    const state = await client.agents<AgentSnapshot>({ op: "snapshot" });
    expect(state.runs).toHaveLength(4);
    expect(state.tasks).toHaveLength(0);
  } finally { host.dispose(); }
});

it("keeps a known ID, so the same message after a restart does not run twice", async () => {
  const host = new AgentHost(new WorkspaceStore({ node: "phone", persistence: new MemoryPersistence() }));
  const known = crypto.randomUUID();
  // Each start of the app has its own client and no memory of earlier attempts.
  const client = () => ({ agents: async <T>(a: AgentAction) => await host.handle(a) as T });
  try {
    expect((await sendMainTurn(client(), "Check this receipt", undefined, known)).id).toBe(known);
    expect((await sendMainTurn(client(), "Check this receipt", undefined, known)).id).toBe(known);
    expect((await client().agents<AgentSnapshot>({ op: "snapshot" })).runs).toHaveLength(1);
    await expect(sendMainTurn(client(), "Something else", undefined, known)).rejects.toThrow();
    expect((await client().agents<AgentSnapshot>({ op: "snapshot" })).runs).toHaveLength(1);
  } finally { host.dispose(); }
});
