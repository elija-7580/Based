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

  it("nur an Werkzeugen, die ganz im Workspace wirken; steht nicht im Schema (kurze Liste bleibt kurz)", () => {
    const store = memoryStore();
    const tools = new WorkspaceTools(store, { extra: () => [{ group: "pages", write: true, spec: { name: "host_thing", description: "x", inputSchema: { type: "object", properties: {}, additionalProperties: false } }, run: () => "done" }] });
    const id = createPage(store, { title: "P" });
    expect(tools.callSync("read_page", { id, dry_run: true }).text).toBe("read_page only reads; dry_run is for writing tools.");
    expect(tools.callSync("host_thing", { dry_run: true }).text).toContain("dry_run is not available for host_thing");
    expect(tools.callSync("append_markdown", { id, markdown: "x", dry_run: false }).isError).toBe(false);
    expect(Object.keys((tools.def("append_markdown")!.spec.inputSchema as { properties: object }).properties)).not.toContain("dry_run");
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

it("nennt beim Löschen jede betroffene Seite, auch Unterseiten und viele auf einmal", () => {
  const store = memoryStore();
  const tools = new WorkspaceTools(store, { actor: { kind: "agent", name: "Cursor" } });
  const ids = Array.from({ length: 20 }, (_, i) => createPage(store, { title: `Draft ${i + 1}` }));
  for (const id of ids) tools.callSync("append_markdown", { id, markdown: "one\n\ntwo" });
  tools.callSync("create_page", { title: "Inside", parent_id: ids[0]! });
  trashPages(store, ids);
  tools.callSync("delete_forever", { ids });
  tools.callSync("empty_trash", {});
  const asked = openToolRequests(new AgentStore(store).runs());
  expect(asked).toHaveLength(2);
  for (const { preview } of asked) {
    for (let i = 1; i <= 20; i++) expect(preview).toContain(`− page: “Draft ${i}”`);
    expect(preview).toContain("− page: “Inside”");
  }
});

it("approval previews cannot execute unsupported actions or commit a change", () => {
  const store = memoryStore();
  const id = createPage(store, { title: "Test" });
  const tools = new WorkspaceTools(store);
  const revision = store.revision;
  expect(tools.preview("append_markdown", { id, markdown: "Review", dry_run: false })).toContain("Review");
  expect(tools.preview("undo_last", {})).toBeUndefined();
  expect(tools.preview("send_mail", {})).toBeUndefined();
  expect(store.revision).toBe(revision);
});
