// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { describe, expect, it } from "vitest";
import { shareRows, weekRows } from "./monthRoom.js";

it("Woche: so hoch wie ihr vollster Tag, in Grenzen", () => {
  expect(weekRows([0, 0, 1])).toBe(3);
  expect(weekRows([2, 5, 1])).toBe(5);
  expect(weekRows([40, 1])).toBe(7);
});

describe("Platz eines Tages in der Monatsansicht", () => {
  it("zeigt alles, wenn alles passt", () => {
    expect(shareRows(5, 2, 3)).toEqual({ events: 2, tasks: 3 });
    expect(shareRows(3, 0, 0)).toEqual({ events: 0, tasks: 0 });
  });
  it("füllt den Platz, den eine Seite nicht braucht, mit der anderen", () => {
    expect(shareRows(6, 0, 12)).toEqual({ events: 0, tasks: 6 });
    expect(shareRows(6, 9, 0)).toEqual({ events: 6, tasks: 0 });
    expect(shareRows(6, 1, 12)).toEqual({ events: 1, tasks: 5 });
  });
  it("teilt einen vollen Tag, ohne eine Seite zu verdrängen", () => {
    expect(shareRows(6, 9, 12)).toEqual({ events: 4, tasks: 2 });
    expect(shareRows(3, 9, 12)).toEqual({ events: 2, tasks: 1 });
  });
});
