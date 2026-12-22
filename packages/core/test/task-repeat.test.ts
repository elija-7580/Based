// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme 22.12.2026: Wiederholung von Aufgaben – das Feld „Repeat“ entsteht erst beim ersten Setzen (additiv, feste
// Kennungen im Tracker des Bereichs), der nächste Termin wird aus dem Kalendertag gerechnet.
import { describe, expect, it } from "vitest";
import {
  MemoryPersistence, WorkspaceStore, addProperty, addRow, createDatabase, createTaskTracker, ensureWorkspaceTasks, nextRepeatDay, repeatProperty, setTaskRepeat,
  taskRepeat, TASK_REPEATS, valueCase,
} from "../src/index.js";

const newStore = (node = "t") => new WorkspaceStore({ node, persistence: new MemoryPersistence() });

describe("nextRepeatDay", () => {
  it("täglich, werktags, wöchentlich", () => {
    expect(nextRepeatDay("2026-12-22", "Daily")).toBe("2026-12-23");
    expect(nextRepeatDay("2026-12-31", "Daily")).toBe("2027-01-01");
    expect(nextRepeatDay("2026-12-25", "Weekdays")).toBe("2026-12-28"); // Freitag → Montag
    expect(nextRepeatDay("2026-12-26", "Weekdays")).toBe("2026-12-28"); // Samstag → Montag
    expect(nextRepeatDay("2026-12-22", "Weekdays")).toBe("2026-12-23");
    expect(nextRepeatDay("2026-12-22", "Weekly")).toBe("2026-12-29");
  });

  it("monatlich und jährlich: der Tag bleibt, sonst der letzte des Monats", () => {
    expect(nextRepeatDay("2026-12-22", "Monthly")).toBe("2027-01-22");
    expect(nextRepeatDay("2027-01-31", "Monthly")).toBe("2027-02-28");
    expect(nextRepeatDay("2028-01-31", "Monthly")).toBe("2028-02-29");
    expect(nextRepeatDay("2026-12-22", "Yearly")).toBe("2027-12-22");
    expect(nextRepeatDay("2028-02-29", "Yearly")).toBe("2029-02-28");
  });

  it("ungültiger Tag: nichts", () => {
    expect(nextRepeatDay("2026-02-30", "Daily")).toBeUndefined();
    expect(nextRepeatDay("soon", "Weekly")).toBeUndefined();
  });
});

describe("setTaskRepeat", () => {
  it("legt das Feld erst beim ersten Setzen an; ein Undo-Schritt; Entfernen leert nur den Wert", () => {
    const s = newStore();
    const t = ensureWorkspaceTasks(s)!;
    const before = s.databases.get(t.databaseID)!.properties.map((p) => p.id);
    expect(repeatProperty(s.databases.get(t.databaseID)!)).toBeUndefined();
    const row = addRow(s, t.databaseID, { title: "Water the plants" })!;
    expect(setTaskRepeat(s, row, "Weekly")).toBe(true);
    const db = s.databases.get(t.databaseID)!;
    const prop = repeatProperty(db)!;
    expect(prop).toMatchObject({ name: "Repeat", type: "select" });
    expect(prop.options!.map((o) => o.name)).toEqual([...TASK_REPEATS]);
    // additiv: die bisherigen Felder stehen unverändert davor
    expect(db.properties.map((p) => p.id)).toEqual([...before, prop.id]);
    expect(taskRepeat(s.blocks.get(row)!, db)).toBe("Weekly");

    s.undo();
    expect(repeatProperty(s.databases.get(t.databaseID)!)).toBeUndefined();
    expect(s.blocks.get(row)!.values?.[prop.id]).toBeUndefined();
    s.redo();
    expect(taskRepeat(s.blocks.get(row)!, s.databases.get(t.databaseID)!)).toBe("Weekly");

    expect(setTaskRepeat(s, row, "Monthly")).toBe(true);
    expect(repeatProperty(s.databases.get(t.databaseID)!)!.options).toHaveLength(TASK_REPEATS.length);
    expect(taskRepeat(s.blocks.get(row)!, s.databases.get(t.databaseID)!)).toBe("Monthly");
    expect(setTaskRepeat(s, row, undefined)).toBe(true);
    expect(taskRepeat(s.blocks.get(row)!, s.databases.get(t.databaseID)!)).toBeUndefined();
    expect(repeatProperty(s.databases.get(t.databaseID)!)).toBeDefined();
  });

  it("Tracker des Bereichs: zwei Geräte legen dasselbe Feld mit denselben Optionen an", () => {
    const a = newStore("a"), b = newStore("b");
    for (const s of [a, b]) {
      const t = ensureWorkspaceTasks(s)!;
      setTaskRepeat(s, addRow(s, t.databaseID, { title: "x" })!, s === a ? "Daily" : "Yearly");
    }
    const [pa, pb] = [a, b].map((s) => repeatProperty(s.databases.get(ensureWorkspaceTasks(s)!.databaseID)!)!);
    expect(pa!.id).toBe(pb!.id);
    expect(pa!.options!.map((o) => o.id)).toEqual(pb!.options!.map((o) => o.id));
  });

  it("ein eigenes Auswahl-Feld „Repeat“ wird benutzt, fehlende Optionen kommen dazu; andere Datenbanken bleiben unberührt", () => {
    const s = newStore();
    const c = createTaskTracker(s, { parent: "w" });
    const own = addProperty(s, c.databaseID, "repeat", "select")!;
    const row = addRow(s, c.databaseID, { title: "x" })!;
    expect(setTaskRepeat(s, row, "Daily")).toBe(true);
    const db = s.databases.get(c.databaseID)!;
    expect(repeatProperty(db)!.id).toBe(own);
    expect(db.properties.filter((p) => p.name.toLowerCase() === "repeat")).toHaveLength(1);
    expect(repeatProperty(db)!.options!.map((o) => o.name)).toEqual(["Daily"]);
    expect(valueCase(s.blocks.get(row)!.values?.[own])?.[0]).toBe("select");

    const plain = createDatabase(s, { parent: "w" });
    const other = addRow(s, plain.databaseID, { title: "y" })!;
    expect(setTaskRepeat(s, other, "Daily")).toBe(false);
    expect(repeatProperty(s.databases.get(plain.databaseID)!)).toBeUndefined();
  });
});
