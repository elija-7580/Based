// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme 22. 12. 2026: Der Server erkennt nach einem harten Absturz die Leases seines Vorgängers (run-owners.ts).
import { AgentStore, MAIN_AGENT_ID, ScriptedEngine } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { describe, expect, it } from "vitest";
import { RunOwners } from "../src/run-owners.js";
import { Scheduler } from "../src/scheduler.js";

describe("Kennungen früherer Starts", () => {
  it("jeder Start bekommt eine eigene Kennung und kennt nur seine Vorgänger aus derselben Datenbank", () => {
    const db = openNodeDatabase();
    let now = Date.UTC(2026, 11, 22, 12);
    const first = new RunOwners(db, () => now);
    expect(first.owner).toMatch(/^server:[0-9a-f-]{36}$/);
    expect(first.dead(first.owner)).toBe(false);
    const second = new RunOwners(db, () => now);
    expect(second.owner).not.toBe(first.owner);
    expect(second.dead(first.owner)).toBe(true);
    expect(second.dead(second.owner)).toBe(false);
    // Ein anderer Server (andere Datenbank), der denselben Workspace synchronisiert, gilt nie als tot.
    const elsewhere = new RunOwners(openNodeDatabase(), () => now);
    expect(second.dead(elsewhere.owner)).toBe(false);
    expect(second.dead("tab-1")).toBe(false);
    // Nach einem Tag ist jede Lease abgelaufen: alte Kennungen verschwinden.
    now += 25 * 3600_000;
    const later = new RunOwners(db, () => now);
    expect(later.dead(first.owner)).toBe(false);
    expect(db.all("SELECT id FROM server_run_owners").map((r) => r.id)).toEqual([later.owner]);
  });

  it("Lauf des abgestürzten Vorgängers läuft nach dem Neustart sofort weiter, nicht erst nach Ablauf der Lease", async () => {
    const db = openNodeDatabase();
    const now = Date.UTC(2026, 11, 22, 12);
    const store = new WorkspaceStore({ node: "srv", persistence: new MemoryPersistence() });
    const agents = new AgentStore(store, () => now);
    agents.saveMain((d) => { d.permissions.mode = "free"; });
    const before = new RunOwners(db, () => now);
    const run = agents.assign({ agentID: MAIN_AGENT_ID }, "Summarise the week");
    expect(agents.claimRun(run.id, before.owner)).toBe(true);
    // „kill -9“: der alte Prozess räumt nichts auf. Neuer Start, dieselbe Uhrzeit, die Lease gilt noch fünf Minuten.
    const owners = new RunOwners(db, () => now);
    const scheduler = new Scheduler(store, {
      now: () => now, owner: owners.owner, deadOwner: owners.dead,
      engine: () => new ScriptedEngine({ script: [{ text: "Week summarised." }] }),
    });
    await scheduler.runner!.tick(false);
    await scheduler.runner!.tick(false);
    for (let i = 0; i < 200 && agents.run(run.id)!.data.status !== "done"; i++) await new Promise((r) => setTimeout(r, 5));
    expect(agents.run(run.id)!.data).toMatchObject({ status: "done", result: "Week summarised.", autoRetries: 1 });
    // Ohne die Kennung des Vorgängers bliebe der Lauf liegen.
    const other = agents.assign({ agentID: MAIN_AGENT_ID }, "Second task");
    expect(agents.claimRun(other.id, "server:unknown")).toBe(true);
    await scheduler.runner!.tick(false);
    expect(agents.run(other.id)!.data).toMatchObject({ status: "running", lease: { owner: "server:unknown" } });
  });
});
