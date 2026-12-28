// BSD-73: wann Seiten eine Version bekommen (PageHistory im Worker).
import { deleteForever, MemoryHistoryStorage, MemoryPersistence, VersionHistory, WorkspaceStore, type WireRecord } from "@based/core";
import { describe, expect, it } from "vitest";
import { PageHistory } from "./history.js";

const blk = (id: string, parent: string, type = "text"): WireRecord => ({ kind: "block", data: { id, type, parent, sk: "a0", text: id, createdAt: 0, updatedAt: 0 } });

function setup() {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "w", "page"), blk("t", "b:P"), blk("S", "b:P", "page"), blk("s", "b:S")]), node: "n" });
  let now = 1_000_000;
  const h = new PageHistory(store, new VersionHistory(new MemoryHistoryStorage()), { now: () => now });
  store.observe((c) => h.onChange(c));
  store.beforeWrite = (before) => h.beforeWrite(before);
  return { store, h, advance: (ms: number) => (now += ms) };
}

describe("PageHistory", () => {
  it("Öffnen, Pause, Höchstabstand; Sync-Änderungen zählen nicht", () => {
    const { store, h, advance } = setup();
    h.pageOpened("P");
    expect(h.history.versions("P").map((v) => v.reason)).toEqual(["opened"]);
    store.setText("t", "neu");
    advance(30_000);
    h.tick();
    expect(h.history.versions("P").length).toBe(1); // noch keine Minute Pause
    advance(31_000);
    h.tick();
    expect(h.history.versions("P").map((v) => v.reason)).toEqual(["edit", "opened"]);
    store.applyRemote([{ kind: "block", data: { ...store.blocks.get("t")!, text: "remote", stamp: { millis: 9e12, counter: 0, node: "z" } } }]);
    advance(120_000);
    h.tick();
    expect(h.history.versions("P").length).toBe(2);
  });

  it("Unterseite: eigener Verlauf; ihr Titel ändert auch die Elternseite", () => {
    const { store, h } = setup();
    store.setText("s", "in der Unterseite");
    h.flush();
    expect(h.history.versions("S").length).toBe(1);
    expect(h.history.versions("P").length).toBe(0);
    store.setText("S", "Neuer Titel");
    h.flush();
    expect(h.history.versions("S").length).toBe(2);
    expect(h.history.versions("P").length).toBe(1);
  });

  it("gelöschte Blöcke finden ihre Seite; höchstens 25 Seiten pro Takt", () => {
    const { store, h, advance } = setup();
    h.pageOpened("P");
    store.deleteBlocks(["t"]);
    expect(h.list("P").versions.map((v) => v.reason)).toEqual(["edit", "opened"]);
    store.transact("viele", (tx) => {
      for (let i = 0; i < 60; i++) tx.put(blk("X" + i, "w", "page"));
    });
    advance(61_000);
    h.tick();
    const count = () => Array.from({ length: 60 }, (_, i) => h.history.versions("X" + i).length).reduce((a, b) => a + b, 0);
    expect(count()).toBe(25);
    h.tick();
    h.tick();
    expect(count()).toBe(60);
  });

  it("Schreibfehler wird gemeldet, nicht verschluckt", () => {
    const { store, h } = setup();
    (h.history.storage as MemoryHistoryStorage).failNextPut = new Error("quota exceeded");
    store.setText("t", "x");
    expect(h.list("P").error).toBe("quota exceeded");
    expect(h.list("P").error).toBeUndefined(); // nächster Versuch klappt
    expect(h.history.versions("P").length).toBe(1);
  });

  it("beim Öffnen aufgeschoben: der Stand von vor der Änderung steht trotzdem im Verlauf, vor ihr gespeichert", () => {
    const { store, h, advance } = setup();
    h.pageOpenedLater("P");
    h.pageOpenedLater("S");
    expect(h.history.versions("P")).toEqual([]);
    const steps = h.openedSteps();
    steps.next(); // angefangen, nicht fertig
    advance(500);
    store.setText("t", "neu");
    const [opened] = h.history.versions("P");
    expect(opened).toMatchObject({ reason: "opened", at: 1000 });
    expect(h.history.blocksOf(opened!).blocks.find((b) => b.id === "t")?.text).toBe("t");
    expect(h.history.versions("S")).toEqual([]);
    while (!steps.next().done);
    expect(h.opening).toBe(false);
    expect(h.history.versions("S").map((v) => v.reason)).toEqual(["opened"]);
    expect(h.list("P").versions.map((v) => v.reason)).toEqual(["edit", "opened"]);
  });

  it("aufgeschobene Version: endgültig gelöscht heißt auch hier gelöscht; ein Schreibfehler wird nachgeholt", () => {
    const { store, h } = setup();
    h.pageOpenedLater("S");
    deleteForever(store, ["S"]);
    h.forget(["S"]);
    while (!h.openedSteps().next().done);
    expect(h.history.versions("S")).toEqual([]);
    h.pageOpenedLater("P");
    (h.history.storage as MemoryHistoryStorage).failNextPut = new Error("quota exceeded");
    h.finishOpened();
    expect(h.lastError).toBe("quota exceeded");
    h.flush();
    expect(h.history.versions("P").length).toBe(1);
  });

  it("die Version vom Öffnen steht, bevor gespeichert wird, auch was vom Server kommt; andere Seiten warten nicht", () => {
    const { store, h } = setup();
    const seen: string[][] = [], write = store.persistence!.write.bind(store.persistence);
    store.persistence!.write = (...a) => { seen.push(["P", "S"].filter((id) => h.history.versions(id).some((v) => v.reason === "opened"))); write(...a); };
    const remote = (r: WireRecord): WireRecord => ({ ...r, data: { ...r.data, stamp: { millis: 9e12, counter: seen.length, node: "z" } } }) as WireRecord;
    h.pageOpenedLater("P");
    h.pageOpenedLater("S");
    store.applyRemote([remote(blk("elsewhere", "w", "page"))]);
    store.applyRemote([remote(blk("new", "b:t"))]);
    expect(h.history.versions("P").map((v) => v.reason)).toEqual(["opened"]);
    store.applyRemote([], ["block:s"]);
    expect(seen).toEqual([[], ["P"], ["P", "S"]]);
    expect(h.history.blocksOf(h.history.versions("S")[0]!).blocks.map((b) => b.id)).toEqual(["S", "s"]);
  });

  it("scheitert die Version vom Öffnen, kommt ihr Stand später nach, nicht der geänderte an seiner Stelle", () => {
    const { store, h, advance } = setup();
    h.pageOpenedLater("P");
    (h.history.storage as MemoryHistoryStorage).failNextPut = new Error("quota exceeded");
    advance(500);
    store.setText("t", "neu");
    expect(store.blocks.get("t")!.text).toBe("neu");
    expect(h.history.versions("P")).toEqual([]);
    expect(h.pending).toBe(true);
    h.flush();
    const versions = h.history.versions("P");
    expect(versions.map((v) => [v.reason, h.history.blocksOf(v).blocks.find((b) => b.id === "t")?.text])).toEqual([["edit", "neu"], ["opened", "t"]]);
    expect(versions[1]!.at).toBe(1000);
  });

  it("abgebrochene Version: nichts von ihr bleibt vor dem Aufräumen geschützt", () => {
    const { store, h } = setup();
    h.pageOpenedLater("S");
    const steps = h.openedSteps();
    for (let i = 0; i < 2; i++) steps.next();
    delete store.beforeWrite; // sonst wird sie vor dem Löschen noch fertig
    deleteForever(store, ["S"]);
    h.forget(["S"]);
    expect((h.history as unknown as { recording: Set<unknown> }).recording.size).toBe(0);
  });
});
