// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { createCommands, filterCommands, type PaletteCommand } from "./NewPalette.js";

describe("createCommands", () => {
  it("bietet jede Objektart an und öffnet den Bereich, dem sie gehört", () => {
    const seen: string[] = [];
    const cmds = createCommands(true, (r, kind) => seen.push(`${r.name}:${kind}`), "dev");
    expect(cmds.map((c) => c.title)).toEqual(["New task", "New person", "New company", "New event", "Upload a file", "New agent", "New squad", "New routine", "New plan", "New project"]);
    for (const c of cmds) c.run();
    expect(seen).toEqual(["tasks:task", "customers:person", "customers:company", "calendar:event", "drive:file", "team:agent", "team:squad", "team:routine", "team:plan", "team:project"]);
  });

  it("Aufgaben auch ohne KI (14.12.2026); Beta unverändert", () => {
    expect(createCommands(false, () => {}, "dev").map((c) => c.id)).toContain("new-task");
    // Beta: People, Kalender und Drive sind dort ausgeblendet, die Liste bleibt wie bisher
    expect(createCommands(false, () => {}, "beta")).toEqual([]);
  });
});

describe("filterCommands: Titeltreffer zuerst", () => {
  it("„New agent“ steht vor einem Befehl, der nur über das Stichwort passt", () => {
    const cmds: PaletteCommand[] = [
      { id: "chat", title: "New AI chat", icon: "page", keywords: "agent conversation", run: () => {} },
      { id: "task", title: "New task", icon: "page", run: () => {} },
      { id: "agent", title: "New agent", icon: "page", run: () => {} },
    ];
    expect(filterCommands(cmds, "New agent").map((c) => c.id)).toEqual(["agent", "chat"]);
    expect(filterCommands(cmds, "").map((c) => c.id)).toEqual(["chat", "task", "agent"]);
  });
});
