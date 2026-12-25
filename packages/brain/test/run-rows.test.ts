// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Läufe als Zeilen der Datenbank „Runs“ (Elija 24.12.2026): Zeile je Lauf, Ergebnis als Inhalt der Seite.
import { addRow, addTemplate, createPage, ensureWorkspaceRuns, setDefaultTemplate, deleteForever, isRunsDatabase, trashPages, WORKSPACE_RUNS_BLOCK_ID, MemoryPersistence, plainText, RUN_ROW_PROPERTIES as P, runRowStatusOption, valueCase, WORKSPACE_RUNS_DATABASE_ID, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, ChatStore, fromMs, linkObjects, RoutineWatcher, RunRows, runAnswer, runOfRow, runRowID, runRowResultID, TaskRowAgents } from "../src/index.js";
import { dueItems } from "../src/home/due.js";

function setup(node = "t", allowed?: () => boolean) {
  let t = fromMs(Date.UTC(2026, 11, 24, 8));
  const store = new WorkspaceStore({ node, persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store);
  const errors: unknown[] = [];
  const rows = new RunRows(store, agents, { onError: (e) => errors.push(e), ...(allowed ? { allowed } : {}) });
  const tasks = new TaskRowAgents(store, agents, { remoteDelayMs: () => 0, onError: (e) => errors.push(e) });
  store.observe((c) => { rows.noteChange(c); tasks.noteChange(c); });
  return { store, agents, rows, errors };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const status = (store: WorkspaceStore, rowID: string) => valueCase(store.blocks.get(rowID)!.values?.[P.status])?.[1];
const pageText = (store: WorkspaceStore, rowID: string) => store.children("b:" + rowID).map((id) => plainText(store.blocks.get(id)!.text));

describe("Läufe als Datenbank", () => {
  it("ein neuer Lauf legt die Datenbank und seine Zeile an; aus dem Agenten-Feld entsteht kein weiterer Lauf", async () => {
    const { store, agents, errors } = setup();
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Compare three calendar APIs");
    await tick();
    await tick();
    const db = store.databases.get(WORKSPACE_RUNS_DATABASE_ID)!;
    expect(isRunsDatabase(store.blocks.get(db.blockID))).toBe(true);
    const row = store.blocks.get(runRowID(run.id))!;
    expect(row.parent).toBe("d:" + WORKSPACE_RUNS_DATABASE_ID);
    expect(plainText(row.text)).toBe("Compare three calendar APIs");
    expect(runOfRow(row)).toBe(run.id);
    expect(status(store, row.id)).toBe(runRowStatusOption("queued"));
    expect(valueCase(row.values?.[P.agent])).toEqual(["person", ["agent:" + a.id]]);
    expect(agents.runs()).toHaveLength(1);
    // „Started“ ist keine Fälligkeit: ein offener Lauf steht nicht als fällige Aufgabe auf Home oder im Eingang
    expect(dueItems(store, 0, Date.now() + 86_400_000)).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("fertig: Stand, Dauer und Kosten in der Zeile; die ganze Antwort aus dem Transkript als formatierter Inhalt, einmal", async () => {
    const { store, agents, rows } = setup();
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Compare three calendar APIs");
    const chats = new ChatStore(store);
    const chat = chats.create({ title: "Agent run" });
    chats.save(chat.id, 0, [
      { type: "text", text: "I am checking the docs first." },
      { type: "toolUse", id: "c1", name: "search", input: {} },
      { type: "toolResult", id: "c1", output: "ok", isError: false },
      { type: "text", text: "## Comparison\n\n- **A** is the cheapest\n- **B** has the best docs" },
    ]);
    agents.updateRun(run.id, { status: "running", chatID: chat.id });
    await tick();
    expect(status(store, runRowID(run.id))).toBe(runRowStatusOption("running"));
    expect(pageText(store, runRowID(run.id))).toEqual([]);
    agents.updateRun(run.id, { status: "done", result: "I am checking the docs first.\n\n## Comparison", });
    await tick();
    const row = store.blocks.get(runRowID(run.id))!;
    expect(status(store, row.id)).toBe(runRowStatusOption("done"));
    expect(valueCase(row.values?.[P.minutes])?.[0]).toBe("number");
    const kids = store.children("b:" + row.id).map((id) => store.blocks.get(id)!);
    expect(kids.map((b) => b.type)).toEqual(["heading2", "bulletedList", "bulletedList"]);
    expect(pageText(store, row.id)).toEqual(["Comparison", "A is the cheapest", "B has the best docs"]);
    rows.sync(run.id);
    agents.updateRun(run.id, { model: "test" });
    await tick();
    expect(store.children("b:" + row.id)).toHaveLength(3);
  });

  it("gescheitert: der Grund steht in „Summary“, nicht in der Seite; der zweite Versuch schreibt sein Ergebnis", async () => {
    const { store, agents } = setup();
    const run = agents.assign({ agentID: agents.createAgent({ name: "Writer", role: "writes" }).id }, "Draft the note");
    agents.updateRun(run.id, { status: "failed", result: "The mail account is not connected." });
    await tick();
    expect(pageText(store, runRowID(run.id))).toEqual([]);
    expect(valueCase(store.blocks.get(runRowID(run.id))!.values?.[P.summary])).toEqual(["text", "The mail account is not connected."]);
    agents.updateRun(run.id, { retry: true, status: "running", result: "" });
    agents.updateRun(run.id, { status: "done", result: "The note is ready." });
    await tick();
    expect(pageText(store, runRowID(run.id))).toEqual(["The note is ready."]);
  });

  it("eine Zeile im Papierkorb bleibt dort; Läufe von vorher bekommen beim Nachtragen eine Zeile, jede einmal", async () => {
    const { store, agents } = setup();
    const a = agents.createAgent({ name: "Writer", role: "writes" });
    const first = agents.assign({ agentID: a.id }, "First");
    await tick();
    trashPages(store, [runRowID(first.id)]);
    agents.updateRun(first.id, { status: "done", result: "Done." });
    await tick();
    expect(store.blocks.get(runRowID(first.id))!.trashedAt).toBeDefined();
    expect(status(store, runRowID(first.id))).toBe(runRowStatusOption("queued"));

    // Läufe aus der Zeit vor der Datenbank: angelegt, bevor jemand zusieht
    let t = fromMs(Date.UTC(2026, 11, 24, 8));
    const old = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
    const before = new AgentStore(old);
    const run = before.assign({ agentID: before.createAgent({ name: "Writer", role: "writes" }).id }, "Old run");
    const late = new RunRows(old, before);
    expect(old.blocks.has(runRowID(run.id))).toBe(false);
    expect(late.backfill()).toBe(1);
    expect(late.backfill()).toBe(0);
    expect(plainText(old.blocks.get(runRowID(run.id))!.text)).toBe("Old run");
  });

  it("linkObjects: eine nackte Seitenadresse wird ein Link ohne Titel", async () => {
    const { store, agents } = setup();
    const a = agents.createAgent({ name: "Writer", role: "writes" });
    const run = agents.assign({ agentID: a.id }, "Briefing for Monday");
    await tick();
    const id = runRowID(run.id);
    expect(linkObjects(store, "I created the page **Briefing** (`based://page/" + id.toUpperCase() + "`).")).toBe(`I created the page **Briefing** ([Open page](based://page/${id})).`);
    expect(linkObjects(store, `See [the page](based://page/${id}).`)).toBe(`See [Open page](based://page/${id}).`);
    expect(linkObjects(store, "based://page/00000000-0000-4000-8000-00000000dead")).toBe("[Open page](based://page/00000000-0000-4000-8000-00000000dead)");
  });

  it("Zeilen der Läufe lösen keine Routine aus („a row is created“, „a row changes“ von jedem)", async () => {
    const { store, agents } = setup();
    const watcher = new RoutineWatcher(store, () => agents.schedules(), { settleCreatedMs: 0, settleChangedMs: 0 });
    store.observe((c) => watcher.note(c));
    agents.createSchedule("Any new row", "", "x", { trigger: { kind: "event", event: "row.created", by: "anyone" } });
    agents.createSchedule("Any row change", "", "x", { trigger: { kind: "event", event: "row.changed", by: "anyone" } });
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Compare three calendar APIs");
    await tick();
    await tick();
    expect(store.blocks.get(runRowID(run.id))).toBeDefined();
    agents.updateRun(run.id, { status: "done", result: "Done." });
    await tick();
    await tick();
    watcher.prime();
    expect(watcher.due(Date.now() + 3_600_000)).toEqual([]);
  });

  it("ein bearbeitetes Ergebnis kommt nicht doppelt zurück, auch wenn seine erste Zeile gelöscht ist", async () => {
    const { store, agents } = setup();
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Compare three calendar APIs");
    agents.updateRun(run.id, { status: "done", result: "First line\n\nSecond line" });
    await tick();
    const row = runRowID(run.id);
    expect(pageText(store, row)).toEqual(["First line", "Second line"]);
    expect(store.blocks.get(row)!.props?.runResult).toBe(0);
    store.deleteBlocks([runRowResultID(run.id, 0)]);
    agents.updateRun(run.id, { model: "other" });
    await tick();
    expect(pageText(store, row)).toEqual(["Second line"]);
  });

  it("endgültig gelöscht bleibt gelöscht: die Zeile bei backfill, die Datenbank bei der nächsten Änderung am Lauf", async () => {
    const { store, agents, rows } = setup();
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Compare three calendar APIs");
    await tick();
    const row = runRowID(run.id);
    trashPages(store, [row]);
    expect(rows.backfill()).toBe(0);
    deleteForever(store, [row]);
    expect(rows.backfill()).toBe(0);
    agents.updateRun(run.id, { status: "done", result: "Done." });
    await tick();
    expect(store.blocks.has(row)).toBe(false);
    // ein neuer Lauf bekommt weiter seine Zeile
    const next = agents.assign({ agentID: a.id }, "Second task");
    await tick();
    expect(store.blocks.has(runRowID(next.id))).toBe(true);
    // die ganze Datenbank endgültig gelöscht: kein Lauf legt sie wieder an
    trashPages(store, [WORKSPACE_RUNS_BLOCK_ID]);
    deleteForever(store, [WORKSPACE_RUNS_BLOCK_ID]);
    agents.assign({ agentID: a.id }, "Third task");
    agents.updateRun(next.id, { model: "other" });
    await tick();
    expect(store.blocks.has(WORKSPACE_RUNS_BLOCK_ID)).toBe(false);
  });

  it("eine genannte Seite steht als Erwähnung im Ergebnis, ihr Titel nirgends im gespeicherten Inhalt", async () => {
    const { store, agents } = setup();
    const page = createPage(store, { title: "Secret salary plan" })!;
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Write it down");
    agents.updateRun(run.id, { status: "done", result: "See `based://page/" + page + "` and [Secret salary plan](based://page/" + page + ")." });
    await tick();
    const blocks = store.children("b:" + runRowID(run.id)).map((id) => store.blocks.get(id)!);
    expect(JSON.stringify(blocks)).toContain(page);
    expect(JSON.stringify(blocks)).not.toContain("salary");
  });

  it("zwei Geräte ohne Verbindung schreiben dasselbe Ergebnis: nach dem Abgleich steht es einmal da", async () => {
    const one = setup(), two = setup("t2");
    const a = one.agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = one.agents.assign({ agentID: a.id }, "Compare");
    one.agents.updateRun(run.id, { status: "done", result: "# Result\n\n- one\n  - nested\n- two\n\nLast line" });
    // Gerät zwei kennt den Lauf, aber noch keine Zeile, und trägt sie selbst nach
    two.store.applyRemote(one.store.allRecords().filter((r) => r.kind === "block" && (r.data.id === run.id || r.data.id === a.id)));
    expect(two.rows.backfill()).toBe(1);
    await tick();
    const ids = (s: WorkspaceStore) => { const out: string[] = []; const walk = (p: string) => { for (const id of s.children(p)) { out.push(id); walk("b:" + id); } }; walk("b:" + runRowID(run.id)); return out; };
    expect(ids(one.store)).toHaveLength(5);
    expect(ids(two.store)).toEqual(ids(one.store));
    one.store.applyRemote(two.store.allRecords());
    expect(ids(one.store)).toHaveLength(5);
  });

  it("kennt der Server „Runs“ noch nicht, entstehen keine Zeilen; danach werden sie nachgetragen", async () => {
    let known = false;
    const { store, agents, rows } = setup("t", () => known);
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Compare");
    await tick();
    expect(rows.backfill()).toBe(0);
    expect(store.blocks.has(runRowID(run.id))).toBe(false);
    known = true;
    expect(rows.backfill()).toBe(1);
    expect(store.blocks.has(runRowID(run.id))).toBe(true);
  });

  it("die Standardvorlage der Datenbank gilt für Läufe nicht: keine Unterseite je Lauf", async () => {
    const { store, agents } = setup();
    ensureWorkspaceRuns(store);
    const tpl = addTemplate(store, WORKSPACE_RUNS_DATABASE_ID, "Template")!;
    createPage(store, { title: "Nested", parent: "b:" + tpl });
    setDefaultTemplate(store, WORKSPACE_RUNS_DATABASE_ID, tpl);
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Compare");
    await tick();
    expect(store.blocks.has(runRowID(run.id))).toBe(true);
    expect(store.children("b:" + runRowID(run.id))).toEqual([]);
  });

  it("eine Zeile, die beim Absturz stehen blieb, wird beim Öffnen nachgezogen; eine Kopie steuert den Lauf nicht", async () => {
    const { store, agents, rows } = setup();
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Compare");
    await tick();
    const row = runRowID(run.id);
    const off = agents.updateRun;
    const quiet = rows.noteChange.bind(rows);
    rows.noteChange = () => undefined;
    off.call(agents, run.id, { status: "done", result: "Done." });
    rows.noteChange = quiet;
    expect(status(store, row)).not.toBe(runRowStatusOption("done"));
    expect(rows.backfill()).toBe(1);
    expect(status(store, row)).toBe(runRowStatusOption("done"));
    expect(pageText(store, row)).toEqual(["Done."]);
    expect(rows.backfill()).toBe(0);
    const copy = addRow(store, WORKSPACE_RUNS_DATABASE_ID, { title: "Copy" })!;
    store.transact("Copy", (tx) => tx.update(copy, (b) => { b.props = { ...store.blocks.get(row)!.props }; }));
    expect(runOfRow(store.blocks.get(row))).toBe(run.id);
    expect(runOfRow(store.blocks.get(copy))).toBeUndefined();
  });

  it("runAnswer: ging das Gespräch weiter, zählt der Durchgang mit dem Ergebnis des Laufs", () => {
    const talk = [{ type: "userMessage", text: "go" }, { type: "text", text: "The full answer.\n\nWith more." }, { type: "userMessage", text: "remember?" }, { type: "text", text: "Saved." }] as never;
    expect(runAnswer(talk, "The full answer.")).toBe("The full answer.\n\nWith more.");
    expect(runAnswer(talk, "Something else")).toBe("");
  });

  it("runAnswer: Text nach dem letzten Werkzeug; ohne Werkzeug aller Text", () => {
    expect(runAnswer([{ type: "text", text: "a" }, { type: "text", text: "b" }])).toBe("a\n\nb");
    expect(runAnswer([{ type: "text", text: "a" }, { type: "toolResult", id: "x", output: "", isError: false }])).toBe("a");
  });
});
