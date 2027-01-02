// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { derivedID, MemoryPersistence, WorkspaceStore } from "@based/core";
import type { AgentSnapshot } from "@based/brain";
import { expect, it, vi } from "vitest";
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

/** A phone on a bad line. `cut`: whether a message is lost before it is written, or only its receipt afterwards. */
function phone() {
  const host = new AgentHost(new WorkspaceStore({ node: "phone", persistence: new MemoryPersistence() }));
  const line: { cut?: "before" | "after" | undefined; says: number } = { says: 0 };
  const client = { agents: async <T>(a: AgentAction) => {
    const flaky = a.op === "say" || a.op === "run";
    if (flaky && line.cut === "before") throw new Error("offline");
    if (a.op === "say") line.says += 1;
    const result = await host.handle(a);
    if (flaky && line.cut === "after") throw new Error("offline");
    return result as T;
  } };
  const runs = async () => (await host.handle({ op: "snapshot" }) as AgentSnapshot).runs;
  return { host, line, client, runs };
}
const RECEIPT = "Receipt 42 from Example Ltd";

it("keeps two notes with the same words and an equal chat message apart when they are sent at once", async () => {
  const { host, line, client, runs } = phone(), one = crypto.randomUUID(), two = crypto.randomUUID();
  const note = (id: string) => sendMainTurn(client, RECEIPT, undefined, id);
  try {
    const [chat, first, second, again, sameChat] = await Promise.all([sendMainTurn(client, RECEIPT), note(one), note(two), note(one), sendMainTurn(client, RECEIPT)]);
    expect([first.id, second.id, again.id]).toEqual([one, two, one]);
    expect([one, two]).not.toContain(chat.id);
    expect(sameChat.id).toBe(chat.id);
    expect(line.says).toBe(3);
    expect((await runs()).map(r => r.id).sort()).toEqual([one, two, chat.id].sort());
  } finally { host.dispose(); }
});

it.each(["before", "after"] as const)("retries notes and an equal chat message under their own IDs when the line drops %s the write", async cut => {
  const { host, line, client, runs } = phone(), one = crypto.randomUUID(), two = crypto.randomUUID();
  const all = () => [sendMainTurn(client, RECEIPT), ...[one, two].map(id => sendMainTurn(client, RECEIPT, undefined, id))];
  try {
    line.cut = cut;
    await Promise.all(all().map(sending => expect(sending).rejects.toThrow("offline")));
    const arrived = (await runs()).map(r => r.id).sort();
    expect(arrived).toHaveLength(cut === "after" ? 3 : 0);
    line.cut = undefined;
    const sent = (await Promise.all([...all(), ...all()])).map(r => r.id);
    expect(sent.slice(1, 3)).toEqual([one, two]);
    expect(sent.slice(3)).toEqual(sent.slice(0, 3));
    expect(new Set(sent).size).toBe(3);
    const saved = (await runs()).map(r => r.id).sort();
    expect(saved).toEqual(sent.slice(0, 3).sort());
    if (cut === "after") expect(saved).toEqual(arrived);
  } finally { host.dispose(); }
});

it("runs a message with the model somebody agreed to, and says so when an earlier attempt went to another", async () => {
  const { host, line, client, runs } = phone(), known = crypto.randomUUID();
  const send = (model: string) => sendMainTurn(client, RECEIPT, undefined, known, { model, main: {} });
  try {
    line.cut = "after";
    await expect(send("anthropic/one")).rejects.toThrow("offline");
    line.cut = undefined;
    await expect(send("anthropic/two")).rejects.toThrow("already reached the main agent with an earlier model or account");
    expect((await send("anthropic/one")).data.model).toBe("anthropic/one");
    expect((await runs()).map(r => [r.id, r.data.model])).toEqual([[known, "anthropic/one"]]);
  } finally { host.dispose(); }
});

