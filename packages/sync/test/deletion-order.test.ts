// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zwei Geräte löschen dieselbe Seite nacheinander, ein drittes hat sie dazwischen bearbeitet. Der Server behielt den
// Zeitpunkt der ersten Löschung und ließ die Seite wieder aufleben; das zweite Gerät hielt sie für gelöscht und nahm
// sie nie an. Gefunden vom Absturz-Dauertest (apps/server/test/crash-soak.test.ts).
import { describe, expect, it } from "vitest";
import { createPage, deleteForever, keyOf, renamePage, trashPages } from "@based/core";
import { openWorkspace, SyncClient } from "../src/index.js";
import { openNodeDatabase } from "../src/drivers/node.js";
import { FakeServer } from "./fake-server.js";

const tick = () => new Promise((r) => setTimeout(r, 5));

describe("Reihenfolge von Löschen und Bearbeiten über drei Geräte", () => {
  const device = (server: FakeServer, node: string) => {
    const w = openWorkspace(openNodeDatabase(), { node });
    const c = new SyncClient(w.store, w.persistence, { baseURL: "https://based.test", token: server.token, fetch: server.fetch });
    return { store: w.store, persistence: w.persistence, sync: () => c.syncOnce() };
  };

  it("A löscht, C bearbeitet, B löscht zuletzt: die Seite ist überall weg, egal wer zuerst abgleicht", async () => {
    for (const order of ["ABC", "ACB", "BAC", "BCA", "CAB", "CBA"]) {
      const server = new FakeServer();
      const d = { A: device(server, "A"), B: device(server, "B"), C: device(server, "C") };
      const id = createPage(d.A.store, { title: "Shared" });
      await d.A.sync(); await d.B.sync(); await d.C.sync();
      trashPages(d.A.store, [id]); deleteForever(d.A.store, [id]);
      await tick();
      renamePage(d.C.store, id, "Edited in between");
      await tick();
      trashPages(d.B.store, [id]); deleteForever(d.B.store, [id]);
      for (let i = 0; i < 3; i++) for (const n of order) await d[n as "A"].sync();
      expect([d.A, d.B, d.C].map((x) => x.store.blocks.has(id)), order).toEqual([false, false, false]);
      expect(server.store.blocks.has(id), order).toBe(false);
    }
  });

  it("eine Zeile, die diese Version nicht lesen kann, bleibt trotz fremder Löschung liegen", () => {
    const db = openNodeDatabase();
    const w = openWorkspace(db, { node: "S" });
    const id = createPage(w.store, { title: "Future" });
    db.run("UPDATE records SET data = ? WHERE id = ?", [new TextEncoder().encode('{"id":'), id]);
    const again = openWorkspace(db, { node: "S" });
    expect(again.store.blocks.has(id)).toBe(false);
    const key = keyOf("block", id);
    again.store.applyRemote([], [key], new Map([[key, { millis: Date.now() + 1000, counter: 0, node: "z" }]]), undefined, { keepUnknownDeletions: true });
    expect(db.all("SELECT 1 AS x FROM records WHERE id = ?", [id])).toHaveLength(1);
    expect(again.persistence.change(key)?.deleted).toBe(false);
  });
});
