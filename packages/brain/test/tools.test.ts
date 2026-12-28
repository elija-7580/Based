// BSD-159 / BSD-74: Werkzeuge gegen einen In-Memory-Store – lesen, schreiben, atomar (ein Undo-Schritt, alles oder
// nichts), Formatierung bleibt beim Ersetzen.
import { describe, expect, it } from "vitest";
import { addOption, addProperty, appendTranscript, createMeeting, type Block, createDatabase, createPage, keyOf, makeBlock, plainText, restorePages, rowsOf, trashPages, type WorkspaceStore } from "@based/core";
import { AgentBrain, AgentStore, WorkspaceTools } from "../src/index.js";
import { MAIN_AGENT_ID } from "../src/agents/records.js";
import { PEOPLE_DB_ID, PEOPLE_BLOCK_ID, ensureSpace } from "../src/crm/index.js";
import { memoryStore } from "./helpers.js";

function setup() {
  const store = memoryStore();
  const tools = new WorkspaceTools(store);
  const call = (name: string, input: Record<string, unknown> = {}) => tools.callSync(name, input as never);
  const ok = (name: string, input: Record<string, unknown> = {}) => {
    const r = call(name, input);
    expect(r.isError, r.text).toBe(false);
    return r.text;
  };
  const idIn = (text: string) => /\(id: ([^)]+)\)/.exec(text)![1]!;
  return { store, tools, call, ok, idIn };
}

/** Zustand aller Blöcke ohne Stempel/Zeiten (zum Vergleich „nichts geändert“). */
const snapshot = (store: WorkspaceStore) => JSON.stringify([...store.blocks.values()].map((b) => ({ ...b, stamp: undefined, updatedAt: undefined })).sort((a, b) => (a.id < b.id ? -1 : 1)));

const dbIn = (text: string) => /Created database (\S+)/.exec(text)![1]!;
const viewIn = (text: string) => /Created view ([^.\s]+)/.exec(text)![1]!;
const body = (store: WorkspaceStore, page: string) => store.children("b:" + page).map((id) => store.blocks.get(id)!);

describe("BSD-522: Werkzeuge schreiben als Agent", () => {
  it("create_page → Herkunft ai und Agent-Autor; Lesen ändert nichts; der Store schreibt danach wieder als Nutzer", () => {
    const { store, ok, idIn } = setup();
    const id = idIn(ok("create_page", { markdown: "# From the tools\n\nFirst line" }));
    expect(store.blocks.get(id)?.origin).toBe("ai");
    const author = store.blocks.get(id)?.author;
    expect(author).toMatch(/^a-/);
    expect(store.workspace.authors?.[author!]?.name).toBe("Based agent");
    ok("read_page", { page_id: id });
    expect(store.actor).toBeUndefined();
    const mine = createPage(store, { title: "Mine" });
    expect(store.blocks.get(mine)?.origin).toBeUndefined();
  });

  it("eigener Autor (Option) und der am Store eingetragene (MCP) gehen vor", () => {
    const store = memoryStore();
    const named = new WorkspaceTools(store, { actor: { kind: "agent", name: "Planner", model: "m1" } });
    const a = /\(id: ([^)]+)\)/.exec(named.callSync("create_page", { title: "A" } as never).text)![1]!;
    expect(store.workspace.authors?.[store.blocks.get(a)!.author!]).toEqual({ kind: "agent", name: "Planner", model: "m1" });
    const plain = new WorkspaceTools(store);
    const b = store.withActor({ kind: "agent", name: "claude-code" }, () => /\(id: ([^)]+)\)/.exec(plain.callSync("create_page", { title: "B" } as never).text)![1]!);
    expect(store.workspace.authors?.[store.blocks.get(b)!.author!]?.name).toBe("claude-code");
  });
});

