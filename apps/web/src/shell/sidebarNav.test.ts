// BSD-281: Einträge der Seitenleiste – Stammplätze, Coding im Chat, anpinnen/lösen/ausblenden pro
// Gerät, Säubern gespeicherter Werte, ⌘K-Befehle. Seit 22.12.2026 (eine beschriftete Leiste): oben Home, Inbox,
// Chat, Projects, Tasks, Calendar, Mail, Library, Agents; unten Trash, Settings; Graph ohne Stammplatz.
import { describe, expect, it } from "vitest";
import { dailyNavigation, areaParent, cleanNavPrefs, EMPTY_NAV_PREFS, foldRail, hideNav, matchCommands, moveNav, NAV, NAV_COMMANDS, navAvailable, navLayout, navPlace, pinNav, shownLayout, showNav, unpinNav, type NavID } from "./sidebarNav.js";

const basic = { advanced: false }, adv = { advanced: true };
// Defaults without a custom order or personal shortcuts.
// 22.12.2026: eine beschriftete Leiste mit neun Bereichen, auch Projects und Chat.
const TOP = ["home", "notifications", "chat", "projects", "tasks", "calendar", "mail", "library", "team"];
const FOOT = ["search", "trash", "settings"];

describe("Seitenleiste: Einträge", () => {
  it("keeps the same default and personal order when collapsing the sidebar", () => {
    const custom = moveNav(EMPTY_NAV_PREFS, "mail", "top", "tasks", { ...basic, workspace: true });
    for (const prefs of [EMPTY_NAV_PREFS, custom]) {
      expect(navLayout(prefs, { ...basic, workspace: true }).top).toEqual(navLayout(prefs, basic).top);
    }
  });
  it("keeps personal links, order and hidden targets when Chat and Projects become primary", () => {
    const saved = cleanNavPrefs({ order: ["mail", "chat", "home"], pinned: ["drive", "chat"], hidden: ["projects"] });
    expect(navLayout(saved, basic).top).toEqual(["mail", "chat", "home", "notifications", "tasks", "calendar", "library", "team", "drive"]);
    const moved = moveNav(saved, "chat", "footer", "settings", basic);
    expect(navPlace("chat", moved, basic)).toBe("footer");
    expect(navPlace("projects", moved, basic)).toBe("none");
    expect(navLayout(moved, { ...basic, ai: false }).footer).not.toContain("chat");
    expect(areaParent("chat")).toBe("chat");
    expect(areaParent("projects")).toBe("projects");
  });
  it("keeps legacy coding pins out of navigation in both modes", () => {
    expect(navLayout(EMPTY_NAV_PREFS, basic)).toEqual({ top: TOP, footer: FOOT });
    expect(navPlace("calendar", EMPTY_NAV_PREFS, basic)).toBe("top");
    expect(NAV.find((n) => n.id === "team")?.name).toBe("Agents");
    expect(navPlace("coding", EMPTY_NAV_PREFS, basic)).toBe("none");
    expect(navPlace("graph", EMPTY_NAV_PREFS, adv)).toBe("none");
    expect(navLayout(pinNav(EMPTY_NAV_PREFS, "coding"), basic).top).not.toContain("coding");
    expect(navLayout(EMPTY_NAV_PREFS, adv).top).toEqual(TOP);
    expect(navLayout(pinNav(EMPTY_NAV_PREFS, "coding"), adv).top).toEqual(TOP);
    expect(areaParent("coding")).toBe("coding");
  });

  it("anpinnen holt Einträge nach oben (auch aus dem Fuß), lösen bringt sie an den Stammplatz zurück", () => {
    let p = pinNav(EMPTY_NAV_PREFS, "graph");
    p = pinNav(p, "trash");
    expect(navLayout(p, basic)).toEqual({ top: [...TOP, "graph", "trash"], footer: ["search", "settings"] });
    p = unpinNav(p, "trash");
    expect(navLayout(p, basic).footer).toEqual(FOOT);
    p = unpinNav(p, "graph");
    expect(navPlace("graph", p, basic)).toBe("none");
    // was oben seinen Stammplatz hat, wird nicht zusätzlich angepinnt und bleibt beim Lösen oben
    expect(pinNav(EMPTY_NAV_PREFS, "tasks")).toEqual(EMPTY_NAV_PREFS);
    expect(navPlace("tasks", unpinNav(EMPTY_NAV_PREFS, "tasks"), basic)).toBe("top");
  });

  it("ausblenden und wieder zeigen; Einträge ohne Stammplatz kommen beim Zeigen oben hin", () => {
    let p = hideNav(EMPTY_NAV_PREFS, "home");
    p = hideNav(p, "trash");
    expect(navLayout(p, basic)).toEqual({ top: TOP.filter(id => id !== "home"), footer: ["search", "settings"] });
    p = showNav(p, "home");
    p = showNav(p, "graph");
    expect(navLayout(p, basic)).toEqual({ top: [...TOP, "graph"], footer: ["search", "settings"] });
    expect(navPlace("graph", hideNav(p, "graph"), basic)).toBe("none");
    expect(navLayout(showNav(p, "trash"), basic).footer).toEqual(FOOT);
  });

  it("gespeicherte Wahl wird gesäubert", () => {
    expect(cleanNavPrefs(undefined)).toEqual(EMPTY_NAV_PREFS);
    expect(cleanNavPrefs({ pinned: ["graph", "nope", "graph", 3, "trash"], hidden: ["trash"] })).toEqual({ pinned: ["graph"], hidden: ["trash"] });
  });

  it("⌘K: Befehle nach Wortanfang und Suchwort, Coding immer, leere Eingabe keine", () => {
    expect(matchCommands("")).toEqual([]);
    expect(matchCommands("ta").map((c) => c.id)).toEqual(["tasks"]);
    expect(matchCommands("graph").map((c) => c.id)).toEqual(["graph"]);
    expect(matchCommands("meet").map((c) => c.id)).toEqual(["meetings", "meeting"]);
    expect(matchCommands("cod").map((c) => c.id)).toEqual(["coding"]);
    expect(matchCommands("prefer").map((c) => c.id)).toEqual(["settings"]);
  });

  it("⌘K: Calendar über Name und Suchwörter; Team heißt Agents und bleibt über „team“ und „automations“ erreichbar", () => {
    expect(matchCommands("cal").map((c) => c.id)).toEqual(["calendar", "meetings"]);
    for (const q of ["events", "schedule"]) expect(matchCommands(q).map((c) => c.id), q).toEqual(["calendar"]);
    expect(NAV_COMMANDS.find((c) => c.id === "calendar")?.label).toBe("Calendar");
    expect(NAV_COMMANDS.find((c) => c.id === "team")?.label).toBe("Agents");
    for (const q of ["team", "squads", "routines", "automat"]) expect(matchCommands(q).map((c) => c.id), q).toEqual(["team"]);
    expect(matchCommands("agents").map((c) => c.id)).toEqual(["team", "dashboard", "tasks"]);
  });
});

