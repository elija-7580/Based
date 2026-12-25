// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Kurze Wege im Agent Brain (Abruf und jede MCP-Anfrage nutzen sie) sagen dasselbe wie die vollen Listen.
import { describe, expect, it } from "vitest";
import { insertPage, MemoryPersistence, WorkspaceStore, type BlockProps } from "@based/core";
import { AgentBrain, BRAIN_TITLE } from "../src/index.js";

const fresh = () => new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" });

describe("Agent Brain: kurze Wege", () => {
  it("memory und memoryStatuses entsprechen memories", () => {
    const s = fresh(), brain = new AgentBrain(s);
    expect(brain.memoryStatuses().size).toBe(0);
    const about = s.transact("p", (tx) => insertPage(s, tx, { title: "Projekt" }));
    const ids = ["Kunde A mag kurze Mails", "Release ist im Januar", "Server steht im Keller"].map((fact, i) => brain.remember({ fact, about: i ? [about] : [], kind: "Work", review: i === 2 }).id);
    brain.setMemoryStatus(ids[1]!, "Superseded");
    s.transact("weg", (tx) => tx.update(ids[0]!, (b) => { b.trashedAt = 1; }));
    const all = brain.memories();
    expect(all).toHaveLength(2);
    expect(all.map((m) => brain.memory(m.id))).toEqual(all);
    expect(brain.memoryStatuses()).toEqual(new Map(all.map((m) => [m.id, m.status])));
    expect(brain.memory(ids[0]!)).toBeUndefined();
    expect(brain.memory(about)).toBeUndefined();
  });

  it("find: die markierte Seite, bei mehreren die oberste in der Sidebar", () => {
    const s = fresh();
    s.transact("p", (tx) => { insertPage(s, tx, { title: BRAIN_TITLE }); });
    expect(new AgentBrain(s).find()).toBeUndefined(); // Titel allein genügt nicht
    const first = new AgentBrain(s).ensure();
    expect(new AgentBrain(s).find()).toEqual(first);
    // Eine zweite vollständige Brain-Seite (z. B. aus einem anderen Gerät), erst unten, dann nach oben geschoben.
    const other = fresh(), second = new AgentBrain(other).ensure();
    s.transact("zweite", (tx) => { for (const r of other.allRecords()) if (r.kind === "block" || r.kind === "database") tx.put(r); }, { undoable: false });
    s.transact("unten", (tx) => tx.update(second.root, (b) => { b.sk = "zz"; b.props = { ...b.props, brain: "root" } as BlockProps; }));
    s.transact("mark", (tx) => tx.update(first.root, (b) => { b.sk = "m"; b.props = { ...b.props, brain: "root" } as BlockProps; }));
    expect(new AgentBrain(s).find()?.root).toBe(first.root);
    s.transact("oben", (tx) => tx.update(second.root, (b) => { b.sk = "A"; }));
    expect(new AgentBrain(s).find()?.root).toBe(second.root);
  });

  it("Skills lesen ihre Anweisungen erst bei Gebrauch, der Inhalt ist derselbe", () => {
    const s = fresh(), brain = new AgentBrain(s);
    brain.saveSkill({ name: "b", description: "zwei", body: "- eins\n- zwei" });
    brain.saveSkill({ name: "a", description: "aus", body: "nichts", enabled: false });
    expect(brain.skills().map((x) => [x.name, x.enabled, x.body])).toEqual([["a", false, "nichts"], ["b", true, "- eins\n- zwei"]]);
    expect(brain.skills(true).map((x) => x.name)).toEqual(["b"]);
    expect({ ...brain.skillByName("B")! }.body).toBe("- eins\n- zwei");
    expect(JSON.parse(JSON.stringify(brain.skills(true)))[0].body).toBe("- eins\n- zwei");
  });
});