describe("WorkspaceTools – Seiten", () => {
  it("create_page aus Markdown, read_page, list_pages, search", () => {
    const { store, ok, idIn } = setup();
    const created = ok("create_page", { markdown: "# Lisbon trip\n\nFlights are **booked**.\n\n- Pack sunscreen\n- Book the tram tour" });
    expect(created).toMatch(/^Created page “Lisbon trip” \(id: /);
    const id = idIn(created);
    expect(plainText(store.blocks.get(id)!.text)).toBe("Lisbon trip");
    expect(body(store, id).map((b) => b.type)).toEqual(["text", "bulletedList", "bulletedList"]);
    expect(body(store, id)[0]!.text).toEqual([{ t: "Flights are " }, { t: "booked", m: { b: true } }, { t: "." }]);
    const md = ok("read_page", { page_id: id });
    expect(md).toContain("Flights are **booked**.");
    expect(md).toContain("- Pack sunscreen");
    const sub = idIn(ok("create_page", { title: "Day 1", markdown: "Alfama walk", parent_id: id }));
    expect(ok("list_pages")).toBe(`- Lisbon trip (id: ${id})`);
    expect(ok("list_pages", { parent_id: id })).toBe(`- Day 1 (id: ${sub})`);
    expect(ok("search", { query: "sunscreen" })).toContain(`- Lisbon trip (id: ${id})`);
    expect(ok("search", { query: "zzzz-nothing" })).toBe("No matches.");
  });

  it("jedes Schreib-Werkzeug ist genau ein Undo-Schritt", () => {
    const { store, ok, idIn } = setup();
    const before = snapshot(store);
    const id = idIn(ok("create_page", { title: "Plan", markdown: "one\n\ntwo\n\nthree" }));
    expect(store.blocks.size).toBe(4);
    store.undo();
    expect(snapshot(store), "Seite samt Inhalt mit einem Undo weg").toBe(before);
    store.redo();
    expect(body(store, id)).toHaveLength(3);

    const afterCreate = snapshot(store);
    ok("append_markdown", { page_id: id, markdown: "four\n\n- five\n    - nested" });
    expect(body(store, id)).toHaveLength(5);
    store.undo();
    expect(snapshot(store)).toBe(afterCreate);

    ok("replace_page_content", { page_id: id, markdown: "## Fresh\n\nNew text" });
    expect(body(store, id).map((b) => plainText(b.text))).toEqual(["Fresh", "New text"]);
    store.undo();
    expect(snapshot(store), "Löschen + Einfügen sind EIN Schritt: nie eine leere Seite dazwischen").toBe(afterCreate);
    expect(body(store, id).map((b) => plainText(b.text))).toEqual(["one", "two", "three"]);
  });

  it("replace_page_content: eine Transaktion (ein Change, kein leerer Zwischenstand), Unterseiten bleiben", () => {
    const { store, ok, idIn } = setup();
    const id = idIn(ok("create_page", { title: "Doc", markdown: "old a\n\nold b" }));
    const sub = createPage(store, { parent: id, title: "Child" });
    const changes: number[] = [];
    const off = store.observe((c) => {
      changes.push(c.keys.length);
      expect(body(store, id).filter((b) => b.type !== "page").length, "Beobachter sehen nie die leere Seite").toBeGreaterThan(0);
    });
    ok("replace_page_content", { page_id: id, markdown: "new" });
    off();
    expect(changes).toHaveLength(1);
    expect(store.blocks.has(sub)).toBe(true);
    expect(body(store, id).map((b) => plainText(b.text)).sort()).toEqual(["Child", "new"]);
  });

  it("find_replace erhält Fett, Kursiv, Links und Erwähnungen", () => {
    const { store, ok, idIn, call } = setup();
    const other = idIn(ok("create_page", { title: "Roadmap" }));
    const id = idIn(ok("create_page", { title: "Notes", markdown: `Ship the **big plan** by [Friday](https://example.com/cal), see [Roadmap](based://page/${other}).\n\nFriday is *also* the demo.` }));
    const [first, second] = body(store, id);
    const mention = (first!.text as { mention?: unknown }[]).find((r) => r.mention !== undefined);
    expect(mention).toBeDefined();
    const before = snapshot(store);

    expect(ok("find_replace", { page_id: id, find: "Friday", replace: "Monday", all: true })).toBe("Replaced 2 occurrences in “Notes”");
    const [a, b] = body(store, id);
    expect(a!.id).toBe(first!.id);
    expect(a!.text).toEqual([
      { t: "Ship the " }, { t: "big plan", m: { b: true } }, { t: " by " }, { t: "Monday", m: { link: "https://example.com/cal" } }, { t: ", see " }, mention, { t: "." },
    ]);
    expect(b!.text).toEqual([{ t: "Monday is " }, { t: "also", m: { i: true } }, { t: " the demo." }]);
    expect(b!.id).toBe(second!.id);
    store.undo();
    expect(snapshot(store), "alle Blöcke in einem Undo-Schritt zurück").toBe(before);

    // ohne `all`: nur der erste Treffer
    ok("find_replace", { page_id: id, find: "Friday", replace: "Monday" });
    expect(plainText(body(store, id)[1]!.text)).toBe("Friday is also the demo.");
    // nicht gefunden: Fehler, nichts geändert
    const now = snapshot(store);
    const miss = call("find_replace", { page_id: id, find: "Sunday", replace: "x" });
    expect(miss).toEqual({ text: "“Sunday” was not found in “Notes”. Nothing was changed.", isError: true });
    expect(snapshot(store)).toBe(now);
  });

  it("update_page: Titel und Icon in einem Schritt", () => {
    const { store, ok, idIn } = setup();
    const id = idIn(ok("create_page", { title: "Old" }));
    ok("update_page", { page_id: id, title: "New", icon: "🧭" });
    expect(store.blocks.get(id)).toMatchObject({ text: "New", props: { icon: "🧭" } });
    store.undo();
    expect(store.blocks.get(id)).toMatchObject({ text: "Old" });
    expect(store.blocks.get(id)!.props?.icon).toBeUndefined();
  });

  it("Fehler schreiben nichts: unbekannte Seite, Papierkorb, fehlende Argumente, unbekanntes Werkzeug", () => {
    const { store, ok, idIn, call } = setup();
    const id = idIn(ok("create_page", { title: "Gone", markdown: "x" }));
    trashPages(store, [id]);
    const before = snapshot(store);
    const undoable = store.canUndo;
    expect(call("append_markdown", { page_id: id, markdown: "y" })).toEqual({ text: `Page ${id} is in the Trash (restore_page brings it back)`, isError: true });
    expect(call("append_markdown", { page_id: "nope", markdown: "y" })).toEqual({ text: "No page with id nope", isError: true });
    expect(call("create_page", { title: "Child", parent_id: "nope" }).isError).toBe(true);
    expect(call("find_replace", { page_id: id }).isError).toBe(true);
    expect(call("update_page", { page_id: id }).isError).toBe(true);
    expect(call("launch_rocket", {})).toEqual({ text: "Unknown tool launch_rocket", isError: true });
    expect(call("read_page", "not an object" as never).text).toBe("Missing argument id.");
    expect(snapshot(store)).toBe(before);
    expect(store.canUndo).toBe(undoable);
    // lesen geht auch im Papierkorb, mit Hinweis
    expect(ok("read_page", { page_id: id })).toMatch(/^\(in the Trash\)/);
  });

  it("alles oder nichts: scheitert ein Schreiben mittendrin, bleibt der Store unverändert", () => {
    const { store, ok, idIn, call } = setup();
    const id = idIn(ok("create_page", { title: "Doc", markdown: "keep me\n\nand me" }));
    // ein Toggle mit einer Unterseite darin: replace_page_content bricht ab, nachdem es schon Blöcke entfernt hat
    const toggle = body(store, id)[1]!;
    store.transact("nest", (tx) => tx.update(toggle.id, (x) => { x.type = "toggle"; }));
    const nested = createPage(store, { parent: toggle.id, title: "Nested page" });
    const before = snapshot(store);
    const r = call("replace_page_content", { page_id: id, markdown: "replacement" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("sub-pages nested inside its blocks");
    expect(snapshot(store), "der schon entfernte erste Block ist zurück").toBe(before);
    expect(store.blocks.has(nested)).toBe(true);
    expect(store.record(keyOf("block", body(store, id)[0]!.id))).toBeDefined();
  });

  it("schreibgeschützter Store: Schreib-Werkzeuge melden den Fehler, Lesen geht", () => {
    const { store, ok, idIn, call } = setup();
    const id = idIn(ok("create_page", { title: "Doc" }));
    store.writeFailure = { message: "disk full", since: 0, rejected: 0 };
    expect(call("append_markdown", { page_id: id, markdown: "x" })).toEqual({ text: "The workspace is read-only right now (saving failed). Nothing was changed.", isError: true });
    expect(call("read_page", { page_id: id }).isError).toBe(false);
  });

  it("Schreib-Werkzeuge sind als solche markiert (für „Ask before edits“)", () => {
    const { tools } = setup();
    const write = tools.specs.map((s) => s.name).filter((n) => tools.isWrite(n));
    expect([...write].sort()).toEqual([
      "add_log", "add_row", "add_rows", "app_create", "app_delete", "app_edit", "append_markdown", "ask_main_agent", "assign_task", "call_follow_up", "cancel_plan", "capture_idea", "create_database", "create_page", "create_plan", "create_project", "create_run", "create_schedule", "create_teamspace", "create_view", "crm_bulk", "crm_deal", "crm_link", "crm_merge", "crm_note", "crm_pipeline", "crm_save", "delete_forever", "delete_teamspace", "delete_view",
      "draw_board", "drive_add_file", "drive_create_folder", "drive_delete_forever", "drive_move", "drive_rename", "drive_restore", "drive_star", "drive_trash", "duplicate_page", "edit_blocks", "empty_trash", "find_replace", "move_page", "remember", "replace_page_content", "resolve_inbox", "resolve_notifications", "restore_page", "restore_project", "retry_run", "save_skill", "set_favorite", "settle_suggestion", "start_plan", "stop_run", "trash_page", "trash_project", "undo_last",
      "update_database", "update_meeting", "update_page", "update_plan", "update_project", "update_project_status", "update_row", "update_rows", "update_schedule", "update_teamspace", "update_view", "update_workspace",
      "workspace_calendar_create_event", "workspace_calendar_delete_event", "workspace_calendar_update_event",
    ]);
    expect(tools.specs.map((s) => s.name).filter((n) => !tools.isWrite(n)).sort()).toEqual([
      "about_me", "add_suggestion", "app_get", "apps_list", "backlinks", "based_guide", "crm_get", "crm_search", "crm_summary", "database_schema", "delegate_task", "drive_list", "due", "get_capture", "get_project", "get_run", "get_workspace", "inbox", "list_connections", "list_databases", "list_files", "list_meetings", "list_pages", "list_plans", "list_projects", "list_runs", "list_schedules", "list_skills", "list_suggestions", "list_team", "list_trash", "list_views", "load_skill", "notify_user", "open_link", "overview", "person_context", "query_database", "read_blocks", "read_board", "read_meeting", "read_page", "read_plan", "read_skill_file", "recall", "related", "search", "start_background_task", "update_run", "use_decision", "workspace_calendar_find", "workspace_calendar_free",
    ]);
    // was etwas verwerfen kann, ist als solches markiert
    expect(tools.specs.map((s) => s.name).filter((n) => tools.isDestructive(n)).sort()).toEqual(["app_delete", "delete_forever", "delete_teamspace", "delete_view", "drive_delete_forever", "empty_trash", "replace_page_content", "trash_page", "trash_project", "update_database", "update_schedule", "workspace_calendar_delete_event"]);
    // die kurze Liste: Kern plus die zwei Zugänge; sie zählen nicht zu den Werkzeugen der Schicht
    expect(tools.compact.map((d) => d.spec.name)).toEqual(["based_guide", "search", "read_page", "list_pages", "create_page", "append_markdown", "update_page", "read_blocks", "edit_blocks", "list_databases", "database_schema", "query_database", "add_row", "update_row", "recall", "remember", "undo_last", "open_link", "more_tools", "run_tool"]);
    expect(tools.isWrite("more_tools")).toBe(false);
    expect(tools.callSync("run_tool", { name: "search", args: { query: "x" } } as never).isError, "run_tool packt nur der Host aus").toBe(true);
    expect(tools.isWrite("unknown"), "Unbekanntes gilt als Schreiben").toBe(true);
    for (const s of tools.specs) expect(s.inputSchema).toMatchObject({ type: "object" });
  });
});

describe("WorkspaceTools – Datenbanken", () => {
  function withDatabase() {
    const s = setup();
    const page = createPage(s.store, { title: "Projects" });
    const db = createDatabase(s.store, { parent: "b:" + page, title: "Tasks", sampleRows: 0 }).databaseID;
    const status = addProperty(s.store, db, "Stage", "select")!;
    addOption(s.store, db, status, "Todo");
    addOption(s.store, db, status, "Done");
    addProperty(s.store, db, "Points", "number");
    addProperty(s.store, db, "Urgent", "checkbox");
    addProperty(s.store, db, "Due", "date");
    return { ...s, db };
  }

  it("agents can star a native CRM database and embed its live rows in another page", () => {
    const { store, ok, call } = setup();
    ensureSpace(store);
    const page = createPage(store, { title: "Notes" });
    expect(ok("list_databases")).toContain(PEOPLE_DB_ID);
    ok("set_favorite", { id: PEOPLE_DB_ID, favorite: true });
    expect(store.workspace.favorites).toContain(PEOPLE_BLOCK_ID);
    const view = viewIn(ok("create_view", { database_id: PEOPLE_DB_ID, type: "table", name: "Friends", parent_id: page }));
    const linked = store.views.get(view)!;
    expect(linked).toMatchObject({ name: "Friends", databaseID: PEOPLE_DB_ID });
    expect(store.blocks.get(linked.blockID)?.parent).toBe("b:" + page);
    expect(linked.blockID).not.toBe(PEOPLE_BLOCK_ID);
    expect(call("create_view", { database_id: PEOPLE_DB_ID, type: "table", parent_id: "invalid" }).isError).toBe(true);
  });

  it("sets, finds and resets a custom library type without creating a CRM source", () => {
    const { ok, call } = setup();
    const database_id = dbIn(ok("create_database", { title: "Pflanzen", properties: { Erde: "text" } }));
    ok("update_database", { database_id, library_type: { name: "Pflanze", color: "green" } });
    expect(ok("list_databases")).toContain("type: Pflanze (green)");
    expect(call("update_database", { database_id, library_type: { name: "Bad", color: "invalid" } }).isError).toBe(true);
    ok("update_database", { database_id, library_type: "auto" });
    expect(ok("list_databases")).not.toContain("type: Pflanze");
  });

  it("previews and configures a live relation through the same schema tools for non-CRM data", () => {
    const { ok, call } = setup();
    const database_id = dbIn(ok("create_database", { title: "Plants", properties: { Soil: "text" } }));
    const target_database_id = dbIn(ok("create_database", { title: "Soils" }));
    ok("add_row", { database_id: target_database_id, title: "Clay" });
    ok("add_row", { database_id, title: "Basil", values: { Soil: " clay " } });
    const match_rows = { relation: "Substrate", source: "Soil", target_database_id, target: "Name" };
    expect(ok("query_database", { id: database_id, preview_match: match_rows })).toContain("1 matched");
    expect(ok("database_schema", { id: database_id })).not.toContain("Substrate");
    ok("update_database", { database_id, match_rows });
    expect(ok("database_schema", { id: database_id })).toContain("auto-match Soil → Name");
    expect(ok("query_database", { id: database_id })).toContain("Substrate: Clay");
    expect(call("update_database", { database_id, match_rows: { ...match_rows, target: "Missing" } }).isError).toBe(true);
    ok("update_database", { database_id, match_rows: { relation: "Substrate", remove: true } });
    expect(ok("query_database", { id: database_id })).not.toContain("Substrate: Clay");
    expect(ok("database_schema", { id: database_id })).toContain("Substrate");
  });

  it("list_databases zeigt Schema und Optionen", () => {
    const { ok, db } = withDatabase();
    const text = ok("list_databases");
    expect(text).toContain(`- Tasks (id: ${db}) — 0 rows — `);
    expect(text).toContain("Stage: select [Todo, Done]");
    expect(text).toContain("Points: number");
  });

  it("add_row setzt Properties über Namen; query_database liest sie als Text", () => {
    const { store, ok, db, idIn } = withDatabase();
    const row = idIn(ok("add_row", { database_id: db, title: "Write tests", properties: { Stage: "Todo", Points: "5", Urgent: "true", Due: "2026-11-12" } }));
    expect(rowsOf(store, db).map((r) => r.id)).toEqual([row]);
    const line = ok("query_database", { database_id: db });
    expect(line).toContain(`- Write tests (id: ${row}) — `);
    expect(line).toContain("Stage: Todo");
    expect(line).toContain("Points: 5");
    store.undo();
    expect(rowsOf(store, db), "Zeile mit allen Werten ist ein Undo-Schritt").toEqual([]);
  });

  it("update_row ändert Titel und Werte in einem Schritt; leerer String leert", () => {
    const { store, ok, db, idIn } = withDatabase();
    const row = idIn(ok("add_row", { database_id: db, title: "A", properties: { Stage: "Todo", Points: "3" } }));
    const before = JSON.stringify(store.blocks.get(row)!.values);
    ok("update_row", { row_id: row, title: "B", properties: { stage: "Done", Points: "" } });
    expect(plainText(store.blocks.get(row)!.text)).toBe("B");
    const line = ok("query_database", { database_id: db });
    expect(line).toContain("Stage: Done");
    expect(line).not.toContain("Points");
    store.undo();
    expect(plainText(store.blocks.get(row)!.text)).toBe("A");
    expect(JSON.stringify(store.blocks.get(row)!.values)).toBe(before);
  });

  it("ungültige Werte: Fehler mit Hinweis, es wird nichts geschrieben (auch keine halbe Zeile)", () => {
    const { store, call, db, ok, idIn } = withDatabase();
    const before = snapshot(store);
    // eine Auswahl, die es noch nicht gibt, wird angelegt (wie beim Tippen in der Zelle) – ein Status nicht
    expect(call("add_row", { database_id: db, title: "X", properties: { Nope: "1" } }).text).toContain("No property “Nope”. Properties: ");
    expect(call("add_row", { database_id: db, title: "X", properties: { Points: "many" } }).isError).toBe(true);
    expect(call("add_row", { database_id: "missing" }).isError).toBe(true);
    expect(snapshot(store)).toBe(before);
    const row = idIn(ok("add_row", { database_id: db, title: "Y", properties: { Points: "1" } }));
    const after = snapshot(store);
    expect(call("update_row", { row_id: row, title: "Z", properties: { Stage: "Later", Points: "many" } }).isError).toBe(true);
    expect(snapshot(store), "gültige Teile werden nicht vorab geschrieben").toBe(after);
    expect(call("update_row", { row_id: "nope", title: "Z" }).isError).toBe(true);
  });

  it("query_database: Ansicht (Filter, Spalten, Fußzeile), eigene Filter, Spaltenauswahl", () => {
    const { ok, call, db } = withDatabase();
    ok("add_rows", { id: db, rows: [
      { title: "A", values: { Stage: "Todo", Points: "3" } },
      { title: "B", values: { Stage: "Done", Points: "5" } },
      { title: "C", values: { Stage: "Done", Points: "8", Urgent: "Yes" } },
    ] });
    ok("create_view", { database_id: db, type: "table", name: "Done", filters: [{ property: "Stage", value: "Done" }], sorts: [{ property: "Points", direction: "descending" }], properties: ["Name", "Points"], calculations: { Points: "sum" } });
    const text = ok("query_database", { id: db, view: "done" });
    const lines = text.split("\n").map((l) => l.replace(/ \(id: [^)]+\)/, ""));
    expect(lines).toEqual(["- C — Points: 8", "- B — Points: 5", "Calculations: Points sum: 13"]);
    expect(ok("query_database", { id: db, filters: [{ property: "Points", op: "greater", value: 4 }], properties: ["Stage"] }).split("\n").map((l) => l.replace(/ \(id: [^)]+\)/, ""))).toEqual(["- B — Stage: Done", "- C — Stage: Done"]);
    expect(ok("query_database", { id: db, view: "Done", filters: [{ property: "Urgent", value: true }] })).toContain("- C (id: ");
    expect(call("query_database", { id: db, view: "Nope" }).text).toContain("No view “Nope” in this database. Views: ");
    expect(ok("list_views", { database_id: db })).toContain("shows: Name, Points; calculations: Points sum");
  });

  it("add_rows / update_rows: alles oder nichts, ein Undo-Schritt", () => {
    const { store, ok, call, db, idIn } = withDatabase();
    const before = snapshot(store);
    expect(call("add_rows", { id: db, rows: [{ title: "ok", values: { Points: "1" } }, { title: "bad", values: { Points: "x" } }] }).isError).toBe(true);
    expect(snapshot(store)).toBe(before);
    const text = ok("add_rows", { id: db, rows: [{ title: "One" }, { title: "Two", values: { Points: "2" } }] });
    expect(text).toContain("Added 2 rows to “Tasks”:");
    const ids = [...text.matchAll(/\(id: ([^)]+)\)/g)].map((m) => m[1]!);
    expect(rowsOf(store, db).map((r) => r.id)).toEqual(ids);
    const mid = snapshot(store);
    expect(call("update_rows", { rows: [{ id: ids[0], values: { Points: "9" } }, { id: ids[1], values: { Points: "no" } }] }).isError).toBe(true);
    expect(snapshot(store)).toBe(mid);
    ok("update_rows", { rows: [{ id: ids[0], title: "Uno", values: { Points: "9" } }, { id: ids[1], values: { Stage: "Done" } }] });
    expect(ok("query_database", { id: db })).toContain("- Uno (id: " + ids[0] + ") — Points: 9");
    store.undo();
    expect(snapshot(store)).toBe(mid);
    store.undo();
    expect(snapshot(store)).toBe(before);
    void idIn;
  });

  it("Relation, Person, Dateien und Ort lassen sich als Text setzen", () => {
    const { store, ok, call, db, idIn } = withDatabase();
    const other = dbIn(ok("create_database", { title: "People", properties: { Role: "text" } }));
    const ada = idIn(ok("add_row", { id: other, title: "Ada" }));
    ok("add_row", { id: other, title: "Bob" });
    ok("update_database", { database_id: db, relations: { Owner: other }, two_way: { Owner: "Tasks" }, add_properties: { Who: "person", Docs: "files", Where: "place" } });
    const row = idIn(ok("add_row", { id: db, title: "T", values: { Owner: "ada, Bob", Who: "Elija", Docs: "https://example.com/a%20b.pdf", Where: "Krems" } }));
    const line = ok("query_database", { id: db });
    expect(line).toContain("Owner: Ada, Bob");
    expect(line).toContain("Who: Elija");
    expect(line).toContain("a b.pdf");
    expect(line).toContain("Where: Krems");
    expect(ok("query_database", { id: other }), "Gegenseite der Relation ist gefüllt").toContain(`- Ada (id: ${ada}) — Tasks: T`);
    const before = snapshot(store);
    expect(call("update_row", { id: row, values: { Owner: "Nobody" } }).text).toContain("No row “Nobody” in “People”");
    expect(call("update_row", { id: row, values: { Docs: "notes.txt" } }).isError).toBe(true);
    expect(snapshot(store)).toBe(before);
    ok("update_row", { id: row, values: { Owner: ada } });
    expect(ok("query_database", { id: db, properties: ["Owner"] })).toMatch(/— Owner: Ada$/);
    expect(ok("query_database", { id: other, search: "Bob" }), "Gegenseite wird mitgeführt").not.toContain("Tasks: T");
  });

  it("update_database: Formel, Rollup, Formate, Optionen, Vorlagen, Sperre", () => {
    const { store, ok, call, db, idIn } = withDatabase();
    const other = dbIn(ok("create_database", { title: "Sprints" }));
    ok("update_database", { database_id: other, relations: { Tasks: db }, rollups: { Total: { relation: "Tasks", property: "Points", function: "sum" } } });
    ok("add_rows", { id: db, rows: [{ title: "A", values: { Points: "3" } }, { title: "B", values: { Points: "4" } }] });
    ok("add_row", { id: other, title: "S1", values: { Tasks: "A, B" } });
    expect(ok("query_database", { id: other })).toContain("Total: 7");

    ok("update_database", { database_id: db, formulas: { Double: 'prop("Points") * 2' }, number_formats: { Points: "euro" }, descriptions: { Points: "Story points" } });
    expect(ok("query_database", { id: db, properties: ["Double"] })).toContain("Double: 6");
    expect(ok("database_schema", { id: db })).toContain("Story points");
    const before = snapshot(store);
    expect(call("update_database", { database_id: db, formulas: { Bad: "prop(" }, title: "Never" }).text).toContain("Formula for “Bad”");
    expect(call("update_database", { database_id: db, number_formats: { Points: "bitcoin" } }).text).toContain("Number format must be one of: ");
    expect(call("update_database", { database_id: db, update_options: { Stage: { Nope: { name: "x" } } } }).text).toContain("No option “Nope” in Stage. Options: Todo, Done");
    expect(snapshot(store) + JSON.stringify([...store.databases.values()].map((d) => d.title))).toBe(before + JSON.stringify([...store.databases.values()].map((d) => d.title)));

    ok("update_database", { database_id: db, update_options: { Stage: { Todo: { name: "Open", color: "red" } } }, add_options: { Stage: ["Later"] }, option_order: { Stage: ["Later", "Done"] } });
    const stage = store.databases.get(db)!.properties.find((p) => p.name === "Stage")!;
    expect(stage.options!.map((o) => o.name)).toEqual(["Later", "Done", "Open"]);
    expect(stage.options!.find((o) => o.name === "Open")!.color).toBe("red");
    ok("update_database", { database_id: db, update_options: { Stage: { Later: { delete: true } } } });
    expect(store.databases.get(db)!.properties.find((p) => p.name === "Stage")!.options!.map((o) => o.name)).toEqual(["Done", "Open"]);

    const tpl = ok("update_database", { database_id: db, add_templates: ["Bug"], locked: true });
    expect(tpl).toContain("templates: Bug (id: ");
    expect(store.databases.get(db)!.locked).toBe(true);
    ok("update_database", { database_id: db, default_template: "bug" });
    ok("update_row", { id: idIn(tpl), values: { Stage: "Open" } });
    const made = idIn(ok("add_row", { id: db, title: "From template" }));
    expect(ok("query_database", { id: db, search: "From template" })).toContain(`- From template (id: ${made}) — Stage: Open`);
    expect(ok("query_database", { id: db }), "Vorlagen sind keine Zeilen").not.toContain("- Bug (id:");
    ok("update_database", { database_id: db, default_template: "", delete_templates: ["Bug"] });
    expect(store.databases.get(db)!.defaultTemplateID).toBeUndefined();
  });

  it("update_view: Anzeige, Diagramm, Dashboard – unbekannte Werte nennen die erlaubten", () => {
    const { store, ok, call, db } = withDatabase();
    const id = viewIn(ok("create_view", { database_id: db, type: "chart", name: "By stage", chart: { kind: "donut", x: "Stage", y: "Points", aggregate: "sum", caption: "Points per stage" } }));
    const v = () => store.views.get(id)!;
    expect(v().chart).toMatchObject({ kind: "donut", aggregate: "sum", caption: "Points per stage" });
    expect(ok("list_views", { database_id: db })).toContain("chart: donut x=Stage y=Points sum");
    expect(call("update_view", { view_id: id, chart: { kind: "radar" } }).text).toContain("chart.kind must be one of: ");
    expect(call("update_view", { view_id: id, calculations: { Urgent: "sum" } }).text).toContain("Calculation for “Urgent” must be one of: ");
    ok("update_view", { view_id: id, type: "calendar", date_property: "Due", wrap: true, open_in: "centerPeek", card_size: "large", card_preview: "pageCover", properties: ["Points", "Name"] });
    expect(v()).toMatchObject({ type: "calendar", wrapCells: true, openIn: "centerPeek", cardSize: "large" });
    expect(v().properties!.filter((p) => p.visible).length).toBe(2);
    store.undo();
    expect(v().type, "eine Änderung, ein Undo-Schritt").toBe("chart");
    const dash = viewIn(ok("create_view", { database_id: db, type: "dashboard", name: "Overview", add_widgets: ["chart", "table"] }));
    const widgets = () => [...store.views.values()].filter((x) => x.widgetOf === dash).length;
    const n = widgets();
    ok("update_view", { view_id: dash, add_widgets: ["list"] });
    expect(widgets()).toBe(n + 1);
    expect(call("update_view", { view_id: dash, add_widgets: ["pivot"] }).text).toContain("Widget must be one of: ");
  });

  it("Listen sind gepaged", () => {
    const { ok, db } = withDatabase();
    for (let i = 0; i < 5; i++) ok("add_row", { database_id: db, title: "Row " + i });
    const text = ok("query_database", { database_id: db, limit: 2, offset: 1 });
    expect(text.split("\n").map((l) => l.replace(/ \(id: [^)]+\)/, ""))).toEqual(["- Row 1", "- Row 2", "… 2 more (offset: 3)"]);
  });
});

