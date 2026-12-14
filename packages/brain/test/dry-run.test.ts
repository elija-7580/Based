// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Probelauf für Schreib-Werkzeuge (`dry_run`) und „What would change“ an Rückfragen – Idee aus AnyTypes Agenten-API v2.
import { describe, expect, it } from "vitest";
import { createPage, trashPages } from "@based/core";
import { AgentStore, WorkspaceTools, openToolRequests } from "../src/index.js";
import { memoryStore } from "./helpers.js";

describe("dry_run an Schreib-Werkzeugen", () => {
  it("zeigt, was sich ändern würde, und schreibt nichts", () => {
    const store = memoryStore();
    const tools = new WorkspaceTools(store, { actor: { kind: "agent", name: "Claude" } });
    const id = createPage(store, { title: "Trip" });
    const revision = store.revision;
    const before = store.children("b:" + id).length;
    const r = tools.callSync("append_markdown", { id, markdown: "# Day one\n\nWe walked to the castle.", dry_run: true });
    expect(r.isError).toBe(false);
    expect(r.text).toContain("Dry run – nothing was changed.");
    expect(r.text).toContain("+ heading1: “Day one” — on “Trip”");
    expect(r.text).toContain("+ text: “We walked to the castle.”");
    expect(r.undo).toBeUndefined();
    expect(store.children("b:" + id).length).toBe(before);
    expect(store.revision).toBe(revision);
    // Ohne dry_run passiert genau das
    expect(tools.callSync("append_markdown", { id, markdown: "# Day one" }).isError).toBe(false);
    expect(tools.callSync("read_page", { id }).text).toContain("Day one");
  });

  it("nennt Änderungen und Papierkorb, und undo_last trifft den Probelauf nicht", () => {
    const store = memoryStore();
    const tools = new WorkspaceTools(store, { actor: { kind: "agent", name: "Claude" } });
    const id = createPage(store, { title: "Old title" });
    tools.callSync("append_markdown", { id, markdown: "keep" });
    expect(tools.callSync("update_page", { id, title: "New title", dry_run: true }).text).toContain("~ page: “Old title” → “New title”");
    expect(tools.callSync("trash_page", { id, dry_run: true }).text).toContain("− page: “Old title” (to trash)");
    expect(store.blocks.get(id)?.trashedAt).toBeUndefined();
    // Der letzte echte Schreib-Aufruf bleibt der, den undo_last zurücknimmt
    expect(tools.callSync("undo_last", {}).text).toContain("Undid append_markdown");
  });

  it("steht im Schema jedes synchronen Schreib-Werkzeugs, nicht an lesenden", () => {
    const tools = new WorkspaceTools(memoryStore());
    const props = (n: string) => Object.keys((tools.def(n)!.spec.inputSchema as { properties: object }).properties);
    expect(props("append_markdown")).toContain("dry_run");
    expect(props("edit_blocks")).toContain("dry_run");
    expect(props("read_page")).not.toContain("dry_run");
    expect(props("undo_last")).not.toContain("dry_run");
  });
});

describe("Rückfrage mit Vorschau", () => {
  it("legt beim Fragen fest, was das Erlauben ändern würde", () => {
    const store = memoryStore();
    const tools = new WorkspaceTools(store, { actor: { kind: "agent", name: "Cursor" } });
    const a = createPage(store, { title: "Old notes" });
    trashPages(store, [a]);
    expect(tools.callSync("delete_forever", { ids: [a] }).text).toContain("Asked the user");
    const [req] = openToolRequests(new AgentStore(store).runs());
    expect(req?.preview).toContain("− page: “Old notes”");
    expect(store.blocks.has(a)).toBe(true);
    // dry_run fragt nicht, sondern zeigt nur
    expect(tools.callSync("delete_forever", { ids: [a], dry_run: true }).text).toContain("Dry run");
    expect(openToolRequests(new AgentStore(store).runs())).toHaveLength(1);
  });
});
