// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// „Prepare it“ der Checkliste (#624) über den echten Abgleich: Egal, was zuerst ankommt, der Server macht daraus nie
// einen regulären Auftrag, und Gerät und Server haben denselben Lauf.
import { AgentStore, dataOf, delegateTask, MAIN_AGENT_ID, prepareTask, RUN_TYPE, ScriptedEngine, type RunData } from "@based/brain";
import { addRow, agentPerson, createTaskTracker, pv, setValue } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it, onTestFinished, vi } from "vitest";
import { SyncService } from "../src/sync.js";
import { startApp } from "./helpers.js";

const MAIN = agentPerson(MAIN_AGENT_ID);

/** Ein Gerät der Person: eigener Speicher, führt selbst keine Aufträge aus. */
function device(node: string) {
  const db = openNodeDatabase(":memory:");
  const sync = new SyncService(db, { node });
  onTestFinished(() => { sync.close(); db.close(); });
  return { sync, store: sync.store, agents: new AgentStore(sync.store) };
}

async function setup() {
  const engine = new ScriptedEngine({ label: "test/plan", script: () => [{ text: "Draft." }] });
  const app = await startApp({ scheduleEvery: 3_600_000, agentEngine: () => () => engine });
  onTestFinished(() => app.close());
  const tracker = createTaskTracker(app.sync.store, { parent: "w" });
  const row = addRow(app.sync.store, tracker.databaseID)!;
  app.sync.store.setText(row, "Write the offer");
  const agents = new AgentStore(app.sync.store);
  const runs = (from = agents) => from.runs().filter((r) => r.data.taskRowID === row);
  const prompts = () => JSON.stringify(engine.requests);
  const values = () => JSON.stringify(app.sync.store.blocks.get(row)!.values ?? {});
  const settled = (count: number) => vi.waitFor(() => {
    expect(runs().filter((r) => r.data.status === "done")).toHaveLength(count);
  });
  return { app, tracker, row, agents, runs, prompts, values, settled };
}

type Page = ReturnType<SyncService["pull"]>;
const isRun = (r: Page["records"][number]) => r.kind === "block" && !!dataOf<RunData>(r.data, RUN_TYPE);
const only = (page: Page, keep: (r: Page["records"][number]) => boolean): Page => ({ ...page, records: page.records.filter(keep) });

it.each(["die Zeile", "der Lauf"])("%s kommt zuerst an: genau ein Auftrag, und der bereitet nur vor", async (first) => {
  const s = await setup(), a = device("a");
  a.sync.push(s.app.sync.pull(0));
  const before = s.values();
  const made = prepareTask(a.store, a.agents, s.row);
  if (made.status !== "assigned") throw new Error(made.status);
  const page = a.sync.pull(0);
  s.app.sync.push(only(page, (r) => isRun(r) === (first === "der Lauf")));
  await s.app.scheduler.cycle();
  s.app.sync.push(page);
  await s.app.scheduler.cycle();
  await s.settled(1);
  expect(s.runs().map((r) => r.id)).toEqual([made.run.id]);
  expect(s.prompts()).toContain("Only prepare this task");
  expect(s.prompts()).not.toContain("Do the work");
  expect(s.values()).toBe(before);
});

it("nach einem fertigen regulären Auftrag nimmt der Server die Vorbereitung an, Gerät und Server sind sich einig", async () => {
  const s = await setup(), a = device("a");
  setValue(s.app.sync.store, s.row, s.tracker.properties.assignee, pv("person", [MAIN]));
  await s.settled(1);
  a.sync.push(s.app.sync.pull(0));
  const made = prepareTask(a.store, a.agents, s.row);
  if (made.status !== "assigned") throw new Error(made.status);
  s.app.sync.push(a.sync.pull(0));
  await s.app.scheduler.cycle();
  await s.settled(2);
  a.sync.push(s.app.sync.pull(0));
  expect(a.agents.run(made.run.id)?.data.status).toBe("done");
  expect(s.runs().map((r) => r.id).sort()).toEqual(s.runs(a.agents).map((r) => r.id).sort());
});

it("ein regulärer Auftrag vom anderen Gerät wird nach dem Abbrechen nie als Vorbereitung wiederholt", async () => {
  const s = await setup(), a = device("a"), b = device("b");
  const base = s.app.sync.pull(0);
  a.sync.push(base);
  b.sync.push(base);
  const mine = prepareTask(a.store, a.agents, s.row);
  if (mine.status !== "assigned") throw new Error(mine.status);
  // B weist dieselbe Aufgabe dem Main Agent regulär zu und bricht ab.
  const regular = delegateTask(b.store, b.agents, { to: { agentID: MAIN_AGENT_ID }, text: "", rowID: s.row });
  if (regular.status !== "assigned") throw new Error(regular.status);
  b.agents.stopRun(regular.run.id);
  a.sync.push(b.sync.pull(0));
  expect(a.agents.run(mine.run.id)?.data.instructions).toContain("Only prepare this task");
  a.agents.stopRun(mine.run.id);
  const again = prepareTask(a.store, a.agents, s.row);
  expect(again).toMatchObject({ status: "assigned" });
  if (again.status !== "assigned") return;
  expect(again.run.id).not.toBe(regular.run.id);
  expect(again.run.data.instructions).toContain("Only prepare this task");
});
