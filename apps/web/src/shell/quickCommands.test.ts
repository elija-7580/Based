// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCommands, type PaletteCommand } from "../components/NewPalette.js";
import { settingsRegistry } from "../screens/settings/registry.js";
import { parseQuickCommand, quickCommands, requestSettingsSection, takeSettingsSection } from "./quickCommands.js";
import { TABS } from "../team/tabs.js";

const off: (() => void)[] = [];
beforeAll(() => {
  const component = () => null;
  off.push(settingsRegistry.register({ id: "appearance", page: "appearance", title: "Appearance", component, keywords: ["Dark mode", "Font"] }));
  off.push(settingsRegistry.register({ id: "main-agent", page: "agents", title: "Main agent", component, ai: true, keywords: ["Budget"] }));
});
afterAll(() => off.forEach((f) => f()));

const create: PaletteCommand[] = [
  { id: "page", title: "New page", icon: "page", keywords: "document note", run: vi.fn() },
  { id: "import", title: "Import…", icon: "library", keywords: "markdown notion", run: vi.fn() },
  ...createCommands(true, vi.fn()),
];
const find = (q: string, ai = true) => { const r = quickCommands(q, { ai, create }); return [...r.create, ...r.more]; };
const labels = (q: string, ai?: boolean) => find(q, ai).map((c) => c.label);

describe("⌘K findet jede Funktion", () => {
  it.each([["new task", "New task"], ["create routine", "New routine"], ["add person", "New person"], ["new kontakt", "New person"], ["new document", "New page"]])("%s → %s, vor den Seiten", (q, label) =>
    expect(quickCommands(q, { ai: true, create }).create[0]?.label).toBe(label));

  it("jeder Reiter von Agents ist unter seinem Namen da und führt dorthin", () => {
    for (const t of TABS.filter((t) => t.id !== "agents")) {
      const hit = find(t.label).find((c) => c.label === t.label);
      expect(hit, t.label).toMatchObject({ noun: "Go to", where: "Agents" });
      expect(parseQuickCommand(hit!.id)).toEqual({ route: { name: "team", tab: t.id } });
    }
  });

  it("andere Wörter führen auch hin", () => {
    expect(labels("automations")[0]).toBe("Routines");
    expect(labels("usage")).toEqual(expect.arrayContaining(["Analytics", "Runtimes"]));
    expect(labels("notion")).toContain("Import…");
    expect(labels("voice")).toContain("Voice notes");
  });

  it("Einstellungen öffnen ihren Abschnitt, genau einmal", () => {
    const hit = find("dark mode")[0]!;
    expect(hit).toMatchObject({ label: "Dark mode", noun: "Setting", where: "Appearance" });
    const target = parseQuickCommand(hit.id)!;
    expect(target).toEqual({ route: { name: "settings", page: "appearance" }, section: { section: "appearance", row: "Dark mode" } });
    requestSettingsSection("appearance");
    expect(takeSettingsSection()).toEqual({ section: "appearance" });
    expect(takeSettingsSection()).toBeUndefined();
  });

  it("„Add a device“ führt zum Knopf, nicht nur auf die Seite", () => {
    const remove = settingsRegistry.register({ id: "sync-server", page: "sync", title: "Based server", component: () => null, keywords: ["Add a device"] });
    try {
      expect(parseQuickCommand(find("add a device").find((c) => c.label === "Add a device")!.id)).toEqual({ route: { name: "settings", page: "pair" } });
    } finally { remove(); }
  });

  it("ohne AI keine Reiter von Agents und keine AI-Einstellungen", () => {
    expect(labels("routines", false)).not.toContain("Routines");
    expect(labels("budget", false)).toEqual([]);
    expect(labels("budget")).toContain("Budget");
  });

  it("ein Buchstabe und leere Eingaben bringen nichts, eine Suche nach Seiten bleibt kurz", () => {
    expect(find("n")).toEqual([]);
    expect(find("  ")).toEqual([]);
    expect(find("e").length + find("welcome").length).toBe(0);
    expect(find("new").length).toBeLessThanOrEqual(9);
  });
});
