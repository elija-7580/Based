// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { viewKeyHints } from "./viewKeys.js";

describe("viewKeyHints (Audit A20)", () => {
  it("Tabelle bearbeitet mit Enter, Board und Kalender öffnen damit", () => {
    expect(viewKeyHints("table").find((h) => h.keys === "Enter")?.label).toBe("edit");
    expect(viewKeyHints("board").find((h) => h.keys === "Enter")?.label).toBe("open");
    expect(viewKeyHints("timeline").find((h) => h.keys === "Enter")?.label).toBe("open");
    expect(viewKeyHints("chart").find((h) => h.keys === "Enter")?.label).toBe("show rows");
  });
  it("Ansichten ohne eigene Tasten zeigen keine Leiste", () => {
    expect(viewKeyHints("form")).toEqual([]);
    expect(viewKeyHints("dashboard")).toEqual([]);
  });
});