describe("Endgültig löschen: immer erst ein Mensch (Rückfrage in der Inbox)", () => {
  it("delete_forever löscht nicht, sondern fragt; erst die Zustimmung in Based führt aus", () => {
    const { store, tools, ok, call } = setup();
    const page = createPage(store, { title: "Old plan" });
    expect(call("delete_forever", { ids: [page] }).text, "nur aus dem Papierkorb").toContain("is not in the Trash");
    expect(ok("inbox"), "ungültiges erreicht den Menschen nicht").toBe("Nothing needs you right now.");
    trashPages(store, [page]);
    const text = ok("delete_forever", { ids: [page] });
    expect(text).toContain("Nothing was changed yet");
    expect(store.blocks.has(page), "noch da").toBe(true);
    expect(ok("inbox")).toContain("Delete forever: “Old plan”");
    const id = /request ([^)\s]+)\)/.exec(text)![1]!;
    expect(ok("delete_forever", { ids: [page] }), "nicht doppelt fragen").toContain("Already asked");
    // Ein Agent kann seine eigene Rückfrage nicht beantworten – auch nicht mit der allow-Regel.
    const main = new AgentStore(store);
    main.saveMain((d) => { d.permissions = { ...d.permissions, rules: "allow based.resolve_inbox" }; });
    const r = call("resolve_inbox", { run_id: id, decision: "allow" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("Only the user can answer this request");
    expect(store.blocks.has(page)).toBe(true);
    // Der Mensch stimmt zu (Knopf in Based → resolveRequest).
    expect(tools.resolveRequest(id, true).text).toContain("Deleted for good: “Old plan”");
    expect(store.blocks.has(page)).toBe(false);
    expect(ok("get_run", { run_id: id })).toContain("Deleted for good");
    expect(tools.resolveRequest(id, true).isError, "nur einmal").toBe(true);
  });

  it("empty_trash: Ablehnen ändert nichts; was sich seit der Frage geändert hat, scheitert beim Ausführen sauber", () => {
    const { store, tools, ok } = setup();
    const a = createPage(store, { title: "A" });
    trashPages(store, [a]);
    const text = ok("empty_trash");
    expect(text).toContain("Empty the Trash (1 page)");
    const id = /request ([^)\s]+)\)/.exec(text)![1]!;
    expect(tools.resolveRequest(id, false).text).toBe("Declined.");
    expect(store.blocks.has(a)).toBe(true);
    expect(ok("inbox")).toBe("Nothing needs you right now.");
    const req = /request ([^)\s]+)\)/.exec(ok("delete_forever", { ids: [a] }))![1]!;
    restorePages(store, [a]); // der Mensch holt die Seite zurück, bevor er die Frage sieht
    const out = tools.resolveRequest(req, true);
    expect(out.text).toContain("is not in the Trash");
    expect(store.blocks.has(a)).toBe(true);
    expect(ok("get_run", { run_id: req })).toContain("[Failed]");
  });
});

