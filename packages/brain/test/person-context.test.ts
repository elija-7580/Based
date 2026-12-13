// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { createContact, customersRequest, personNoteID, privateNote, setPrivateNote } from "../src/crm/index.js";
import { WorkspaceTools } from "../src/tools.js";

// Etappe 5: private Notiz je Person und person_context für Agenten.
describe("private note and person_context", () => {
  const fresh = (node = "t") => new WorkspaceStore({ node, persistence: new MemoryPersistence() });

  it("a note is kept apart from the row, one per person on every device", () => {
    const store = fresh();
    const lena = createContact(store, { name: "Lena Haddad", email: "lena@example.com" }).id;
    expect(privateNote(store, lena)).toEqual({ body: "", agents: false });
    setPrivateNote(store, lena, { body: "Prefers calls to mail." });
    expect(privateNote(store, lena)).toMatchObject({ body: "Prefers calls to mail.", agents: false });
    expect(customersRequest(store, { op: "saveNote", id: lena, agents: true })).toMatchObject({ body: "Prefers calls to mail.", agents: true });
    // nicht in der Zeile
    expect(JSON.stringify(store.blocks.get(lena))).not.toContain("Prefers calls");
    // gleiche Kennung auf einem anderen Gerät
    expect(personNoteID(lena)).toBe(personNoteID(lena));
    expect(store.blocks.get(personNoteID(lena))?.parent).toBe("w");
  });

  it("agents get the note only when the user allowed it", async () => {
    const store = fresh();
    const lena = createContact(store, { name: "Lena Haddad", email: "lena@example.com" }).id;
    setPrivateNote(store, lena, { body: "Sensitive: going through a hard time." });
    const tools = new WorkspaceTools(store);
    const hidden = await tools.call("person_context", { person: "lena haddad" });
    expect(hidden.isError).toBe(false);
    expect(hidden.text).toContain("Person: Lena Haddad");
    expect(hidden.text).not.toContain("hard time");
    expect(hidden.text).toContain("has not shared it with agents");
    expect(hidden.text).toContain("search them for lena@example.com");
    setPrivateNote(store, lena, { agents: true });
    expect((await tools.call("person_context", { person: lena })).text).toContain("hard time");
    // open_link liest eine Person mit person_context
    expect((await tools.call("open_link", { link: `based://person/${lena}` })).text).toContain("Private note from the user");
    expect((await tools.call("person_context", { person: "nobody" })).isError).toBe(true);
  });
});
