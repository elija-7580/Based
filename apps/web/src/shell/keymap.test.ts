import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACTION_KEYS, codeOf, comboAccelerator, parseCombo, RESERVED_ACTIONS } from "@based/ui";
import { areaOf, firstCombo, groupKeymap, hudFor, KEY_GROUPS, KEYMAP, listSupport, menuEntries, scopeOf, searchKeymap, visibleEntries } from "./keymap.js";
import { matchShortcut } from "./shortcuts.js";

/** Tastendruck (Mac) zu einer Kombination des Registers. */
function press(text: string) {
  const c = parseCombo(text);
  return { key: c.shift && c.key === "/" ? "?" : c.key, code: codeOf(c.key) ?? "", metaKey: c.mod, ctrlKey: c.ctrl, shiftKey: c.shift, altKey: c.alt };
}

describe("Tastatur-Register", () => {
  it("hat eindeutige Kennungen und nur bekannte Abschnitte", () => {
    const ids = KEYMAP.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Tasten eines Bereichs (scope „area“) stehen unter dem Namen des Bereichs
    for (const e of KEYMAP) expect(e.scope === "area" ? [e.area] : KEY_GROUPS).toContain(e.group);
  });

  it("nennt die Tasten von Home für eine Idee und die Nachfrage an einen Lauf", () => {
    const home = Object.fromEntries(KEYMAP.filter((e) => e.area === "Home").map((e) => [e.id, e.keys]));
    expect(home).toMatchObject({ "home.idea": "Q", "home.followUp": "F" });
  });

  it("an einer Stelle liegt keine Taste doppelt", () => {
    // Bereiche (scope „area“) dürfen dieselbe Taste je für sich belegen
    const place = (e: (typeof KEYMAP)[number]) => (e.scope === "area" ? `area:${e.area}` : e.scope);
    for (const scope of new Set(KEYMAP.map(place))) {
      const seen = new Map<string, string>();
      for (const e of KEYMAP.filter((x) => place(x) === scope)) for (const k of e.keys.split(" / ")) {
        expect(seen.get(k), `${scope}: ${k} bei ${e.id} und ${seen.get(k)}`).toBeUndefined();
        seen.set(k, e.id);
      }
    }
  });

  it("dieselbe Handlung hat in jedem Bereich dieselbe Taste, und keiner nimmt sie für etwas anderes", () => {
    const reserved = new Map(RESERVED_ACTIONS.map((a) => [ACTION_KEYS[a] as string, a]));
    for (const e of KEYMAP) {
      const combos = e.keys.split(" / ");
      if (e.action && e.id !== "action.undo") expect(combos, e.id).toContain(ACTION_KEYS[e.action]);
      // Das Whiteboard ist eine Zeichenfläche mit den üblichen Werkzeugtasten (E = Radierer).
      if (e.scope !== "area" || e.area === "Whiteboard") continue;
      for (const k of combos) if (reserved.has(k)) expect(e.action, `${e.area}: ${k} heißt überall „${reserved.get(k)}“, bei ${e.id} aber „${e.label}“`).toBe(reserved.get(k));
    }
  });

  it("die App-Kürzel im Register lösen genau ihre Aktion aus (shortcuts.ts)", () => {
    const kinds: Record<string, string> = {
      voiceNote: "voiceNote", quickFind: "quickFind", palette: "palette", newPage: "newPage", settings: "settings", shortcuts: "shortcuts", toggleTheme: "toggleTheme",
      reportProblem: "reportProblem", back: "back", forward: "forward", openParent: "openParent", home: "home", focusSidebar: "focusSidebar",
      find: "find", findNext: "findStep", findPrevious: "findStep", newTab: "newTab", closeTab: "closeTab", nextTab: "cycleTab", previousTab: "cycleTab",
    };
    for (const [id, kind] of Object.entries(kinds)) {
      const e = KEYMAP.find((x) => x.id === id)!;
      expect(e, id).toBeDefined();
      expect(matchShortcut(press(firstCombo(e)))?.kind, id).toBe(kind);
    }
    expect(matchShortcut(press("Mod+1"))).toEqual({ kind: "tab", index: 0 });
    expect(matchShortcut(press("Mod+0"))).toBeUndefined();
    // ⌘/ gehört dem Editor (Blockmenü), nur ⇧⌘/ öffnet die Übersicht
    expect(matchShortcut(press("Mod+/"))).toBeUndefined();
  });

  it("sucht in Beschriftung und Abschnitt und gruppiert in fester Reihenfolge", () => {
    const all = visibleEntries({ ai: false });
    expect(all.some((e) => e.id === "chat")).toBe(false);
    expect(searchKeymap(all, "tab close").map((e) => e.id)).toEqual(["closeTab"]);
    expect(searchKeymap(all, "database copy").map((e) => e.id)).toEqual(["db.copy"]);
    // feste Abschnitte zuerst, danach die Bereiche mit eigenen Tasten (scope "area")
    expect(groupKeymap(all).map((g) => g.group).slice(0, KEY_GROUPS.length)).toEqual([...KEY_GROUPS]);
    expect(groupKeymap(all).map((g) => g.group)).toContain("Connections");
    expect(groupKeymap(all).map((g) => g.group)).toContain("Notifications");
  });

  it("erkennt die Stelle am Fokus", () => {
    const el = (...hits: string[]) => ({ closest: (sel: string) => (hits.some((h) => sel.includes(h)) ? {} : null) });
    expect(scopeOf(null)).toBe("global");
    expect(scopeOf(el("nav.sidebar"))).toBe("sidebar");
    expect(scopeOf(el("[data-editable-id]", "[data-testid=block-editor]"))).toBe("editor");
    expect(scopeOf(el("[data-testid=block-editor]"))).toBe("blocks");
    expect(scopeOf(el("[role$=grid]", "[data-testid=block-editor]"))).toBe("database");
    expect(scopeOf(el(".bx2-cell", "[data-testid=block-editor]"))).toBe("table");
    expect(scopeOf(el("[role=menu]", "[role$=grid]"))).toBe("menu");
    // Codex-Review F24: die Fläche des Graphen hat eigene Tasten in Übersicht und Kurzanzeige
    expect(scopeOf(el("[data-testid=graph-canvas]"))).toBe("graph");
    expect(hudFor("graph", { ai: false })[0]!.entries.map((e) => e.id)).toContain("graph.fit");
  });

  it("Kurzanzeige: erst die Stelle, dann das Wichtigste von überall; kurz genug für eine Leiste", () => {
    const hud = hudFor("database", { ai: true });
    expect(hud.map((g) => g.title)).toEqual(["In a database table", "Everywhere"]);
    for (const scope of ["global", "sidebar", "editor", "blocks", "database", "table", "menu", "graph"] as const) {
      const groups = hudFor(scope, { ai: true });
      expect(groups[0]!.entries.length, scope).toBeGreaterThan(0);
      expect(groups.reduce((n, g) => n + g.entries.length, 0), scope).toBeLessThanOrEqual(14);
    }
  });

  it("Kurzanzeige in Listen nennt nur, was die Liste kann (Codex-Review F10)", () => {
    const host = (v: string) => ({ closest: () => ({ getAttribute: () => v }) });
    const ids = (v: string) => hudFor("list", { ai: false, list: listSupport(host(v)) })[0]!.entries.map((e) => e.id);
    expect(ids("")).toContain("list.open");
    expect(ids("")).not.toContain("list.done");
    expect(ids("")).not.toContain("list.select");
    expect(ids("open done select")).toEqual(expect.arrayContaining(["list.open", "list.done", "list.select", "list.clear"]));
    expect(ids("open done select")).not.toContain("list.beside");
    expect(listSupport({ closest: () => null })).toBeUndefined();
  });

  it("das Register nennt jeden Reiter von Agents mit seiner Ziffer (Codex-Review F11)", () => {
    const tabs = KEYMAP.find((e) => e.id === "team.tabs")!;
    expect(tabs.keys.split(" / ")).toHaveLength(9);
    expect(tabs.label).toContain("Memory");
  });

  it("das Mac-Menü (lib.rs) nennt genau die Menü-Einträge des Registers, mit denselben Tasten", () => {
    const rs = readFileSync(new URL("../../../desktop/src-tauri/src/menu.rs", import.meta.url), "utf8");
    const found = [...rs.matchAll(/command\(app, "([^"]+)", "([^"]+)", "([^"]+)"\)/g)].map((m) => ({ id: m[1]!, label: m[2]!, accel: m[3]!.replace(/\\\\/g, "\\") }));
    const want = Object.values(menuEntries()).flat().map((e) => ({ id: e.id, label: e.menuLabel ?? e.label, accel: comboAccelerator(firstCombo(e)) }));
    const byID = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect([...found].sort(byID)).toEqual([...want].sort(byID));
    // Reihenfolge je Menü wie im Register
    for (const [menu, entries] of Object.entries(menuEntries())) {
      const block = new RegExp(`let ${menu.toLowerCase()}_menu = [\\s\\S]*?\\)\\?;`).exec(rs)?.[0] ?? "";
      const order = [...block.matchAll(/command\(app, "([^"]+)"/g)].map((m) => m[1]);
      expect(order, menu).toEqual(entries.map((e) => e.id));
    }
  });
});

it("scopes chat navigation and approval shortcuts to their own controls", () => {
  const hints = (selector: string) => hudFor(scopeOf({ closest: s => s === selector }), { ai: true })[0]!.entries.map(e => e.keys);
  expect(hints("[data-chat-results]")).toEqual(["Enter", "ArrowDown"]);
  expect(hints("[data-squad-approval]")).toEqual(["Y", "D"]);
});

describe("Audit A-R4: Anzeige und Suche passen zur Stelle", () => {
  const at = (...sel: string[]) => ({ closest: (s: string) => (sel.some((x) => s.split(", ").includes(x)) ? {} : null) });

  it("A07: Balken im Kalender und in der Zeitleiste zeigen Öffnen, Menü und Datumstasten, keine Tabellenbefehle", () => {
    const scope = scopeOf(at(".dbui-tl-bar", "[role$=grid]", "[data-row-id]"));
    expect(scope).toBe("dates");
    const ids = hudFor(scope, { ai: true })[0]!.entries.map((e) => e.id);
    expect(ids).toContain("dates.open");
    expect(ids).toContain("dates.menu");
    expect(ids.some((id) => id.startsWith("db."))).toBe(false);
    expect(scopeOf(at("[data-row-id]"))).toBe("cards");
  });

  it("A08: in Mail und Agents nennt die Anzeige die Tasten des Bereichs", () => {
    const host = { closest: (s: string) => (s === "[data-key-area]" ? { getAttribute: () => "Mail" } : null) };
    expect(areaOf(host)).toBe("Mail");
    const mail = hudFor("list", { ai: true, area: "Mail" }).find((g) => g.title === "Mail")!.entries.map((e) => e.id);
    expect(mail).toContain("mail.reply");
    const agents = hudFor("global", { ai: true, area: "Agents" }).find((g) => g.title === "Agents")!.entries.map((e) => e.id);
    expect(agents).toEqual(expect.arrayContaining(["team.run", "team.planStart"]));
  });

  it("A11: Suche findet Tasten in jeder Schreibweise", () => {
    const find = (q: string) => searchKeymap(visibleEntries({ ai: true }), q).map((e) => e.id);
    expect(find("Shift+F10")).toContain("db.menu");
    expect(find("Mod+K")).toContain("quickFind");
    expect(find("⌘K")).toContain("quickFind");
    expect(find("cmd+k")).toContain("quickFind");
    expect(find("Mod+Enter")).toContain("mail.send");
    expect(find("search")).toContain("quickFind");
  });

  it("A12: Woche, Heute, Plan- und Projekt-Bearbeiten stehen im Register", () => {
    const ids = KEYMAP.map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining(["calendar.week", "calendar.today", "team.planEdit", "project.edit"]));
  });
});

it("keeps the Mac global voice shortcut in sync with the register and the main window", () => {
  const voice = KEYMAP.find(e => e.id === "voiceNote")!;
  const shell = readFileSync(new URL("../../../desktop/src-tauri/src/lib.rs", import.meta.url), "utf8");
  expect(shell).toContain(`on_shortcut("${comboAccelerator(firstCombo(voice))}"`);
  expect(shell).toContain('emit("desktop://voice-note"');
  expect(matchShortcut(press("Mod+Shift+M"))).toBeUndefined();
});
