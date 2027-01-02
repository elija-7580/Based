// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Rechte einer unabhängigen Prüfung: Was ein fremdes Konto in einen geprüften Schritt geschrieben hat, erreicht auch
// den Prüfer und die Nacharbeit. Beide bekommen dann die persönlichen Verbindungen des Besitzers nicht.
import { AgentStore, surroundingsOf } from "@based/brain";
import { expect, it, vi } from "vitest";
import { startApp } from "./helpers.js";
import { access, apps } from "./run-helpers.js";

vi.mock("node:crypto", async original => (await import("./scrypt-once.js")).scryptOnce(await original()));

const GUEST = "guest-account";
const REWORK = JSON.stringify({ criteria: [
  { id: "c1", verdict: "met", reason: "The counter log is cited.", evidence: ["s1"], basis: "text" },
  { id: "c2", verdict: "rework", reason: "The north is missing.", evidence: ["s2"], basis: "text" },
] });

async function world() {
  const app = await startApp({ scheduleEvery: false, mail: false });
  apps.push(app);
  const server = new AgentStore(app.sync.store);
  const author = server.createAgent({ name: "Author" }).id, reviewer = server.createAgent({ name: "Reviewer" }).id;
  const draft = server.createPlan({ name: "Report", goal: "A report on three regions", nodes: [
    { id: "data", title: "Collect figures", agentID: author, acceptance: ["Every figure names its source"] },
    { id: "text", title: "Write the report", agentID: author, acceptance: ["The report covers all regions"] },
    { id: "check", title: "Final review", agentID: reviewer, review: true, dependsOn: ["data", "text"] },
  ] });
  const plan = server.startPlan(draft.id);
  const run = (id: string): string => plan.data.nodes.find(n => n.id === id)!.runID!;
  const finish = (id: string, result: string): void => { server.updateRun(run(id), { status: "done", lease: null, result }); };
  const wroteIn = (id: string): void => { app.sync.persistence.db.run("INSERT INTO server_run_source(id, account) VALUES (?, ?)", [run(id), GUEST]); };
  /** Wie beim Start: Der Server merkt sich, wessen Texte der Lauf liest. */
  const personalAfterStart = async (id: string): Promise<boolean> => {
    const rights = access(app);
    rights.noteBrief(run(id), await surroundingsOf(server, run(id), Date.now()));
    return rights.personal(run(id));
  };
  finish("data", "41, 17 and 23 visitors. Source: counter log.");
  finish("text", "The report names the south and the west.");
  return { server, run, wroteIn, personalAfterStart };
}

it("leaves the reviewer the owner's connections when only the owner's steps are reviewed", async () => {
  const w = await world();

  expect(await w.personalAfterStart("check")).toBe(true);
});

it("keeps the owner's connections from a reviewer who reads a guest's text in one of the steps", async () => {
  const w = await world();
  w.wroteIn("data");

  expect(await w.personalAfterStart("check")).toBe(false);
});

it("passes the limit on to the rework, although the guest never wrote in that step", async () => {
  const w = await world();
  w.wroteIn("data");
  expect(await w.personalAfterStart("check")).toBe(false);
  expect(w.server.claimRun(w.run("check"), "server")).toBe(true);
  w.server.updateRun(w.run("check"), { status: "done", lease: null, result: "Reviewed.", reviewAnswer: REWORK });

  w.server.reopenReview(w.run("check"));

  expect(w.server.run(w.run("text"))!.data.rework?.notes).toHaveLength(1);
  expect(await w.personalAfterStart("text")).toBe(false);
});