describe("Meetings, Verlauf, Projekte, Zeitpläne, Fälliges", () => {
  it("list_meetings, read_meeting (Übersicht und Transkript), update_meeting", () => {
    const { store, ok, call } = setup();
    const page = createPage(store, { title: "Weekly" });
    const ctxPage = createPage(store, { title: "Roadmap" });
    const m = createMeeting(store, { parent: "b:" + page, title: "Sync with Ada" });
    appendTranscript(store, m, [{ id: "s1", s: 0, e: 2, t: "Hello there.", sp: "me" }, { id: "s2", s: 3, e: 5, t: "Hi, ready?", sp: "others" }]);
    expect(ok("list_meetings")).toContain(`- Sync with Ada (id: ${m}) — `);
    expect(ok("list_meetings")).toContain("on “Weekly”");
    // nach Inhalt finden: Titel oder Transkript, mit der Stelle
    expect(ok("list_meetings", { query: "ready" })).toMatch(/Sync with Ada[^\n]*\n {2}0:03 Hi, ready\?/);
    expect(ok("list_meetings", { query: "ada sync" })).toContain("Sync with Ada");
    expect(ok("list_meetings", { query: "budget" })).toBe("No meeting mentions “budget”.");
    ok("update_meeting", { id: m, title: "Sync", summary: "## Decisions\n- Ship on Friday", speakers: { others: "Ada" }, add_context: [ctxPage] });
    const text = ok("read_meeting", { id: m });
    expect(text).toContain("# Sync (id: ");
    expect(text).toContain("Ship on Friday");
    expect(text).toContain("Context: page “Roadmap”");
    expect(text).toMatch(/## Notes \(section id: [^)]+\)/);
    const tr = ok("read_meeting", { id: m, part: "transcript" });
    expect(tr).toContain("Me: Hello there.");
    expect(tr).toContain("Ada: Hi, ready?");
    expect(call("update_meeting", { id: m, speakers: { Nobody: "X" } }).text).toContain("No speaker “Nobody”");
    expect(call("read_meeting", { id: page }).isError).toBe(true);
  });

  it("page_history, read_version, restore_version laufen über den Verlauf des Hosts; ohne Host gibt es sie nicht", () => {
    const store = memoryStore();
    expect(new WorkspaceTools(store).specs.some((s) => s.name === "page_history")).toBe(false);
    const page = createPage(store, { title: "Doc" });
    const old: Block[] = [structuredClone(store.blocks.get(page)!), { id: "X1", type: "paragraph", parent: "b:" + page, sk: "a", text: "old line", createdAt: 0, updatedAt: 0 }];
    let restored = 0;
    const tools = new WorkspaceTools(store, { history: () => ({
      list: () => ({ versions: [{ id: 7, pageID: page, at: 1_800_000_000, manifest: "m", title: "Doc", blockCount: 1, wordCount: 2, reason: "edit" }] }),
      content: (_p, v) => { if (v !== 7) throw new Error("This version no longer exists."); return { blocks: old, missing: [] }; },
      restore: () => { restored++; return { restored: 1, removed: 0, copied: 0, trashed: 0 }; },
    }) });
    const run = (n: string, i: Record<string, unknown>) => tools.callSync(n, i as never);
    expect(run("page_history", { id: page }).text).toContain("- version 7 · 2027-01-15 08:00 UTC · edit · 1 blocks, 2 words");
    expect(run("read_version", { id: page, version: 7 }).text).toBe("paragraph: old line");
    expect(run("read_version", { id: page, version: 8 }).text).toBe("This version no longer exists.");
    expect(run("restore_version", { id: page, version: 7 }).text).toContain("Restored “Doc” to version 7: 1 blocks back");
    expect(restored).toBe(1);
    expect(tools.isDestructive("restore_version")).toBe(true);
  });

  it("€0 ist eine harte Obergrenze. Nur clear_budget entfernt das Projektlimit.", () => {
    const { store, ok, call } = setup();
    const agents = new AgentStore(store);
    const p = agents.createProject("Launch");
    agents.updateProject(p.id, { budgetEUR: 10 });
    const limit = () => agents.projects().find((x) => x.id === p.id)!.data.budgetEUR;
    ok("update_project", { project: p.id, budget_eur: 0 });
    expect(limit()).toBe(0);
    expect(call("update_project", { project: p.id, budget_eur: -1 }).isError).toBe(true);
    expect(call("update_project", { project: p.id, budget_eur: 10, clear_budget: true }).isError).toBe(true);
    expect(limit()).toBe(0);
    ok("update_project", { project: p.id, clear_budget: true });
    expect(limit()).toBeUndefined();
  });

  it("resolve_inbox erteilt keine geschützten oder serverseitigen Freigaben", () => {
    const { store, call } = setup();
    const agents = new AgentStore(store);
    agents.saveMain((d) => { d.permissions = { mode: "free", rules: "allow based.*" }; });
    for (const { projectID, ...tool } of [{ name: "create_page", projectID: "project-a" }, { name: "update_project" }, { name: "mail_send" }, { name: "calendar_delete_event" }, { name: "create_page", server: "id-1" }]) {
      const approval = { ...tool, callID: "c", arguments: {} };
      const run = agents.createRun({ kind: "subagent", agentID: MAIN_AGENT_ID, title: "Change", status: "needsYou", approval, ...(projectID ? { projectID } : {}) });
      expect(call("resolve_inbox", { run_id: run.id, decision: "allow" }).text).toContain("Only the user");
      expect(agents.run(run.id)?.data).toMatchObject({ status: "needsYou", approval });
    }
  });

  it("update_project, list_schedules/update_schedule, due, list_connections", () => {
    const { store, ok, call } = setup();
    const agents = new AgentStore(store);
    const p = agents.createProject("Launch", { goal: "Ship v1" });
    expect(ok("update_project", { project: "launch", goal: "Ship v2", status: "paused", budget_eur: 20 })).toContain("Updated project “Launch”: goal, status, budgetEUR");
    expect(agents.projects().find((x) => x.id === p.id)!.data).toMatchObject({ goal: "Ship v2", status: "paused", budgetEUR: 20 });
    expect(call("update_project", { project: "launch", status: "frozen" }).isError).toBe(true);
    expect(ok("list_schedules")).toBe("No schedules.");
    expect(call("update_schedule", { id: "nope", enabled: false }).text).toContain("No schedule nope");
    expect(ok("list_connections")).toBe("No connections.");
    expect(ok("due")).toBe("Nothing due in that range.");
  });

  it("BSD-591: create_schedule legt einen Zeitplan des Hauptagenten an; list/update sehen ihn", () => {
    const { store, ok, call, idIn } = setup();
    const agents = new AgentStore(store);
    const p = agents.createProject("Launch");
    const text = ok("create_schedule", { name: "Morning brief", when: "weekdays 08:30", prompt: "Summarize what is due today", project: "launch" });
    expect(text).toMatch(/^Scheduled “Morning brief” · weekdays 08:30 \(id: [^)]+\) · on · next \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
    const id = idIn(text);
    const s = agents.schedules().find((x) => x.id === id)!;
    expect(s.name).toBe("Morning brief");
    expect(s.data).toMatchObject({ v: 1, when: "weekdays 08:30", prompt: "Summarize what is due today", agentID: MAIN_AGENT_ID, enabled: true, projectID: p.id });
    expect(s.data.taskID).toBeUndefined();
    expect(s.data.nextAt).toBeGreaterThan(0);
    expect(ok("list_schedules")).toContain(`weekdays 08:30 — Summarize what is due today (id: ${id}) · on · next `);
    expect(ok("update_schedule", { id, enabled: false })).toBe("Updated the schedule: enabled");
    // ohne Namen: erste Zeile des Auftrags; ausgeschaltet anlegen
    const off = idIn(ok("create_schedule", { when: "daily 18:00", prompt: "File the inbox\nthen stop", enabled: false }));
    expect(agents.schedules().find((x) => x.id === off)).toMatchObject({ name: "File the inbox", data: { enabled: false } });
    // Fehler: unlesbare Zeit (mit den Formen), unbekanntes Projekt, leerer Auftrag – nichts angelegt
    const n = agents.schedules().length;
    expect(call("create_schedule", { when: "every weekday at 9", prompt: "x" }).text).toMatch(/Can't read the time .* Use “daily 07:30”/);
    expect(call("create_schedule", { when: "daily 09:00", prompt: "x", project: "nope" }).text).toContain("No project “nope”");
    expect(call("create_schedule", { when: "daily 09:00", prompt: "" }).isError).toBe(true);
    expect(agents.schedules()).toHaveLength(n);
    expect(call("due", { from: "soon" }).text).toContain("from must be a date");
  });
});

describe("Undo des Menschen an einer Agenten-Aktion (Kennung im Ergebnis)", () => {
  it("jeder Schreibschritt bringt eine Kennung; undoByToken nimmt genau ihn zurück, auch wenn danach mehr kam", () => {
    const { store, tools, call } = setup();
    const a = call("create_page", { title: "First" });
    const b = call("create_page", { title: "Second" });
    expect(a.undo).toMatch(/^[a-z0-9]+:\d+$/);
    expect(call("search", { query: "First" }).undo, "Lesen hat keine").toBeUndefined();
    const titles = () => [...store.blocks.values()].filter((x) => x.type === "page" && x.trashedAt === undefined).map((x) => plainText(x.text)).sort();
    expect(titles()).toEqual(["First", "Second"]);
    expect(tools.undoByToken(a.undo!)).toEqual({ text: "Undone.", isError: false });
    expect(titles()).toEqual(["Second"]);
    expect(tools.undoByToken(a.undo!).text).toContain("already undone");
    expect(tools.undoByToken("other:" + b.undo!.split(":")[1]).text, "Kennung einer früheren Sitzung trifft keinen fremden Schritt").toContain("restarted since");
    expect(titles()).toEqual(["Second"]);
  });
});

describe("Skills und Formular", () => {
  it("save_skill fragt in der Inbox, außer Agenten arbeiten frei; read_skill_file; an/aus", () => {
    const { store, tools, ok, call } = setup();
    const asked = ok("save_skill", { name: "Weekly review", description: "Every Friday", body: "1. Read the week\n2. Summarise" });
    expect(asked).toContain("Asked the user in Based's inbox");
    expect(asked).toContain("Add the skill “Weekly review”");
    expect(ok("list_skills")).toBe("No skills yet.");
    const id = /request ([^)\s]+)\)/.exec(asked)![1]!;
    expect(tools.resolveRequest(id, true).text).toContain("Added the skill “Weekly review”");
    expect(ok("list_skills")).toContain("- Weekly review — Every Friday");
    new AgentStore(store).saveMain((d) => { d.permissions = { ...d.permissions, mode: "free" }; });
    expect(ok("save_skill", { name: "Weekly review", enabled: false })).toBe("Skill “Weekly review” is off.");
    expect(ok("list_skills")).toBe("No skills yet.");
    expect(ok("save_skill", { name: "Weekly review", body: "New steps", enabled: true })).toContain("Updated the skill");
    expect(ok("load_skill", { name: "Weekly review" })).toContain("New steps");
    expect(ok("read_skill_file", { name: "Weekly review" })).toBe("This skill has no extra files.");
    expect(call("save_skill", { name: "Nope", enabled: true }).text).toContain("No skill named “Nope”");
  });

  it("update_view { form }: Titel und Pflichtfragen der Formular-Ansicht", () => {
    const { store, ok, call } = setup();
    const page = createPage(store, { title: "P" });
    const db = createDatabase(store, { parent: "b:" + page, title: "Signups", sampleRows: 0 }).databaseID;
    addProperty(store, db, "Email", "email");
    const view = viewIn(ok("create_view", { database_id: db, type: "form", name: "Sign up", properties: ["Name", "Email"], form: { title: "Join us", questions: { Email: { required: true, description: "We reply here" } } } }));
    const email = store.databases.get(db)!.properties.find((p) => p.name === "Email")!.id;
    expect((store.views.get(view) as unknown as { form: unknown }).form).toEqual({ title: "Join us", questions: { [email]: { required: true, description: "We reply here" } } });
    ok("update_view", { view_id: view, form: { questions: { Email: { required: false, description: "" } } } });
    expect((store.views.get(view) as unknown as { form: { questions: object } }).form.questions).toEqual({});
    expect(call("update_view", { view_id: view, form: { questions: { Nope: { required: true } } } }).isError).toBe(true);
  });
});

