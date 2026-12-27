// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Verbindungen von Hand (F20/R6): jede Art mit jeder, in beide Richtungen, nur einmal, lösbar.
import { createPage, MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, domain, fromMs } from "../src/index.js";
import { putRecord } from "../src/agents/records.js";
import { createContact, ensureSpace } from "../src/crm/customers.js";

function open() {
  let t = fromMs(Date.UTC(2026, 11, 13, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { store, agents: new AgentStore(store) };
}

describe("objectLink", () => {
  it("verbindet Person und Projekt in beide Richtungen, einmal, und löst wieder", () => {
    const s = open();
    ensureSpace(s.store);
    const person = createContact(s.store, { name: "Ada" }).id;
    const project = s.agents.createProject("Launch");
    const ix = new domain.RelationIndex(s.store);
    ix.attach();
    const first = domain.linkObjects(s.store, person, project.id);
    expect("id" in first && first.existed).toBe(false);
    const again = domain.linkObjects(s.store, project.id, person, "ignored");
    expect("id" in again && again.existed).toBe(true);
    expect(domain.objectLinks(s.store)).toHaveLength(1);
    const p = domain.relationsOf(ix, { type: "person", id: person });
    expect(p.outgoing.map((r) => `${r.label}:${r.to.type}`)).toEqual(["linked:project"]);
    const q = domain.relationsOf(ix, { type: "project", id: project.id });
    expect(q.outgoing.map((r) => `${r.label}:${r.to.type}`)).toEqual(["linked:person"]);
    expect(domain.unlinkObjects(s.store, project.id, person)).toBe(true);
    expect(domain.relationsOf(ix, { type: "person", id: person }).outgoing).toEqual([]);
    // nach dem Lösen wieder verbindbar
    expect("id" in domain.linkObjects(s.store, person, project.id)).toBe(true);
    expect(domain.objectLinks(s.store)).toHaveLength(1);
  });

  it("keeps live Notion relations distinct from local pages and stores no preview", () => {
    const { store, agents } = open();
    const page = createPage(store, { title: "Botany", id:"11111111-2222-4333-8444-555555555555" });
    const project = agents.createProject("Plants");
    const external = "notion:" + page;
    const ix = new domain.RelationIndex(store);
    ix.attach();
    expect("id" in domain.linkObjects(store, project.id, page)).toBe(true);
    expect("id" in domain.linkObjects(store, project.id, external)).toBe(true);
    expect("id" in domain.linkObjects(store, page, external)).toBe(true);
    expect(domain.linkObjects(store, page, "notion:invalid")).toEqual({error:"missing"});
    const links = domain.relationsOf(ix, { type:"project", id:project.id }).outgoing;
    expect(links.some(l => l.to.type === "notion" && l.to.id === external)).toBe(true);
    expect(links.some(l => l.to.type === "page" && l.to.id === page)).toBe(true);
    expect(JSON.stringify(domain.objectLinks(store))).not.toContain("Botany");
    expect(domain.unlinkObjects(store, page, external)).toBe(true);
  });

  it("lehnt sich selbst und Unbekanntes ab", () => {
    const s = open();
    const page = createPage(s.store, { title: "Notes" });
    expect(domain.linkObjects(s.store, page, page)).toEqual({ error: "same" });
    expect(domain.linkObjects(s.store, page, "nope")).toEqual({ error: "missing" });
  });

  it("M210: eine Aufgabe zeigt die verknüpfte Mail, obwohl sie kein Record ist", () => {
    const { store, agents } = open();
    const project = agents.createProject("Garden");
    const mail = "mail:acc/INBOX/17";
    const ix = new domain.RelationIndex(store);
    ix.attach();
    // Der Server legt diese Verbindung an (mail/tasks.ts): von hier aus lässt sich eine Mail nicht verbinden.
    store.transact("Link", (tx) => putRecord(store, tx, domain.OBJECT_LINK_TYPE, domain.objectLinkID(project.id, mail), "", { v: 1, a: { type: "project", id: project.id }, b: { type: "mail", id: mail } }));
    expect(domain.relationsOf(ix, { type: "project", id: project.id }).outgoing.map((l) => [l.to.type, l.to.id])).toEqual([["mail", mail]]);
  });
});
