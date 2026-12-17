// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { goKeyStep } from "./goKeys.js";
import { jumpAvailable, workspaceKeys } from "./jumpKeys.js";
import { KEYMAP } from "./keymap.js";
import { listKeyAction } from "./listKeys.js";
import { matchCommands, NAV } from "./sidebarNav.js";

describe("Tasten der Hülle (g, c, /, s)", () => {
  it("g + Buchstabe springt in den Bereich; unbekannte zweite Taste bricht ab und gehört nicht der Hülle", () => {
    const g = goKeyStep({}, "g");
    for (const key of ["i", "n"]) {
      expect(goKeyStep(g.state, key).action).toEqual({ kind: "jump", id: "notifications" });
      expect(goKeyStep(g.state, key, () => false).taken).toBe(false);
    }
    expect(g).toEqual({ state: { prefix: "g" }, taken: true });
    expect(goKeyStep(g.state, "t")).toEqual({ state: {}, action: { kind: "jump", id: "tasks" }, taken: true });
    expect(goKeyStep(g.state, "q")).toEqual({ state: {}, taken: false });
    // ausgeblendete Bereiche (ohne AI) sind kein Ziel
    expect(goKeyStep(g.state, "t", (id) => id !== "tasks").action).toBeUndefined();
  });

  it("c = Create, / = Suche, s s = andere Hälfte, s c = Teilung schließen; sonst nichts", () => {
    expect(goKeyStep({}, "c").action).toEqual({ kind: "create" });
    expect(goKeyStep({}, "/").action).toEqual({ kind: "search" });
    expect(goKeyStep({}, "?").action).toEqual({ kind: "shortcuts" });
    const s = goKeyStep({}, "s").state;
    expect(goKeyStep(s, "s").action).toEqual({ kind: "otherPane" });
    expect(goKeyStep(s, "c").action).toEqual({ kind: "closeSplit" });
    for (const k of ["j", "k", "e", "x", "enter", "escape"]) expect(goKeyStep({}, k), k).toEqual({ state: {}, taken: false });
  });

  it("jeder Sprung-Buchstabe ist einmal vergeben und steht im Register", () => {
    const jumps = NAV.filter((n) => n.jump).map((n) => n.jump!);
    expect(new Set(jumps).size).toBe(jumps.length);
    for (const n of NAV.filter((x) => x.jump)) expect(KEYMAP.find((e) => e.id === "go." + n.id)?.keys, n.id).toBe("G " + n.jump!.toUpperCase());
  });
});

describe("Tasten in Listen (listKeys)", () => {
  const key = (k: string, more = {}) => ({ key: k, ...more });
  it("j/k und Pfeile bewegen, bleiben an den Enden; ohne Auswahl beginnt beides oben", () => {
    expect(listKeyAction(key("j"), -1, 3)).toEqual({ kind: "move", index: 0 });
    expect(listKeyAction(key("k"), -1, 3)).toEqual({ kind: "move", index: 0 });
    expect(listKeyAction(key("ArrowDown"), 2, 3)).toEqual({ kind: "move", index: 2 });
    expect(listKeyAction(key("K"), 1, 3)).toEqual({ kind: "move", index: 0 });
    expect(listKeyAction(key("End"), 0, 3)).toEqual({ kind: "move", index: 2 });
    expect(listKeyAction(key("j"), -1, 0)).toBeUndefined();
  });
  it("Enter öffnet, ⌥Enter daneben, e erledigt, x wählt, Esc hebt auf – nur mit Auswahl; nichts mit ⌘/Strg", () => {
    expect(listKeyAction(key("Enter"), 1, 3)).toEqual({ kind: "open", beside: false });
    expect(listKeyAction(key("Enter", { altKey: true }), 1, 3)).toEqual({ kind: "open", beside: true });
    expect(listKeyAction(key("e"), 1, 3)).toEqual({ kind: "done" });
    expect(listKeyAction(key("x"), 1, 3)).toEqual({ kind: "toggle" });
    expect(listKeyAction(key("Escape"), 1, 3)).toEqual({ kind: "clear" });
    for (const k of ["Enter", "e", "x", "Escape"]) expect(listKeyAction(key(k), -1, 3), k).toBeUndefined();
    expect(listKeyAction(key("e", { metaKey: true }), 1, 3)).toBeUndefined();
  });
});

it("offers the same destination keys in search, the chord hint and the current build", () => {
  for (const channel of ["dev", "beta"] as const) for (const ai of [false, true]) {
    const shown = workspaceKeys(ai, channel).map(e => e.id);
    for (const entry of KEYMAP.filter(e => e.id.startsWith("go.") && e.keys.startsWith("G "))) {
      const id = entry.id.slice(3);
      const key = entry.keys.slice(2).toLowerCase();
      const jump = goKeyStep({ prefix: "g" }, key, dest => jumpAvailable(dest, ai, channel));
      const searchable = matchCommands(entry.label, { ai, channel }).some(command => command.id === id);
      expect(searchable, entry.label).toBe(shown.includes(entry.id));
      if (shown.includes(entry.id)) expect(jump.action).toEqual({ kind: "jump", id });
      else expect(jump.taken).toBe(false);
    }
    if (channel === "beta") expect(shown).not.toContain("go.graph");
    if (channel === "dev") expect(shown).toEqual(expect.arrayContaining(["go.graph", "go.meetings", "go.customers", "go.tasks"]));
    if (!ai) for (const id of ["coding", "chat", "team", "foryou"]) expect(shown).not.toContain("go." + id);
  }
});