// docs/agent-parity.md: eine Werkzeug-Schicht – was für alle Werkzeuge gilt, steht einmal in WorkspaceTools.
describe("Agent-Parität: Regeln für alle Werkzeuge", () => {
  it("Argumente werden vor dem Lauf geprüft; die Meldung sagt, was richtig wäre", () => {
    const { store, call, ok, idIn } = setup();
    const id = idIn(ok("create_page", { title: "Doc" }));
    const before = snapshot(store);
    expect(call("append_markdown", { id, markdown: "x", colour: "red" }).text).toBe("Unknown argument colour. Arguments: id, markdown.");
    expect(call("append_markdown", { id, markdwon: "x" }).text).toBe("Unknown argument markdwon. Did you mean markdown? Arguments: id, markdown.");
    expect(call("append_markdown", { id }).text).toBe("Missing argument markdown.");
    expect(call("list_pages", { limit: "many" }).text).toBe("Argument limit must be a number.");
    expect(call("list_pages", { limit: 0 }).text).toBe("Argument limit must be at least 1.");
    expect(call("remember", { fact: "x", type: "Secret" }).text).toBe("Argument type must be one of: Decision, Profile, Preference, Work, People, Notes.");
    expect(call("remember", { fact: "x", type: "prefrence" }).text).toBe("Argument type must be one of: Decision, Profile, Preference, Work, People, Notes. Did you mean Preference?");
    expect(call("set_favorite", { id, favorite: "maybe" }).text).toBe("Argument favorite must be true or false.");
    expect(snapshot(store)).toBe(before);
    // Was Modelle gern falsch schreiben, wird angenommen: Zahl als Text, Wahrheitswert als Text, null = weggelassen
    expect(call("list_pages", { limit: "5", parent: null }).isError).toBe(false);
    expect(call("set_favorite", { id, favorite: "true" }).isError).toBe(false);
    expect(store.workspace.favorites).toContain(id);
  });

  it("frühere Argumentnamen gehen weiter (page_id, parent_id, database_id, row_id, properties)", () => {
    const { store, ok, idIn } = setup();
    const a = idIn(ok("create_page", { title: "A" }));
    const b = idIn(ok("create_page", { title: "B", parent_id: a }));
    expect(store.blocks.get(b)?.parent).toBe("b:" + a);
    expect(ok("read_page", { page_id: b })).toBe(ok("read_page", { id: b }));
    expect(ok("list_pages", { parent_id: a })).toBe(ok("list_pages", { parent: a }));
  });

  it("ein Werkzeug, das intern mehrere Schritte macht, ist trotzdem EIN Undo-Schritt und ein Change", () => {
    const { store, ok, idIn } = setup();
    const made = ok("create_database", { title: "Tasks", properties: { Stage: "select", Points: "number", Due: "date" } });
    const db = /Created database (\S+)/.exec(made)![1]!;
    const changes: string[] = [];
    const off = store.observe((c) => changes.push(c.name ?? ""));
    // neue Auswahl-Option + Zeile + drei Werte: im Kern fünf Transaktionen
    const row = idIn(ok("add_row", { id: db, values: { Name: "Ship", Stage: "Doing", Points: "3", Due: "2026-11-20" } }));
    off();
    expect(changes).toEqual(["Agent: add row"]);
    expect(ok("query_database", { id: db })).toBe(`- Ship (id: ${row}) — Stage: Doing; Points: 3; Due: 2026-11-20`);
    store.undo();
    expect(rowsOf(store, db)).toEqual([]);
    expect(store.databases.get(db)!.properties.find((p) => p.name === "Stage")!.options ?? [], "auch die neue Option ist wieder weg").toEqual([]);
    // create_database selbst (Datenbank, Ansicht, drei Properties) war auch einer
    store.undo();
    expect(store.databases.has(db)).toBe(false);
  });

  it("alles oder nichts über mehrere Schritte: scheitert der dritte, sind die ersten beiden nicht geschrieben", () => {
    const { store, ok, call } = setup();
    const db = /Created database (\S+)/.exec(ok("create_database", { title: "T", properties: { Points: "number" } }))![1]!;
    const before = snapshot(store);
    const dbBefore = JSON.stringify(store.databases.get(db));
    const r = call("add_row", { id: db, values: { Name: "X", Tag: "new" } });
    expect(r.isError).toBe(true);
    const u = call("update_database", { database_id: db, title: "Renamed", add_properties: { Stage: "select" }, delete_properties: ["Nope"] });
    expect(u.isError).toBe(true);
    expect(snapshot(store)).toBe(before);
    expect(JSON.stringify(store.databases.get(db))).toBe(dbBefore);
  });

  it("wirft ein Werkzeug, nachdem Kern-Funktionen schon geschrieben haben, ist nichts davon im Store (auch kein Undo-Schritt)", () => {
    const store = memoryStore();
    const tools = new WorkspaceTools(store, {
      extra: () => [{
        group: "pages", write: true,
        spec: { name: "half_done", description: "Writes two pages with core functions, then fails.", inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false } },
        run: () => {
          createPage(store, { title: "One" });
          createPage(store, { title: "Two" });
          throw new Error("third step failed");
        },
      }],
    });
    const changes: number[] = [];
    store.observe((c) => changes.push(c.keys.length));
    expect(tools.callSync("half_done", {})).toEqual({ text: "Tool half_done failed: third step failed", isError: true });
    expect(store.blocks.size).toBe(0);
    expect(store.canUndo).toBe(false);
    expect(changes, "kein Beobachter (Sync, Suche) hat den halben Stand gesehen").toEqual([]);
  });

  it("undo_last nimmt genau den letzten eigenen Aufruf zurück – auch wenn der Mensch danach weitergeschrieben hat", () => {
    const { store, ok, call, idIn } = setup();
    expect(call("undo_last").text).toBe("There is nothing of yours to undo here.");
    const id = idIn(ok("create_page", { title: "Doc", markdown: "keep" }));
    ok("append_markdown", { id, markdown: "agent line" });
    const mine = createPage(store, { title: "Typed by the user" });
    expect(ok("undo_last")).toBe("Undid append_markdown (1 record restored).");
    expect(body(store, id).map((b) => plainText(b.text))).toEqual(["keep"]);
    expect(store.blocks.has(mine), "die Seite des Nutzers bleibt").toBe(true);
    // nur der letzte Aufruf, nicht der davor
    expect(call("undo_last").isError).toBe(true);
    expect(store.blocks.has(id)).toBe(true);
    // hat der Mensch dieselbe Stelle inzwischen geändert, bleibt seine Fassung
    ok("update_page", { id, title: "From the agent" });
    store.transact("user", (tx) => tx.update(id, (x) => { x.text = "From the user"; }));
    expect(call("undo_last")).toEqual({ text: "Your last change (update_page) was not undone: everything it touched has been edited since.", isError: true });
    expect(plainText(store.blocks.get(id)!.text)).toBe("From the user");
  });

  it("undo_last gilt je Agent: keiner nimmt den Schritt eines anderen zurück", () => {
    const store = memoryStore();
    const tools = new WorkspaceTools(store);
    const as = (name: string) => ({ kind: "agent" as const, name });
    const a = /\(id: ([^)]+)\)/.exec(tools.callSync("create_page", { title: "By A" }, as("A")).text)![1]!;
    expect(tools.callSync("undo_last", {}, as("B")).isError).toBe(true);
    expect(store.blocks.has(a)).toBe(true);
    expect(tools.callSync("undo_last", {}, as("A")).isError).toBe(false);
    expect(store.blocks.has(a)).toBe(false);
  });

  it("Bereiche: ein Host bietet nur an, was er braucht; wartende Werkzeuge laufen über call()", async () => {
    const store = memoryStore();
    const few = new WorkspaceTools(store, { groups: ["pages"] });
    expect(few.specs.map((s) => s.name)).not.toContain("query_database");
    expect(few.callSync("query_database", { id: "x" })).toEqual({ text: "Unknown tool query_database", isError: true });
    const all = new WorkspaceTools(store);
    createPage(store, { title: "Zebra finch notes" });
    expect(all.callSync("recall", { query: "zebra" }).text).toContain("call()");
    const r = await all.call("recall", { query: "zebra finch" });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toContain("Zebra finch notes");
    all.dispose();
    few.dispose();
  });

  it("jedes Werkzeug hat Bereich, Beschreibung und ein geschlossenes Schema", () => {
    const { tools } = setup();
    expect(new Set(tools.all.map((d) => d.spec.name)).size).toBe(tools.all.length);
    for (const d of tools.all) {
      expect(d.spec.description.length, d.spec.name).toBeGreaterThan(20);
      expect(d.spec.inputSchema, d.spec.name).toMatchObject({ type: "object", additionalProperties: false });
      // jeder frühere Name zeigt auf ein Argument, das es gibt
      const props = Object.keys((d.spec.inputSchema as { properties: object }).properties);
      for (const now of Object.values(d.aliases ?? {})) expect(props, d.spec.name).toContain(now);
    }
  });
});

