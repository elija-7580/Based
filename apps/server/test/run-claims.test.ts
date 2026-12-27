// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { AgentStore, fromMs, MAIN_AGENT_ID } from "@based/brain";
import { afterEach, expect, it } from "vitest";
import type { App } from "../src/app.js";
import { post, startApp } from "./helpers.js";

let app: (App & { url: string }) | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

it("ein Versuch eines Laufs geht an das erste Gerät, das fragt, für die Dauer einer Lease", async () => {
  let now = Date.now();
  app = await startApp({ db: ":memory:", scheduleEvery: false, nowMillis: () => now });
  const ask = async (run: string, owner: string, attempt = "0.0") => (await post(app!.url + "/agents/v1/runs/claim", { run, attempt, owner })).body?.granted;
  expect(await Promise.all([ask("r1", "a"), ask("r1", "b")]).then((x) => x.sort())).toEqual([false, true]);
  expect(await ask("r2", "a")).toBe(true);
  // Antwort verloren: dieselbe Kennung fragt noch einmal.
  expect(await ask("r2", "a")).toBe(true);
  expect(await ask("r2", "b")).toBe(false);
  expect(await ask("r2", "b", "0.1")).toBe(true);
  // App nach der Zusage beendet: Nach der Frist übernimmt ein anderes Gerät.
  now += 300_001;
  expect(await ask("r2", "b")).toBe(true);
  expect((await post(app.url + "/agents/v1/runs/claim", { run: "r3" })).status).toBe(400);
  expect((await post(app.url + "/agents/v1/runs/claim", { run: "r3", attempt: "0.0", owner: "a" }, {})).status).toBe(401);
});

it("was am Lauf steht, zählt: fertig oder woanders in Arbeit wird nicht vergeben", async () => {
  app = await startApp({ db: ":memory:", scheduleEvery: false });
  const agents = new AgentStore(app.sync.store);
  const run = (status: "queued" | "running" | "done", extra = {}) => agents.createRun({ kind: "subagent", status, agentID: MAIN_AGENT_ID, title: "x", instructions: "x", ...extra }).id;
  const ask = async (id: string, owner = "b", attempt = "0.0") => (await post(app!.url + "/agents/v1/runs/claim", { run: id, attempt, owner })).body?.granted;
  const lease = { owner: "a", until: fromMs(Date.now()) + 100 };
  const done = run("done");
  expect(await ask(done)).toBe(false);
  expect(await ask(done, "b", "1.0")).toBe(true);
  expect(await ask(run("running", { lease }))).toBe(false);
  expect(await ask(run("running", { lease }), "a")).toBe(true);
  expect(await ask(run("running", { lease: { ...lease, until: 1 } }))).toBe(true);
  expect(await ask(run("queued"))).toBe(true);
});