// Feedback 11. 11.: Die Reihenfolge von Search, Home, Chat … ließ sich nicht ändern.
describe("Seitenleiste: Einträge ziehen", () => {
  it("moves primary and optional entries before a destination or to the end", () => {
    let p = moveNav(EMPTY_NAV_PREFS, "chat", "top", "home", basic);
    expect(navLayout(p, basic)).toEqual({ top: ["chat", ...TOP.filter(id => id !== "chat")], footer: FOOT });
    p = moveNav(p, "chat", "top", undefined, basic);
    expect(navLayout(p, basic).top).toEqual([...TOP.filter(id => id !== "chat"), "chat"]);
    p = moveNav(p, "calendar", "top", "home", basic);
    expect(navLayout(p, basic).top).toEqual(["calendar", "home", "notifications", "projects", "tasks", "mail", "library", "team", "chat"]);
  });

  it("moves between groups and restores hidden or pinned shortcuts", () => {
    let p = moveNav(EMPTY_NAV_PREFS, "trash", "top", "home", basic);
    expect(navLayout(p, basic)).toEqual({ top: ["trash", ...TOP], footer: ["search", "settings"] });
    p = moveNav(p, "home", "footer", "settings", basic);
    expect(navLayout(p, basic).footer).toEqual(["search", "home", "settings"]);
    expect(navPlace("home", p, basic)).toBe("footer");
    expect(navLayout(pinNav(p, "home"), basic).top).toContain("home");
    expect(navLayout(hideNav(p, "home"), basic).footer).toEqual(["search", "settings"]);
  });

  it("keeps footer order when another shortcut is pinned", () => {
    let p = moveNav(EMPTY_NAV_PREFS, "library", "footer", "trash", basic);
    expect(navLayout(p, basic).footer).toEqual(["search", "library", "trash", "settings"]);
    p = moveNav(p, "settings", "footer", "library", basic);
    p = pinNav(p, "graph");
    expect(navLayout(p, basic).top).toEqual([...TOP.filter(id => id !== "library"), "graph"]);
    expect(navLayout(p, basic).footer).toEqual(["search", "settings", "library", "trash"]);
  });

  it("keeps unavailable pins and ignores self drops", () => {
    expect(moveNav(EMPTY_NAV_PREFS, "home", "top", "home", basic)).toBe(EMPTY_NAV_PREFS);
    const p = moveNav(pinNav(EMPTY_NAV_PREFS, "coding"), "chat", "top", "home", basic);
    expect(navLayout(p, basic).top).toEqual(["chat", ...TOP.filter(id => id !== "chat")]);
    expect(navLayout(p, adv).top).toEqual(["chat", ...TOP.filter(id => id !== "chat")]);
  });

  it("keeps all secondary destinations searchable and pinnable", () => {
    for (const id of ["customers", "drive", "connections", "calls", "foryou"] as const) {
      expect(navLayout(showNav(EMPTY_NAV_PREFS, id), basic).top).toEqual([...TOP, id]);
      expect(matchCommands(NAV.find(n => n.id === id)!.name).some(c => c.id === (id === "calls" ? "meetings" : id))).toBe(true);
    }
    for (const q of ["Inbox", "Notifications"]) expect(matchCommands(q)[0]?.id).toBe("notifications");
  });

  it("gespeicherte Werte säubern: unbekannte IDs fallen weg, alte Werte ohne Reihenfolge bleiben gültig", () => {
    expect(cleanNavPrefs({ pinned: ["tasks"], hidden: [], order: ["chat", "nope", "search"], lowered: ["home", "x"], footerOrder: [] })).toEqual({ pinned: ["tasks"], hidden: [], lowered: ["home"], order: ["chat", "search"] });
    expect(cleanNavPrefs({ pinned: ["tasks"], hidden: ["chat"] })).toEqual({ pinned: ["tasks"], hidden: ["chat"] });
    // alte Wahl von vor dem 11.12.: Tasks und Library waren angepinnt – beide stehen jetzt ohnehin oben, nichts doppelt
    expect(navLayout(cleanNavPrefs({ pinned: ["tasks", "library"], hidden: [] }), basic)).toEqual({ top: TOP, footer: FOOT });
  });
});

