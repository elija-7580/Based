// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import type { AgentSnapshot } from "@based/brain";
import { expect, it } from "vitest";
import { AgentHost, type AgentAction } from "../worker/agents.js";
import { sendMainTurn } from "./sendMainTurn.js";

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
