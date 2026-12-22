// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme Runde 2 (22. 12. 2026): Eine Routine mit eigener Zielseite hängt dort ohne Rückfrage an. Alles andere
// bleibt, wie es war: außerhalb der Schreibziele nur nach einzelner Freigabe.
import { AgentStore, ScriptedEngine, WorkspaceTools } from "@based/brain";
import { createPage, plainText, trashPages } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { startApp } from "./helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

const text = (store: import("@based/core").WorkspaceStore, page: string) =>
  store.children("b:" + page).map((id) => plainText(store.blocks.get(id)?.text ?? [])).join("\n");

for (const mode of ["askEdits", "free"] as const) {
  it(`a routine appends to its result page without asking (${mode}), and nowhere else`, async () => {
    let target = "", other = "";
    const app = await startApp({ scheduleEvery: 60000, agentEngine: store => ({ policy, runID }) => new ScriptedEngine({
      label: "local/fixture", policy, tools: new WorkspaceTools(store).host(runID),
      script: [
        { tool: "append_markdown", input: { id: target, markdown: "## 22 December\nTwo meetings today." } },
        { tool: "append_markdown", input: { id: other, markdown: "Should not land" } },
        { text: "Briefing written." },
      ],
    }) });
    apps.push(app);
    const store = app.sync.store, agents = new AgentStore(store);
    agents.saveMain(a => { a.permissions.mode = mode; });
    other = createPage(store, { title: "Private" });
    const schedule = agents.createSchedule("Morning briefing", "daily 07:00", "Prepare my briefing.", { target: { newPage: "Morning briefing" } });
    target = schedule.data.targetPageID!;
    expect(store.blocks.get(target)?.type).toBe("page");
    const run = agents.fireRoutine(schedule.id, { kind: "manual" })!;
    expect(run.data.instructions).toContain(`page with id ${target}`);
    // Die zweite Seite ist kein Ziel: mit „Ask before edits“ wird gefragt, im freien Modus abgelehnt.
    await vi.waitFor(() => expect(["needsYou", "done"]).toContain(agents.run(run.id)?.data.status));
    expect(text(store, target)).toContain("Two meetings today.");
    expect(text(store, other)).toBe("");
    if (mode === "askEdits") expect(agents.run(run.id)?.data.approval?.arguments).toMatchObject({ id: other });
    else expect(agents.run(run.id)?.data.status).toBe("done");
  });
}

it("the result page only counts while it is an ordinary page of this routine", async () => {
  const app = await startApp({ scheduleEvery: false });
  apps.push(app);
  const store = app.sync.store, agents = new AgentStore(store);
  const page = createPage(store, { title: "Briefing" });
  const withTarget = agents.createSchedule("A", "daily 07:00", "Do", { target: { pageID: page } });
  const without = agents.createSchedule("B", "daily 07:00", "Do");
  const a = agents.fireRoutine(withTarget.id, { kind: "manual" })!, b = agents.fireRoutine(without.id, { kind: "manual" })!;
  for (const r of [a, b]) expect(agents.claimRun(r.id, "server:test")).toBe(true);
  const tools = new WorkspaceTools(store);
  expect((await tools.host(b.id).call("append_markdown", { id: page, markdown: "No" })).isError).toBe(true);
  expect((await tools.host(a.id).call("create_page", { title: "No" })).isError).toBe(true);
  expect((await tools.host(a.id).call("append_markdown", { id: page, markdown: "Yes" })).isError).toBe(false);
  // Kein Werkzeug setzt die Zielseite; ändern kann sie nur der Mensch über updateSchedule.
  expect(() => agents.updateSchedule(without.id, { target: { pageID: "missing" } })).toThrow("existing page");
  agents.updateSchedule(withTarget.id, { target: null });
  expect(agents.schedules().find(s => s.id === withTarget.id)?.data.targetPageID).toBeUndefined();
  expect((await tools.host(a.id).call("append_markdown", { id: page, markdown: "No more" })).isError).toBe(true);
  agents.updateSchedule(withTarget.id, { target: { pageID: page } });
  trashPages(store, [page]);
  expect((await tools.host(a.id).call("append_markdown", { id: page, markdown: "Trashed" })).isError).toBe(true);
});