// Agent-Parität 4/7: was der Mensch im Seitenmenü, im Seitenkopf und in der Seitenleiste macht.
describe("Shell für Agenten: Seitenoptionen, Icon und Cover, Bereiche, Reihenfolge", () => {
  it("update_page: Titel, Phosphor-Icon, Cover, Schrift, Breite – ein Aufruf, ein Undo-Schritt", () => {
    const { store, ok, idIn } = setup();
    const id = idIn(ok("create_page", { title: "Trip" }));
    const before = snapshot(store);
    ok("update_page", { id, title: "Lisbon", icon: "phosphor:airplane-tilt:blue", cover: "gradient:3", cover_height: 1.5, cover_position: 0.2, font: "serif", small_text: true, full_width: true });
    expect(store.blocks.get(id)).toMatchObject({
      text: "Lisbon",
      props: { icon: "phosphor:airplane-tilt:blue", cover: { gradient: { _0: 3 } }, format: { font: "serif", smallText: true, fullWidth: true, coverHeight: 1.5, coverPosition: 0.2 } },
    });
    store.undo();
    expect(snapshot(store)).toBe(before);
    // einzeln: Farbe als Cover, Bild-Link als Icon, wieder entfernen
    ok("update_page", { id, cover: "blue", icon: "https://example.com/logo.png" });
    expect(store.blocks.get(id)!.props).toMatchObject({ cover: { color: { _0: "blue" } }, icon: { url: "https://example.com/logo.png" } });
    ok("update_page", { id, cover: "none", icon: "", font: "default" });
    expect(store.blocks.get(id)!.props).toBeUndefined();
  });

  it("update_page prüft erst alles: ein falscher Wert ändert nichts", () => {
    const { store, ok, call, idIn } = setup();
    const id = idIn(ok("create_page", { title: "Doc" }));
    const before = snapshot(store);
    expect(call("update_page", { id, title: "Changed", cover: "turquoise" }).text).toContain("cover takes gray, blue, pink, orange, default, gradient:0…11");
    expect(call("update_page", { id, title: "Changed", icon: "rocket" }).text).toContain("icon takes an emoji");
    expect(call("update_page", { id, icon: "phosphor:Not Valid" }).text).toContain("phosphor:<name>:<colour>");
    expect(call("update_page", { id, cover: "based-asset:" + "0".repeat(64) }).text).toContain("Unknown file");
    expect(call("update_page", { id, cover_height: 2 }).text).toBe("This page has no cover; set `cover` too.");
    expect(call("update_page", { id, font: "comic" }).text).toBe("Argument font must be one of: default, serif, mono.");
    expect(call("update_page", { id }).isError).toBe(true);
    expect(snapshot(store)).toBe(before);
  });

  it("eine gesperrte Seite lehnt Inhalt ändern ab – auf jedem Weg; entsperren geht nur ausdrücklich", () => {
    const { store, ok, call, idIn } = setup();
    const id = idIn(ok("create_page", { title: "Contract", markdown: "Signed text" }));
    ok("update_page", { id, locked: true });
    const before = snapshot(store);
    for (const [name, input] of [
      ["append_markdown", { id, markdown: "more" }], ["replace_page_content", { id, markdown: "new" }], ["find_replace", { id, find: "Signed", replace: "Draft" }], ["edit_blocks", { id, script: "text: more" }],
    ] as const) {
      const r = call(name, input);
      expect(r.isError, name).toBe(true);
      expect(r.text, name).toContain("“Contract” is locked");
    }
    expect(snapshot(store)).toBe(before);
    // lesen geht, Titel und Optionen auch
    expect(call("read_blocks", { id }).isError).toBe(false);
    ok("update_page", { id, locked: false });
    expect(call("append_markdown", { id, markdown: "more" }).isError).toBe(false);
  });

  it("Teamspaces und Workspace: anlegen, umbenennen, Seiten hinein, löschen (Seiten wandern nach Private)", () => {
    const { store, ok, call, idIn } = setup();
    const a = idIn(ok("create_page", { title: "Private note" }));
    const made = ok("create_teamspace", { name: "Company", icon: "🏢" });
    const ts = /teamspace id: ([^)]+)\)/.exec(made)![1]!;
    expect(call("create_teamspace", { name: "company" }).text).toContain("already exists");
    const wiki = idIn(ok("create_page", { title: "Wiki", section: "Company" }));
    expect(store.blocks.get(wiki)?.props?.teamspace).toBe(ts);
    ok("move_page", { id: a, section: ts });
    expect(ok("list_pages")).toBe(`- Wiki (id: ${wiki}) · in Company\n- Private note (id: ${a}) · in Company`);
    expect(ok("list_pages", { section: "private" })).toBe("(none)");
    ok("update_teamspace", { teamspace: "Company", name: "Acme" });
    ok("update_workspace", { name: "Elija's notes", icon: "📓" });
    expect(ok("get_workspace").split("\n").slice(0, 4)).toEqual(["Workspace “Elija's notes” 📓", "Sections:", "- Private — 0 pages", `- Acme 🏢 (teamspace id: ${ts}) — 2 pages`]);
    expect(call("move_page", { id: a, section: "Nope" }).text).toBe("No teamspace “Nope”. Sections: private, Acme.");
    expect(ok("delete_teamspace", { teamspace: "Acme" })).toBe("Deleted teamspace “Acme”; 2 pages moved to Private.");
    expect(store.blocks.get(wiki)?.props?.teamspace).toBeUndefined();
    expect(store.blocks.has(wiki)).toBe(true);
    store.undo();
    expect(store.blocks.get(wiki)?.props?.teamspace, "ein Undo holt den Teamspace mit seinen Seiten zurück").toBe(ts);
  });

  it("move_page: mehrere Seiten in einem Schritt, an eine genaue Stelle; create_page hinter eine Seite", () => {
    const { store, ok, call, idIn } = setup();
    const [a, b, c, d] = ["A", "B", "C", "D"].map((t) => idIn(ok("create_page", { title: t }))) as [string, string, string, string];
    const order = (parent = "w") => store.children(parent).map((id) => plainText(store.blocks.get(id)!.text));
    ok("move_page", { ids: [d, c], before: a });
    expect(order()).toEqual(["D", "C", "A", "B"]);
    expect(ok("move_page", { ids: [a, b], parent_id: d })).toBe("Moved 2 pages under “D”.");
    expect(order("b:" + d)).toEqual(["A", "B"]);
    ok("move_page", { id: b, before: a });
    expect(order("b:" + d)).toEqual(["B", "A"]);
    store.undo();
    store.undo();
    expect(order(), "jeder Aufruf war genau ein Schritt").toEqual(["D", "C", "A", "B"]);
    const e = idIn(ok("create_page", { title: "E", after: d }));
    expect(order()).toEqual(["D", "E", "C", "A", "B"]);
    expect(store.blocks.get(e)?.parent).toBe("w");
    expect(call("move_page", { id: d, after: d }).isError).toBe(true);
    expect(call("move_page", { id: d, parent_id: a, section: "private" }).text).toBe("Give parent_id or section, not both.");
    expect(call("move_page", {}).text).toBe("Give `id` or `ids`.");
  });

  it("create_page aus einer Startvorlage", () => {
    const { store, ok, call } = setup();
    const out = ok("create_page", { template: "tasks" });
    expect(out).toMatch(/^Created “.+” from the template tasks \(id: /);
    expect(store.databases.size).toBeGreaterThan(0);
    expect(call("create_page", { template: "tasks", title: "x" }).text).toContain("A template comes as it is");
    expect(call("create_page", { template: "recipes" }).text).toBe("Argument template must be one of: tasks, notes, journal, wiki.");
  });
});