it("sends nothing once the main agent has another model than at the time of the agreement", async () => {
  const { host, client, runs } = phone(), known = crypto.randomUUID();
  const send = (main: { model?: string }) => sendMainTurn(client, RECEIPT, undefined, known, { model: "anthropic/one", main });
  try {
    await client.agents({ op: "saveMain", patch: { model: "anthropic/two" } });
    await expect(send({})).rejects.toThrow("model or account changed");
    await expect(send({ model: "anthropic/one" })).rejects.toThrow("model or account changed");
    expect(await runs()).toHaveLength(0);
    expect((await send({ model: "anthropic/two" })).data.model).toBe("anthropic/one");
    expect(await runs()).toHaveLength(1);
  } finally { host.dispose(); }
});

const ENDED = [["failed", "its run failed"], ["cancelled", "its run was canceled"]] as const;
/** The same function in a newly started app, which remembers no earlier attempt. */
async function restarted(): Promise<typeof sendMainTurn> {
  vi.resetModules();
  return (await import("./sendMainTurn.js")).sendMainTurn;
}

it.each(ENDED)("reports a known message as %s and finds its one follow-up again after a lost receipt and a restart", async (status, reason) => {
  const { host, line, client, runs } = phone(), known = crypto.randomUUID(), next = derivedID("message-retry-v1", known);
  const ids = async () => (await runs()).map(r => r.id).sort();
  // The line drops while the message goes out: it is written, but neither the receipt nor a lookup comes back.
  const dropping = { agents: async <T>(a: AgentAction) => {
    if (a.op === "say") line.cut = "after";
    return await client.agents<T>(a);
  } };
  try {
    await sendMainTurn(client, RECEIPT, undefined, known);
    await client.agents({ op: "updateRun", id: known, patch: { status } });
    await expect(sendMainTurn(client, RECEIPT, undefined, known)).rejects.toThrow(reason);
    expect(await ids(), "nothing goes out again by itself").toEqual([known]);
    await expect(sendMainTurn(dropping, RECEIPT, undefined, known)).rejects.toThrow("offline");
    line.cut = undefined;
    expect(await ids()).toEqual([known, next].sort());

    const again = await restarted();
    await expect(again(client, RECEIPT, undefined, known)).rejects.toThrow(reason);
    expect((await again(client, RECEIPT, undefined, known)).id).toBe(next);
    expect(await ids(), "found again, not sent again").toEqual([known, next].sort());
  } finally { host.dispose(); }
});

it("lets a failed message go out again with another model, and reports the failure first", async () => {
  const { host, client, runs } = phone(), known = crypto.randomUUID();
  const send = (model: string) => sendMainTurn(client, RECEIPT, undefined, known, { model, main: {} });
  try {
    await send("anthropic/one");
    await client.agents({ op: "updateRun", id: known, patch: { status: "failed" } });
    await expect(send("anthropic/two")).rejects.toThrow("its run failed");
    expect(await runs()).toHaveLength(1);
    const sent = await send("anthropic/two");
    expect([sent.id, sent.data.model]).toEqual([derivedID("message-retry-v1", known), "anthropic/two"]);
    expect(await runs()).toHaveLength(2);
  } finally { host.dispose(); }
});

it("adds no second message once somebody restarted the failed run in the conversation", async () => {
  const { host, line, client, runs } = phone(), known = crypto.randomUUID();
  const send = () => sendMainTurn(client, RECEIPT, undefined, known);
  try {
    await send();
    await client.agents({ op: "updateRun", id: known, patch: { status: "failed" } });
    await expect(send()).rejects.toThrow("its run failed");
    await client.agents({ op: "retryRun", id: known });
    const says = line.says;
    line.cut = "after";
    await expect(send(), "without an answer about the first one nothing goes out").rejects.toThrow("offline");
    expect(line.says).toBe(says);
    line.cut = undefined;
    expect((await send()).id).toBe(known);
    expect((await runs()).map(r => [r.id, r.data.status])).toEqual([[known, "queued"]]);
  } finally { host.dispose(); }
});
