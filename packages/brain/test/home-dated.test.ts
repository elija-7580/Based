// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createDatabase, keysBetween, MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { fromMs } from "../src/index.js";
import { datedPages, datedSources } from "../src/home/dated.js";

const hour = 3_600_000, day = 24 * hour;
const base = new Date(2026, 11, 24).getTime();

function setup() {
  let t = 0;
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const keys = keysBetween(40, undefined, undefined);
  const mk = (title: string, props: { id: string; name: string; type: string }[], keepStatus = false) => {
    const made = createDatabase(store, { parent: "w", title, viewType: "board", sampleRows: 0, undoable: false });
    const db = structuredClone(store.databases.get(made.databaseID)!);
    if (!keepStatus) db.properties = db.properties.filter((p) => p.type !== "status");
    db.properties.push(...props);
    store.transact("schema", (tx) => tx.put({ kind: "database", data: db }), { undoable: false });
    return store.databases.get(made.databaseID)!;
  };
  let n = 0;
  const row = (db: string, text: string, values: Record<string, unknown>, props?: Record<string, unknown>) => {
    const id = "row" + n++;
    store.transact("row", (tx) => tx.put({ kind: "block", data: { id, type: "page", parent: "d:" + db, sk: keys[n]!, text, createdAt: 0, updatedAt: 0,
      values: values as never, ...(props ? { props } : {}) } }), { undoable: false });
    return id;
  };
  return { store, mk, row };
}
const date = (start: number, includeTime: boolean, end?: number) => ({ date: { _0: { start: fromMs(start), includeTime, ...(end === undefined ? {} : { end: fromMs(end) }) } } });

describe("Seiten mit Datum im Kalender", () => {
  it("bietet Datenbanken mit Datum an, aber keine Aufgabenlisten und keine ohne Datum", () => {
    const { store, mk } = setup();
    const journal = mk("Journal", [{ id: "d", name: "Date", type: "date" }]);
    mk("Tasks", [{ id: "due", name: "Due", type: "date" }], true);
    mk("Chores", [{ id: "when", name: "When", type: "date" }, { id: "ok", name: "Done", type: "checkbox" }]);
    mk("Notes", []);
    const trips = mk("Trips", [{ id: "s", name: "Start", type: "date" }, { id: "x", name: "Deadline", type: "date" }]);
    expect(datedSources(store)).toEqual([
      { databaseID: journal.id, title: "Journal", property: "Date" },
      { databaseID: trips.id, title: "Trips", property: "Deadline" },
    ]);
  });

  it("liefert nur gewählte Datenbanken: Tag, Bereich und Uhrzeit, ohne Vorlagen und außerhalb des Fensters", () => {
    const { store, mk, row } = setup();
    const journal = mk("Journal", [{ id: "d", name: "Date", type: "date" }]);
    const other = mk("Reading", [{ id: "d", name: "Date", type: "date" }]);
    const single = row(journal.id, "Review of the year", { d: date(base, false) });
    const range = row(journal.id, "Retreat", { d: date(base + day, false, base + 3 * day) });
    const timed = row(journal.id, "Call", { d: date(base + 10 * hour, true) });
    row(journal.id, "Template", { d: date(base, false) }, { isTemplate: true });
    row(journal.id, "Long ago", { d: date(base - 30 * day, false) });
    row(journal.id, "No date", {});
    row(other.id, "Book", { d: date(base, false) });

    expect(datedPages(store, base, base + 7 * day, [])).toEqual([]);
    const got = datedPages(store, base, base + 7 * day, [journal.id]);
    expect(got.map((p) => p.rowID)).toEqual([single, timed, range]);
    expect(got[0]).toEqual({ rowID: single, title: "Review of the year", databaseID: journal.id, databaseTitle: "Journal", startMs: base, endMs: base + day, allDay: true });
    // Mit Uhrzeit ohne Ende: eine Stunde. Ein Bereich ohne Uhrzeit endet nach seinem letzten Tag.
    expect(got[1]).toMatchObject({ startMs: base + 10 * hour, endMs: base + 11 * hour, allDay: false });
    expect(got[2]).toMatchObject({ startMs: base + day, endMs: base + 4 * day, allDay: true });
    // Ein Bereich, der ins Fenster hineinragt, zählt.
    expect(datedPages(store, base + 3 * day, base + 4 * day, [journal.id]).map((p) => p.rowID)).toEqual([range]);
    expect(datedPages(store, base, base + day, [journal.id, other.id]).map((p) => p.title).sort()).toEqual(["Book", "Call", "Review of the year"]);
  });
  // Zweite Meinung zu PR 364: + 24 h ließ den 28.3. bis 01:00 des Folgetags dauern und den 31.10. um 23:00 enden.
  it("lässt eine ganztägige Seite am Tag der Zeitumstellung genau diesen Tag belegen", () => {
    const before = process.env.TZ;
    process.env.TZ = "Europe/Vienna";
    try {
      const { store, mk, row } = setup();
      const journal = mk("Journal", [{ id: "d", name: "Date", type: "date" }]);
      for (const [m, d] of [[2, 28], [9, 31]] as const) {
        const start = new Date(2027, m, d).getTime(), next = new Date(2027, m, d + 1).getTime(), after = new Date(2027, m, d + 2).getTime();
        const id = row(journal.id, "Clock change", { d: date(start, false) });
        expect(datedPages(store, start, next, [journal.id]).find((p) => p.rowID === id)).toMatchObject({ startMs: start, endMs: next, allDay: true });
        expect(datedPages(store, next, after, [journal.id]).some((p) => p.rowID === id)).toBe(false);
      }
    } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
  });
});
