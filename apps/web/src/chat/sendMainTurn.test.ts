// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import type { AgentSnapshot } from "@based/brain";
import { expect, it } from "vitest";
import { AgentHost, type AgentAction } from "../worker/agents.js";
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