// Agent-Parität 2/7: einzelne Blöcke lesen und ändern (die Logik ist im Kern getestet: core/test/editor-agent.test.ts).
describe("Seiten-Editor für Agenten: read_blocks, edit_blocks", () => {
  const handleOf = (outline: string, needle: string) => outline.split("\n").find((l) => l.includes(needle))!.trim().split(" ")[0]!;

  it("lesen mit Kennungen, an einer Stelle einfügen, nebeneinander stellen, färben – ein Aufruf, ein Undo-Schritt", () => {
    const { store, ok, idIn } = setup();
    const id = idIn(ok("create_page", { title: "Trip", markdown: "Intro\n\n![map](https://example.com/map.png)\n\n- pack\n- book\n\nThird paragraph" }));
    const outline = ok("read_blocks", { id });
    expect(outline.split("\n").map((l) => l.replace(/^[0-9a-f]+ /, ""))).toEqual(['text "Intro"', 'image https://example.com/map.png {caption="map"}', 'bullet "pack"', 'bullet "book"', 'text "Third paragraph"']);
    const h = (needle: string) => handleOf(outline, needle);
    const before = snapshot(store);
    const out = ok("edit_blocks", { id, script: `h2 s: Checklist {before=${h("pack")}}\nmove ${h("Third")} {right=${h("image")}}\nset ${h("pack")} {type=todo checked}\ncallout c: **Leave at 7** {bg=yellow icon=⏰ after=${h("book")}}` });
    expect(out.split("\n")[0]).toBe("Edited “Trip”: 2 added, 1 changed, 1 moved, 0 removed.");
    expect(out.split("\n")[1]).toMatch(/^Handles: s=[0-9a-f]{4,} c=[0-9a-f]{4,}$/);
    expect(ok("read_blocks", { id }).split("\n").map((l) => l.replace(/^(\s*)[0-9a-f]+ /, "$1"))).toEqual([
      'text "Intro"', "cols 2", "  col", '    image https://example.com/map.png {caption="map"}', "  col", '    text "Third paragraph"',
      'h2 "Checklist"', 'todo [x] "pack"', 'bullet "book"', 'callout "**Leave at 7**" {bg=yellow icon=⏰}',
    ]);
    // read_page zeigt dasselbe als Markdown
    expect(ok("read_page", { id })).toContain("- [x] pack");
    store.undo();
    expect(snapshot(store), "alle vier Zeilen sind ein Undo-Schritt").toBe(before);
  });

  it("falsche Zeilen stehen in der Antwort; ändert keine Zeile etwas, ist es ein Fehler", () => {
    const { store, ok, call, idIn } = setup();
    const id = idIn(ok("create_page", { title: "Doc", markdown: "one" }));
    const mixed = ok("edit_blocks", { id, script: "text: two\ndel zzzz" });
    expect(mixed).toBe("Edited “Doc”: 1 added, 0 changed, 0 moved, 0 removed.\nSkipped:\n- line 2: del zzzz — no block zzzz on this page (read_blocks shows the handles)");
    const before = snapshot(store);
    const none = call("edit_blocks", { id, script: "del zzzz\nsticker: x" });
    expect(none.isError).toBe(true);
    expect(none.text).toMatch(/^Nothing was changed\.\n- line 1: del zzzz — no block zzzz/);
    expect(snapshot(store)).toBe(before);
  });

  it("neue Unterseite und Datenbank: die Antwort nennt ihre IDs für den nächsten Aufruf", () => {
    const { store, ok, idIn } = setup();
    const id = idIn(ok("create_page", { title: "Project" }));
    const out = ok("edit_blocks", { id, script: "page p: Notes\ndatabase d: Tasks {view=board}" });
    const pageID = /p=\S+ \(page id: ([^)]+)\)/.exec(out)![1]!;
    const dbID = /d=\S+ \(database id: ([^)]+)\)/.exec(out)![1]!;
    expect(store.blocks.get(pageID)).toMatchObject({ type: "page", parent: "b:" + id });
    expect(ok("add_row", { id: dbID, title: "First task" })).toContain("to “Tasks”");
    expect(ok("append_markdown", { id: pageID, markdown: "hello" })).toContain("“Notes”");
  });

  it("Dateien aus dem Workspace in eine Seite legen; undo_last nimmt den Aufruf zurück", () => {
    const store = memoryStore();
    const hash = "d".repeat(64);
    const tools = new WorkspaceTools(store, { fileInfo: (ref) => (ref.endsWith(hash) ? { name: "beach.jpg", mime: "image/jpeg", width: 1200, height: 800, size: 2048 } : undefined) });
    const run = (name: string, input: Record<string, unknown>) => { const r = tools.callSync(name, input as never); expect(r.isError, r.text).toBe(false); return r.text; };
    const id = /\(id: ([^)]+)\)/.exec(run("create_page", { title: "Album", markdown: "Summer" }))![1]!;
    run("edit_blocks", { id, script: `file: based-asset:${hash} {width=480 caption="Day one"}` });
    expect(run("read_blocks", { id })).toMatch(new RegExp(`image "beach.jpg" based-asset:${hash} \\{width=480 caption="Day one"\\}$`));
    expect(run("undo_last", {})).toContain("Undid edit_blocks");
    expect(run("read_blocks", { id }).split("\n")).toHaveLength(1);
  });

  it("ein Whiteboard hat seine eigenen Werkzeuge; Papierkorb und unbekannte Seite sind Fehler", () => {
    const { store, ok, call, idIn } = setup();
    const board = idIn(ok("draw_board", { script: "note a: x" }));
    expect(call("read_blocks", { id: board }).text).toBe("That page is a whiteboard. Use read_board and draw_board.");
    expect(call("edit_blocks", { id: board, script: "text: x" }).isError).toBe(true);
    const id = idIn(ok("create_page", { title: "Gone" }));
    trashPages(store, [id]);
    expect(call("edit_blocks", { id, script: "text: x" }).text).toContain("is in the Trash");
    expect(call("read_blocks", { id: "nope" }).text).toBe("No page with id nope");
  });
});