describe("AI-Schalter in der Seitenleiste und in ⌘K", () => {
  const off = { advanced: true, ai: false };
  it("ohne AI keine Einträge Chat, Agents, Coding – auch nicht angepinnt; Library, Tasks und Calendar bleiben", () => {
    const p = pinNav(pinNav(EMPTY_NAV_PREFS, "graph"), "coding");
    expect(navLayout(p, off)).toEqual({ top: ["home", "notifications", "tasks", "calendar", "mail", "library", "graph"], footer: FOOT });
    expect(navLayout(p, { advanced: true, ai: true }).top).toEqual([...TOP, "graph"]);
    expect(navAvailable("calendar", off)).toBe(true);
    for (const id of ["chat", "team", "projects", "coding", "foryou"] as const) expect(navAvailable(id, off), id).toBe(false);
    // 14.12.2026: der KI-Schalter blendet Tasks nicht mehr aus
    expect(navAvailable("tasks", off)).toBe(true);
    expect(navAvailable("notifications", off)).toBe(true);
  });
  it("ohne AI keine Befehle für Chat, Agents, Coding und Dashboard (Tasks bleibt, 14.12.2026)", () => {
    expect(matchCommands("chat", { ai: false })).toEqual([]);
    expect(matchCommands("dash", { ai: false })).toEqual([]);
    expect(matchCommands("cod", { ai: false })).toEqual([]);
    expect(matchCommands("agents", { ai: false })).toEqual([]);
    expect(matchCommands("projects", { ai: false })).toEqual([]);
    expect(matchCommands("Inbox", { ai: false })[0]?.id).toBe("notifications");
    expect(matchCommands("ta", { ai: false }).map((c) => c.id)).toEqual(["tasks"]);
    expect(matchCommands("team", { ai: false })).toEqual([]);
    expect(matchCommands("chat").map((c) => c.id)).toContain("chat");
    expect(matchCommands("meet", { ai: false }).map((c) => c.id)).toEqual(["meetings", "meeting"]);
    expect(matchCommands("cal", { ai: false }).map((c) => c.id)).toEqual(["calendar", "meetings"]);
  });
});

