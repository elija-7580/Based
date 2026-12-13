// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { createCommands } from "./NewPalette.js";

describe("createCommands", () => {
  it("bietet jede Objektart an und öffnet den Bereich, dem sie gehört", () => {
    const seen: string[] = [];
    const cmds = createCommands(true, (r, kind) => seen.push(`${r.name}:${kind}`), "dev");
    expect(cmds.map((c) => c.title)).toEqual(["New task", "New person", "New company", "New event", "Upload a file"]);
    for (const c of cmds) c.run();
    expect(seen).toEqual(["tasks:task", "customers:person", "customers:company", "calendar:event", "drive:file"]);
  });

  it("ohne KI keine Aufgabe (Tasks gehört zu den KI-Bereichen)", () => {
    expect(createCommands(false, () => {}, "dev").map((c) => c.id)).not.toContain("new-task");
    // Beta: People, Kalender und Drive sind dort ausgeblendet, die Liste bleibt wie bisher
    expect(createCommands(false, () => {}, "beta")).toEqual([]);
  });
});