// BSD-93: Agenten bedienen Whiteboards über Text (read_board, draw_board).
describe("Whiteboard für Agenten", () => {
  it("draw_board legt ein Board an, ordnet an, verknüpft eine Seite; read_board liest es knapp zurück", () => {
    const { store, ok, idIn } = setup();
    const page = createPage(store, { title: "Lecture 5" });
    const out = ok("draw_board", { title: "Regression map", script: `page p: ${page}\nnote n: Residual plots are on the exam\nbox b: Least squares\np -> n: explains\nn -> b\nframe f: Exam { n b }` });
    const board = idIn(out);
    expect(out).toContain("6 added");
    expect(out).toMatch(/Handles: p=\w+ n=\w+ b=\w+ f=\w+/);
    const text = ok("read_board", { page_id: board });
    expect(text).toContain(`page ${page} "Lecture 5"`);
    expect(text).toContain('note "Residual plots are on the exam"');
    expect(text).toMatch(/\w+ -> \w+: explains/);
    expect(text.length).toBeLessThan(420); // knapp: das ganze Board in rund hundert Token
    expect(store.children("b:" + board)).toHaveLength(6);
  });
  it("ändern und löschen über Kennungen; unbekannte Seite und Unverständliches werden gemeldet, der Rest gilt", () => {
    const { store, ok, idIn } = setup();
    const out = ok("draw_board", { script: "note a: one\nnote b: two\na -> b" });
    const board = idIn(out);
    const [, a, b] = /Handles: a=(\w+) b=(\w+)/.exec(out)!;
    const second = ok("draw_board", { page_id: board, script: `set ${a}: renamed\ndel ${b}\npage x: nope\nwhatever` });
    expect(second).toContain("0 added, 1 changed, 2 removed");
    expect(second).toContain("no such page");
    expect(second).toContain("not understood");
    // Eine Kennung ist so lang, wie sie zum Unterscheiden sein muss: Gleichen sich zwei zufällige IDs am Anfang, ist
    // sie nach dem Löschen kürzer als vorher (CI 25.12.2026: `8cf64`, danach `8cf6`).
    const [left, short] = /^(\w+) note "renamed" @0,0 168x150 \{agent\}$/.exec(ok("read_board", { page_id: board })) ?? [];
    expect(left).toBeDefined();
    expect(a!.startsWith(short!)).toBe(true);
    expect(store.children("b:" + board)).toHaveLength(1);
  });
  it("Elija 18.11.: Dateien aus dem Workspace wählen und aufs Board legen; Farben, Zeichnen, Hintergrund", () => {
    const store = memoryStore();
    const hash = "d".repeat(64);
    const page = createPage(store, { title: "Trip" });
    store.transact("img", (tx) => tx.put({ kind: "block", data: makeBlock({ id: "img-1", type: "image", parent: "b:" + page, sk: "a0", props: { asset: { id: hash, name: "beach.jpg" } } }, store.now()) }));
    // Der Host kennt die Bytes: Maße kommen dazu.
    const tools = new WorkspaceTools(store, { fileInfo: (ref) => (ref.endsWith(hash) ? { mime: "image/jpeg", width: 1200, height: 800, size: 2048 } : undefined) });
    const run = (name: string, input: Record<string, unknown>) => { const r = tools.callSync(name, input as never); expect(r.isError, r.text).toBe(false); return r.text; };
    expect(run("list_files", {})).toBe(`based-asset:${hash} "beach.jpg" 1200x800 2 KB`);
    expect(run("list_files", { query: "nope" })).toContain("No file matches");
    const out = run("draw_board", { script: `image i: based-asset:${hash} {at=0,0}\nnote n: Look! {color=green}\nink s: M0 0 C 20 -20 40 20 60 0 {color=red at=0,300}\nbackground lines` });
    expect(out).toContain("background lines");
    const board = /\(id: ([^)]+)\)/.exec(out)![1]!;
    const read = run("read_board", { page_id: board });
    expect(read).toContain('image "beach.jpg"');
    expect(read).toContain("@0,0 480x320");
    expect(read).toMatch(/note "Look!" .*\{color=green agent\}/);
    expect(read).toMatch(/ink @-?\d+,29\d \d+x\d+ \{color=red agent\}/);
    expect(read.split("\n")[0]).toBe("background lines");
  });
  it("auf einer gewöhnlichen Seite lehnen beide ab", () => {
    const { store, call } = setup();
    const page = createPage(store, { title: "Plain" });
    expect(call("read_board", { page_id: page }).isError).toBe(true);
    expect(call("draw_board", { page_id: page, script: "note a: x" }).isError).toBe(true);
  });
});

describe("Dev Log: Arbeitsprotokolle für Agenten (add_log)", () => {
  it("legt die Datenbank beim ersten Eintrag an, schreibt Tag, Art, Projekt und Text; recall findet den Eintrag", async () => {
    const { store, tools, ok, idIn } = setup();
    const brain = new AgentBrain(store);
    expect(brain.devLog()).toBeUndefined();
    const page = idIn(ok("create_page", { title: "Sync engine" }));
    const text = ok("add_log", { title: "Fixed the reconnect loop in the sync client", text: "Cause: the backoff timer was never reset.\n\n- commit `ab12cd3`\n- open: test on WebKit", project: "Based", date: "2026-12-02", about: [page] });
    const id = idIn(text);
    expect(text).toBe(`Logged “Fixed the reconnect loop in the sync client” (id: ${id}) in “Dev Log”.`);
    const db = brain.devLog()!;
    expect(plainText(store.databases.get(db)!.title)).toBe("Dev Log");
    expect(rowsOf(store, db).map((r) => r.id)).toEqual([id]);
    const row = ok("query_database", { id: db });
    expect(row).toContain("2026-12-02");
    expect(row).toContain("Session");
    expect(row).toContain("Based");
    expect(store.blocks.get(id)?.origin).toBe("ai");
    expect(ok("read_page", { id })).toContain("backoff timer was never reset");
    // Die Seite, um die es geht, kennt den Eintrag als Nachbarn (Erwähnung → Kante im Graphen).
    expect(ok("related", { id: page })).toContain(id);
    const found = await tools.call("recall", { query: "reconnect loop backoff" } as never);
    expect(found.isError, found.text).toBe(false);
    expect(found.text).toContain("Fixed the reconnect loop");
    // Zweiter Eintrag: dieselbe Datenbank, neues Projekt wird als Option ergänzt, ohne Datum gilt heute.
    const second = idIn(ok("add_log", { title: "Decided to keep vectors out of sync", kind: "Decision", project: "Website" }));
    expect(brain.devLog()).toBe(db);
    expect(rowsOf(store, db)).toHaveLength(2);
    expect(ok("query_database", { id: db })).toMatch(/Decision/);
    expect(body(store, second)).toHaveLength(0);
  });

  it("prüft Eingaben, bevor etwas entsteht; der Brain bleibt ohne Dev Log gültig", () => {
    const { store, call } = setup();
    const before = snapshot(store);
    expect(call("add_log", { title: "x", date: "yesterday" }).text).toBe("`date` must look like 2026-12-02.");
    expect(call("add_log", { title: "x", kind: "Diary" }).text).toBe("Argument kind must be one of: Session, Decision, Bug, Release, Note.");
    expect(call("add_log", { title: "x", about: ["nope"] }).isError).toBe(true);
    expect(snapshot(store)).toBe(before);
    const brain = new AgentBrain(store);
    brain.ensure();
    expect(brain.devLog()).toBeUndefined();
    expect(brain.exists).toBe(true);
  });
});