describe("BSD-551: ⌘K-Befehl „Show the tour“", () => {
  it("findet sich über „tour“, aber nicht bei der Suche „welcome“ (dort gehört die Seite „Welcome to Based“ nach oben)", () => {
    expect(matchCommands("tour").map((c) => c.id)).toContain("welcomeTour");
    expect(matchCommands("onboarding").map((c) => c.id)).toContain("welcomeTour");
    expect(matchCommands("welcome").map((c) => c.id)).not.toContain("welcomeTour");
  });
});

describe("foldRail: was oben nicht passt, steht hinter „More“", () => {
  const top: NavID[] = ["search", "home", "chat", "library", "tasks", "calendar", "team"];
  it("alles passt: nichts hinter More", () => {
    expect(foldRail(top, 7)).toEqual({ shown: top, more: [] });
    expect(foldRail(top, Infinity).more).toEqual([]);
  });
  it("zu wenig Platz: More zählt als ein Knopf", () => {
    expect(foldRail(top, 5)).toEqual({ shown: ["search", "home", "chat", "library"], more: ["tasks", "calendar", "team"] });
  });
  it("der offene Bereich bleibt sichtbar und tauscht mit dem letzten gezeigten", () => {
    expect(foldRail(top, 5, "calendar")).toEqual({ shown: ["search", "home", "chat", "calendar"], more: ["library", "tasks", "team"] });
    expect(foldRail(top, 5, "home").shown).toEqual(["search", "home", "chat", "library"]);
  });
  it("auch im kleinsten Fenster bleibt ein Bereich neben More", () => {
    expect(foldRail(top, 0).shown).toEqual(["search"]);
  });
});

it("preserves the former People shortcut only for an explicit order or a personal choice", () => {
  const order = ["home", "customers", "library", "notifications", "calendar"];
  const legacy = cleanNavPrefs({ order });
  expect(navLayout(legacy, basic).top.slice(0, order.length)).toEqual(order);
  const removed = cleanNavPrefs(unpinNav(legacy, "customers"));
  expect(navPlace("customers", removed, basic)).toBe("none");
  expect(navPlace("customers", cleanNavPrefs({ order, lowered: ["customers"] }), basic)).toBe("footer");
  expect(navPlace("customers", cleanNavPrefs({ order, hidden: ["customers"] }), basic)).toBe("none");
  expect(navPlace("customers", cleanNavPrefs(showNav(removed, "customers")), basic)).toBe("top");
});

it("Library steht ohne Seitenbaum immer bei den Bereichen, egal was gespeichert ist", () => {
  for (const prefs of [hideNav(EMPTY_NAV_PREFS, "library"), cleanNavPrefs({ pinned: [], hidden: [], lowered: ["library"] })]) {
    const fixed = shownLayout(prefs, { advanced: false, pageTree: false });
    expect(fixed.top).toContain("library");
    expect(fixed.footer).not.toContain("library");
    expect(fixed.libraryFixed).toBe(true);
    const own = shownLayout(prefs, { advanced: false, pageTree: true });
    expect(own.top).not.toContain("library");
    expect(own.libraryFixed).toBe(false);
  }
});

it("offers a daily layout to existing profiles without losing hidden areas or moving settings", () => {
  const before = cleanNavPrefs({ order: ["customers", "tasks"], pinned: ["drive", "graph", "connections"], hidden: ["mail"] });
  const daily = dailyNavigation(before);
  expect(navLayout(daily, basic)).toEqual({ top: ["home","notifications","chat","tasks","projects","calendar","library"], footer: ["team","search","trash","settings"] });
  expect(dailyNavigation(daily)).toEqual(daily);
  expect(before.pinned).toContain("drive");
});
