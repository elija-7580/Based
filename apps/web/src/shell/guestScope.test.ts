// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { goKeyStep } from "./goKeys.js";
import { guestAllowsCommand, guestAllowsKey, guestAllowsRoute, guestAllowsShortcut } from "./guestScope.js";
import { hiddenRoute } from "./hiddenRoute.js";
import { jumpAvailable, workspaceKeys } from "./jumpKeys.js";
import { KEYMAP } from "./keymap.js";
import { quickCommands } from "./quickCommands.js";
import type { Route } from "./router.js";
import { matchCommands, NAV, NAV_COMMANDS, navAvailable, navLayout } from "./sidebarNav.js";

// Ein Gast sieht nur, was mit ihm geteilt ist (Abnahme 22.12.2026). Die Regel steht in guestScope.ts; diese Tests
// prüfen, dass Hülle, Seitenleiste, ⌘K und Tasten sie alle befolgen.
const AREAS: Route[] = [
  { name: "home" }, { name: "tasks" }, { name: "calendar" }, { name: "mail" }, { name: "notifications" }, { name: "library" }, { name: "team" },
  { name: "chat" }, { name: "meetings" }, { name: "customers" }, { name: "apps" }, { name: "app", id: "a" }, { name: "drive" }, { name: "graph" }, { name: "connections" }, { name: "settings" },
  { name: "foryou" }, { name: "templates" }, { name: "calls" }, { name: "coding" },
];

describe("Gast-Tab: nur das Geteilte", () => {
  it("Ansichten: Seiten und ihr Papierkorb, kein Bereich des Besitzers – für den Besitzer ändert sich nichts", () => {
    expect(guestAllowsRoute({ name: "page" }, true)).toBe(true);
    expect(guestAllowsRoute({ name: "trash" }, true)).toBe(true);
    for (const r of AREAS) {
      expect(guestAllowsRoute(r, true), r.name).toBe(false);
      expect(guestAllowsRoute(r, false), r.name).toBe(true);
      // Die Hülle blendet sie aus (und führt auf die geteilte Seite), auch mit AI an.
      expect(hiddenRoute(r, true, () => true, (x) => guestAllowsRoute(x, true)), r.name).toBe(true);
    }
    expect(hiddenRoute({ name: "page", id: "p" }, false, () => true, (x) => guestAllowsRoute(x, true))).toBe(false);
  });

  it("Seitenleiste: kein Eintrag der Icon-Leiste, weder oben noch unten", () => {
    for (const n of NAV) expect(navAvailable(n.id, { advanced: true, ai: true, channel: "dev", guest: true }), n.id).toBe(false);
    expect(navLayout({ pinned: ["graph", "drive"], hidden: [] }, { advanced: true, ai: true, channel: "dev", guest: true })).toEqual({ top: [], footer: [] });
    expect(navLayout({ pinned: [], hidden: [] }, { advanced: false, ai: false, channel: "dev", guest: false }).top).toContain("home");
  });

  it("⌘K: kein Befehl führt in einen Bereich, nichts legt an, keine Einstellung", () => {
    for (const c of NAV_COMMANDS) {
      const first = c.label.split(" ")[0]!;
      expect(matchCommands(first, { ai: true, channel: "dev", guest: true }).map((x) => x.id).filter((id) => id !== "shortcuts"), c.id).toEqual([]);
    }
    expect(matchCommands("keyboard", { ai: true, channel: "dev", guest: true }).map((x) => x.id)).toEqual(["shortcuts"]);
    expect(matchCommands("tasks", { ai: true, channel: "dev", guest: false }).map((x) => x.id)).toContain("tasks");
    const create = [{ id: "page", title: "New page", icon: "page" as const, run: () => undefined }];
    for (const q of ["new page", "companies", "appearance", "routines", "voice notes"]) {
      expect(quickCommands(q, { ai: true, create, channel: "dev", guest: true }), q).toEqual({ create: [], more: [] });
    }
    expect(quickCommands("new page", { ai: true, create, channel: "dev", guest: false }).create.map((c) => c.id)).toEqual(["create:page"]);
  });

  it("Tasten: G + Buchstabe springt nirgends hin, C und ⌘N legen nichts an; suchen, lesen und blättern bleiben", () => {
    for (const n of NAV) {
      if (!n.jump) continue;
      const step = goKeyStep({ prefix: "g" }, n.jump, (id) => jumpAvailable(id, true, "dev", true));
      expect(step.action, n.id).toBeUndefined();
      expect(goKeyStep({ prefix: "g" }, n.jump, (id) => jumpAvailable(id, true, "dev", false)).action, n.id).toEqual({ kind: "jump", id: n.id });
    }
    expect(goKeyStep({ prefix: "g" }, "e", (id) => jumpAvailable(id, true, "dev", true)).action).toBeUndefined();
    expect(guestAllowsCommand("create", true)).toBe(false);
    for (const kind of ["palette", "newPage", "settings", "voiceNote", "reportProblem"] as const) {
      expect(guestAllowsShortcut(kind, true), kind).toBe(false);
      expect(guestAllowsShortcut(kind, false), kind).toBe(true);
    }
    for (const kind of ["quickFind", "find", "findStep", "back", "forward", "openParent", "toggleTheme", "shortcuts", "home"] as const) expect(guestAllowsShortcut(kind, true), kind).toBe(true);
  });

  it("Übersicht der Tasten: nur, was im Gast-Tab gilt", () => {
    const shown = workspaceKeys(true, "dev", true).map((e) => e.id);
    for (const id of ["quickFind", "find", "back", "forward", "toggleTheme", "shortcuts", "go.search", "go.shortcuts", "toggleSidebar"]) expect(shown, id).toContain(id);
    for (const id of ["palette", "newPage", "chat", "settings", "share", "linkObject", "reportProblem", "voiceNote", "go.create", "go.home", "go.tasks", "go.mail", "go.settings", "calendar.new", "tasks.new", "home.idea", "list.move"]) expect(shown, id).not.toContain(id);
    // Kein Eintrag eines Bereichs bleibt übrig.
    expect(workspaceKeys(true, "dev", true).filter((e) => e.scope === "area")).toEqual([]);
    // Der Besitzer sieht alles wie bisher.
    expect(workspaceKeys(true, "dev", false)).toEqual(KEYMAP.filter((e) => guestAllowsKey(e, false)));
    expect(workspaceKeys(true, "dev", false).length).toBe(workspaceKeys(true, "dev").length);
  });
});
