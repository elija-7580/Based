// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Projekt als Seite (24.12.2026): `ensureProjectPage` legt die Projektseite nur beim ausdrücklichen Schreiben an,
// nimmt eine vorhandene und ersetzt eine, die im Papierkorb liegt. Das Feld `pageID` ist dasselbe, das der
// Hauptagent beim Ablegen setzt (docs/data-format.md: additiv, nichts wird umgeschrieben).
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore, fromMs, getRecord, PROJECT_TYPE, type ProjectData } from "../src/index.js";

function open() {
  let t = fromMs(Date.UTC(2026, 11, 24, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { store, agents: new AgentStore(store) };
}
const pageOf = (store: WorkspaceStore, id: string) => getRecord<ProjectData>(store, PROJECT_TYPE, id)!.data.pageID;

describe("ensureProjectPage", () => {
  it("legt die Seite beim ersten Mal an und gibt danach dieselbe zurück", () => {
    const { store, agents } = open();
    const p = agents.createProject("Launch", { goal: "Ship" });
    expect(pageOf(store, p.id)).toBeUndefined();
    const pageID = agents.ensureProjectPage(p.id);
    expect(store.blocks.get(pageID)?.type).toBe("page");
    expect(store.blocks.get(pageID)?.text).toBe("Launch");
    expect(pageOf(store, p.id)).toBe(pageID);
    expect(agents.ensureProjectPage(p.id)).toBe(pageID);
    // Ziel und Stand bleiben, wie sie waren
    expect(getRecord<ProjectData>(store, PROJECT_TYPE, p.id)!.data).toMatchObject({ goal: "Ship", status: "active" });
  });

  it("sagt es, wenn es das Projekt nicht mehr gibt", () => {
    const { agents } = open();
    expect(() => agents.ensureProjectPage("nope")).toThrow("This project no longer exists.");
  });
});
