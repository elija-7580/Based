// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// An active project uses this thread in both mobile WebViews. Use the actual answer button and separate
// SQLite files. The planner and transport run from fixtures. No provider or native shell is involved.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentStore, localBackend, ScriptedEngine, TaskRunner } from "@based/brain";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it, vi } from "vitest";
import { FakeServer } from "../../../../packages/sync/test/fake-server.js";
import { RequestEntry } from "../chat/RequestEntry.js";
import { projectThread } from "../chat/projectThread.js";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";

function open(dir: string, node: string, server: FakeServer, planner: ScriptedEngine) {
  const db = openNodeDatabase(join(dir, node + ".sqlite"));
  const { store, persistence } = openWorkspace(db, { node, propertyRecords: server.store.propertyRecords });
  const sync = new SyncClient(store, persistence, { baseURL: "https://based.test", token: server.token, fetch: server.fetch });
  const agents = new AgentStore(store);
  const runner = new TaskRunner({ backend: localBackend(agents), engine: () => planner, today: () => "2026-12-31", online: () => !server.offline });
  const client = { getState: () => ({ agents: agents.snapshot() }) } as unknown as StoreClient;
  return {
    agents, runner, sync: () => sync.syncOnce(),
    show(projectID: string, act: (id: string, action: () => Promise<unknown>) => void) {
      const [entry] = projectThread(agents.snapshot(), projectID);
      return mountView(<RequestEntry entry={entry!} client={client} runner={runner} writable disabled={false}
        busy={false} projectName={() => "Atlas"} act={act} onNavigate={vi.fn()} />);
    },
    close() { runner.stop(); sync.stop(); db.close(); },
  };
}

it("resumes the original project after an offline mobile answer, double tap and restart", async () => {
  // node:sqlite returns Node byte arrays, from a different realm than jsdom's own Uint8Array.
  vi.stubGlobal("Uint8Array", new TextEncoder().encode().constructor);
  const server = new FakeServer(), dir = mkdtempSync(join(tmpdir(), "based-handoff-"));
  const ask = { type: "ask", question: "Which day for the review?", options: ["Tuesday", "Friday"], reason: "Missing date", confidence: 1 };
  const answer = { type: "answer", text: "Review set for Friday.", reason: "Day chosen", confidence: 1 };
  const planner = new ScriptedEngine({ script: (_, turn) => [{ text: JSON.stringify({ summary: "Review date", actions: [turn ? answer : ask] }) }] });
  // Answering resumes a run already in progress. Simulate failure of the phone's model connection too.
  const mobile = new ScriptedEngine({ script: [{ fail: "offline" }] });
  const mac = open(dir, "mac", server, planner);
  let phone = open(dir, "phone", server, mobile);
  try {
    const project = mac.agents.createProject("Atlas");
    const other = mac.agents.createProject("Atlas");
    const { id } = await mac.runner.submit("Schedule the review", { projectID: project.id });
    await mac.runner.idle();
    const before = mac.agents.task(id).data;
    expect(before.state).toBe("question");
    expect(before.runID).toBeTruthy();
    await mac.sync();
    await phone.sync();
    server.offline = true;
    await expect(phone.sync()).rejects.toThrow(/offline/);
    const action = vi.fn((_id: string, perform: () => Promise<unknown>) => perform());
    const view = phone.show(project.id, action);
    try {
      expect(view.host.textContent).toContain(ask.question);
      view.press("Friday");
      view.press("Friday");
      expect(action).toHaveBeenCalledTimes(1);
      await action.mock.results[0]!.value;
      await phone.runner.idle();
    } finally { view.close(); }
    expect(mac.agents.task(id).data.state).toBe("question");
    phone.close();
    phone = open(dir, "phone", server, mobile);
    expect(planner.requests).toHaveLength(1);
    expect(phone.agents.task(id).data).toMatchObject({ answers: ["Friday"], waiting: "offline" });
    server.offline = false;
    await phone.sync();
    await mac.sync();
    expect(mac.agents.task(id).data.answers).toEqual(["Friday"]);
    await mac.runner.resume();
    await mac.runner.idle();
    expect(planner.requests).toHaveLength(2);
    expect(planner.requests[1]!.prompt).toContain("Friday");
    await mac.sync();
    await phone.sync();
    for (const device of [mac, phone]) {
      const snap = device.agents.snapshot();
      expect(projectThread(snap, other.id)).toEqual([]);
      expect(projectThread(snap, project.id)).toMatchObject([{ needsYou: false, request: {
        id, data: { runID: before.runID, state: "done", answers: ["Friday"], answer: answer.text },
      } }]);
      const result = device.show(project.id, vi.fn());
      try {
        expect(result.host.textContent).toContain(answer.text);
        expect(result.maybeButton("Friday")).toBeUndefined();
      } finally { result.close(); }
    }
  } finally {
    vi.unstubAllGlobals();
    mac.close();
    phone.close();
    server.persistence.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
