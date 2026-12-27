// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { onDay, sourceOf } from "./layouts/SystemList.js";
import { fromInputValue, toInputValue } from "./logic/values.js";

const at = (s: string) => fromInputValue(s)!;

it("eine Zeile in zwei Gruppen kommt aus der, in der sie gegriffen wurde (Astra Pro P6-014)", () => {
  const row = { id: "r" }, groups = [{ id: "a", rows: [row] }, { id: "b", rows: [row] }, { id: "c", rows: [] }] as unknown as Parameters<typeof sourceOf>[0];
  expect(sourceOf(groups, "r", "b")).toBe("b");
  // Ohne Angabe, oder wenn sie dort nicht mehr steht: die erste.
  expect(sourceOf(groups, "r", undefined)).toBe("a");
  expect(sourceOf(groups, "r", "c")).toBe("a");
  expect(sourceOf(groups, "x", "a")).toBeUndefined();
});

describe("anderer Tag aus der iPhone-App", () => {
  it("setzt den ersten Tag ohne Uhrzeit", () => {
    const d = onDay(undefined, "2026-12-28")!;
    expect(toInputValue(d.start, true)).toBe("2026-12-28T00:00");
    expect(d.includeTime).toBe(false);
  });
  it("behält Uhrzeit und Dauer", () => {
    const d = onDay({ start: at("2026-12-24T09:30"), end: at("2026-12-24T11:00"), includeTime: true }, "2027-01-04")!;
    expect([d.start, d.end!].map((s) => toInputValue(s, true))).toEqual(["2027-01-04T09:30", "2027-01-04T11:00"]);
  });
  it("zählt ganze Tage auch über die Zeitumstellung", () => {
    const d = onDay({ start: at("2026-03-02"), end: at("2026-03-05"), includeTime: false }, "2026-03-27")!;
    expect([d.start, d.end!].map((s) => toInputValue(s, true))).toEqual(["2026-03-27T00:00", "2026-03-30T00:00"]);
  });
  it("lässt Unlesbares liegen", () => { expect(onDay(undefined, "morgen")).toBeUndefined(); });
});
