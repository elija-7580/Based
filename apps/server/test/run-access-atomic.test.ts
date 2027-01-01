// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AgentStore, MAIN_AGENT_ID } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { SqlitePersistence } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it, onTestFinished } from "vitest";
import { RunAccess } from "../src/run-access.js";

function fixture() {
  const db = openNodeDatabase(":memory:");
  onTestFinished(() => db.close());
  const persistence = new SqlitePersistence(db);
  const runs = new AgentStore(new WorkspaceStore({ node: "fixture", persistence: new MemoryPersistence() }));
  const make = (parentID?: string) => runs.createRun({
    agentID: MAIN_AGENT_ID, kind: "subagent", status: "queued", title: "Test", ...(parentID && { parentID }),
  }).id;
  const save = (...ids: string[]) => persistence.write(ids.map(id => runs.store.record(`block:${id}`)!), [], new Map(), false);
  const assignments = () => db.all("SELECT id, account, revoked FROM server_run_access ORDER BY id, account");
  return { db, persistence, runs, make, save, assignments };
}

it.each(["server_run_access", "records", "changes"])("rolls back both attribution and workspace after a failed %s write", table => {
  const { db, persistence, make, save, assignments } = fixture();
  new RunAccess(db).watch(persistence, () => ({ kind: "admin", label: "Test", account: "one" }));
  const id = make();
  db.exec(`CREATE TEMP TRIGGER fail_write BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`);
  expect(() => save(id)).toThrow("fixture failure");
  expect(assignments()).toEqual([]);
  expect(persistence.lazy.loadBlocks([id])).toEqual([]);
  expect(persistence.change(`block:${id}`)).toBeUndefined();
  db.exec("DROP TRIGGER fail_write");
  save(id);
  expect(assignments()).toEqual([{ id, account: "one", revoked: 0 }]);
  expect(persistence.lazy.loadBlocks([id])).toHaveLength(1);
});

it("propagates a revoked schedule through reversed descendants, even with a direct assignment", () => {
  const { db, persistence, runs, make, save, assignments } = fixture();
  const access = new RunAccess(db);
  access.watch(persistence, () => ({ kind: "admin", label: "Test", account: "one" }));
  const schedule = runs.createSchedule("Brief", "every 10m", "Summarise").id;
  save(schedule);
  access.revoke("one");
  const parent = runs.createRun({ agentID: MAIN_AGENT_ID, kind: "schedule", status: "queued", title: "Test", scheduleID: schedule }).id;
  const child = make(parent), grandchild = make(child), independent = make();
  save(grandchild, child, independent, parent);
  const rows = assignments();
  expect(rows).toHaveLength(5);
  for (const id of [schedule, parent, child, grandchild]) expect(rows).toContainEqual({ id, account: "one", revoked: 1 });
  expect(rows).toContainEqual({ id: independent, account: "one", revoked: 0 });
});

it("opens a pre-existing store without rewriting history or attributing unchanged statuses", () => {
  const { db, persistence, runs, make, save, assignments } = fixture();
  const legacy = make();
  save(legacy);
  const previous = persistence.change(`block:${legacy}`);
  const stop = new RunAccess(db).watch(persistence, () => ({ kind: "admin", label: "Test", account: "two" }));
  expect(assignments()).toEqual([]);
  expect(persistence.change(`block:${legacy}`)).toEqual(previous);
  save(legacy);
  expect(assignments()).toEqual([]);
  runs.updateRun(legacy, { status: "running" });
  save(legacy);
  runs.updateRun(legacy, { status: "queued" });
  save(legacy);
  expect(assignments()).toEqual([{ id: legacy, account: "two", revoked: 0 }]);
  stop();
  save(make());
  expect(assignments()).toHaveLength(1);
});

it("inherits both initiating accounts through multiple reversed branches without an active request", () => {
  const { db, persistence, runs, make, save, assignments } = fixture();
  let account: string | undefined = "one";
  new RunAccess(db).watch(persistence, () => ({ kind: account ? "admin" : "server", label: "Test", account }));
  const root = make();
  save(root);
  account = "two";
  const schedule = runs.createSchedule("Brief", "every 10m", "Summarise").id;
  save(schedule);
  account = undefined;
  const parent = runs.createRun({ agentID: MAIN_AGENT_ID, kind: "schedule", status: "queued", title: "Test", parentID: root, scheduleID: schedule }).id;
  const left = make(parent), right = make(parent), leaf = make(right);
  save(leaf, right, left, parent);
  const rows = assignments();
  expect(rows).toHaveLength(10);
  for (const id of [leaf, right, left, parent]) {
    for (const origin of ["one", "two"]) expect(rows).toContainEqual({ id, account: origin, revoked: 0 });
  }
});
