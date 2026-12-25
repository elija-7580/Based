// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// `Pages.warm`: der Suchindex entsteht nach dem Start in Portionen; wer vorher sucht, bekommt ihn trotzdem vollständig.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { Pages } from "../src/pages.js";

// `lazy` ausdrücklich: vorbereitet wird nur ein ganz geladener Workspace, unabhängig von BASED_LAZY_STORE.
function store(pages: number, lazy = false) {
  const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t", lazy });
  s.transact("seed", (tx) => {
    for (let i = 0; i < pages; i++) tx.put({ kind: "block", data: { id: "p" + i, type: "page", parent: "w", sk: "a" + i, text: `Seite nr${i}`, createdAt: 0, updatedAt: 0 } });
  });
  return s;
}
const rename = (s: WorkspaceStore, id: string, text: string) => s.transact("edit", (tx) => tx.update(id, (b) => { b.text = text; }));

describe("Pages.warm", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("baut im Hintergrund fertig und folgt danach dem Store", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = store(6_000), pages = new Pages(s);
    pages.warm(10);
    expect(vi.getTimerCount()).toBe(1);
    rename(s, "p5999", "vor dem Aufbau quokka");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(pages.searchPages("quokka").map((h) => h.id)).toEqual(["p5999"]);
    rename(s, "p1", "danach numbat");
    expect(pages.searchPages("numbat").map((h) => h.id)).toEqual(["p1"]);
    pages.dispose();
  });

  it("eine Suche vor dem Ende bekommt den ganzen Index", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = store(6_000), pages = new Pages(s);
    pages.warm(10);
    rename(s, "p7", "numbat");
    expect(pages.searchPages("numbat").map((h) => h.id)).toEqual(["p7"]);
    expect(pages.searchPages("nr5998").map((h) => h.id)).toEqual(["p5998"]);
    expect(vi.getTimerCount()).toBe(0);
    pages.dispose();
  });

  it("nach Bedarf geladen: keine Vorbereitung, die Suche geht trotzdem", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = store(6_000, true), pages = new Pages(s);
    pages.warm(10);
    expect(vi.getTimerCount()).toBe(s.isPartial ? 0 : 1);
    expect(pages.searchPages("nr5998").map((h) => h.id)).toEqual(["p5998"]);
    pages.dispose();
  });

  it("kleine Workspaces bleiben unberührt, `dispose` hält die Vorbereitung an", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const small = new Pages(store(20));
    small.warm(10);
    expect(vi.getTimerCount()).toBe(0);
    const large = new Pages(store(6_000));
    large.warm(10);
    large.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
