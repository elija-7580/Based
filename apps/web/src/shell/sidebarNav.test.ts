// BSD-281: Einträge der Seitenleiste – Stammplätze, Coding nur im erweiterten Modus, anpinnen/lösen/ausblenden pro
// Gerät, Säubern gespeicherter Werte, ⌘K-Befehle. Seit 11.12.2026 (Icon-Leiste wie Macro): oben Search, Home, Chat,
// Library, Tasks, Calendar, Agents; unten Trash, Settings; Coding und Graph ohne Stammplatz.
import { describe, expect, it } from "vitest";
import { cleanNavPrefs, EMPTY_NAV_PREFS, foldRail, hideNav, matchCommands, moveNav, NAV, NAV_COMMANDS, navAvailable, navLayout, navPlace, pinNav, showNav, unpinNav, type NavID } from "./sidebarNav.js";

const basic = { advanced: false }, adv = { advanced: true };
const TOP = ["search", "home", "chat", "library", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive"];

describe("Seitenleiste: Einträge", () => {
  it("Stammplätze: oben Search, Home, Chat, Library, Tasks, Calendar, Agents; unten Trash, Settings; Coding nur im erweiterten Modus", () => {
    expect(navLayout(EMPTY_NAV_PREFS, basic)).toEqual({ top: TOP, footer: ["trash", "settings"] });
    expect(navPlace("calendar", EMPTY_NAV_PREFS, basic)).toBe("top");
    expect(NAV.find((n) => n.id === "team")?.name).toBe("Agents");
    expect(navPlace("coding", EMPTY_NAV_PREFS, basic)).toBe("none");
    expect(navPlace("graph", EMPTY_NAV_PREFS, adv)).toBe("none");
    expect(navLayout(pinNav(EMPTY_NAV_PREFS, "coding"), basic).top).not.toContain("coding");
    expect(navLayout(pinNav(EMPTY_NAV_PREFS, "coding"), adv).top).toEqual([...TOP, "coding"]);
  });

  it("anpinnen holt Einträge nach oben (auch aus dem Fuß), lösen bringt sie an den Stammplatz zurück", () => {
    let p = pinNav(EMPTY_NAV_PREFS, "graph");
    p = pinNav(p, "trash");
    expect(navLayout(p, basic)).toEqual({ top: [...TOP, "graph", "trash"], footer: ["settings"] });
    p = unpinNav(p, "trash");
    expect(navLayout(p, basic).footer).toEqual(["trash", "settings"]);
    p = unpinNav(p, "graph");
    expect(navPlace("graph", p, basic)).toBe("none");
    // was oben seinen Stammplatz hat, wird nicht zusätzlich angepinnt und bleibt beim Lösen oben
    expect(pinNav(EMPTY_NAV_PREFS, "tasks")).toEqual(EMPTY_NAV_PREFS);
    expect(navPlace("tasks", unpinNav(EMPTY_NAV_PREFS, "tasks"), basic)).toBe("top");
  });

  it("ausblenden und wieder zeigen; Einträge ohne Stammplatz kommen beim Zeigen oben hin", () => {
    let p = hideNav(EMPTY_NAV_PREFS, "chat");
    p = hideNav(p, "trash");
    expect(navLayout(p, basic)).toEqual({ top: ["search", "home", "library", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive"], footer: ["settings"] });
    p = showNav(p, "chat");
    p = showNav(p, "graph");
    expect(navLayout(p, basic)).toEqual({ top: [...TOP, "graph"], footer: ["settings"] });
    expect(navPlace("graph", hideNav(p, "graph"), basic)).toBe("none");
    expect(navLayout(showNav(p, "trash"), basic).footer).toEqual(["trash", "settings"]);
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
    expect(matchCommands("cal").map((c) => c.id)).toEqual(["calendar", "calls"]);
    for (const q of ["events", "schedule"]) expect(matchCommands(q).map((c) => c.id), q).toEqual(["calendar"]);
    expect(NAV_COMMANDS.find((c) => c.id === "calendar")?.label).toBe("Calendar");
    expect(NAV_COMMANDS.find((c) => c.id === "team")?.label).toBe("Agents");
    for (const q of ["team", "squads", "routines", "automat"]) expect(matchCommands(q).map((c) => c.id), q).toEqual(["team"]);
    expect(matchCommands("agents").map((c) => c.id)).toEqual(["dashboard", "tasks", "team"]);
  });
});

// Feedback 11. 11.: Die Reihenfolge von Search, Home, Chat … ließ sich nicht ändern.
describe("Seitenleiste: Einträge ziehen", () => {
  it("oben umsortieren: vor einen Eintrag oder ans Ende", () => {
    let p = moveNav(EMPTY_NAV_PREFS, "chat", "top", "search", basic);
    expect(navLayout(p, basic).top).toEqual(["chat", "search", "home", "library", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive"]);
    p = moveNav(p, "chat", "top", undefined, basic);
    expect(navLayout(p, basic).top).toEqual(["search", "home", "library", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive", "chat"]);
    expect(navLayout(p, basic).footer).toEqual(["trash", "settings"]);
    p = moveNav(p, "calendar", "top", "home", basic);
    expect(navLayout(p, basic).top).toEqual(["search", "calendar", "home", "library", "tasks", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive", "chat"]);
  });

  it("zwischen oben und Fuß: Trash nach oben zwischen Search und Home, Search in den Fuß vor Settings", () => {
    let p = moveNav(EMPTY_NAV_PREFS, "trash", "top", "home", basic);
    expect(navLayout(p, basic)).toEqual({ top: ["search", "trash", "home", "chat", "library", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive"], footer: ["settings"] });
    p = moveNav(p, "search", "footer", "settings", basic);
    const rest = ["trash", "home", "chat", "library", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive"];
    expect(navLayout(p, basic)).toEqual({ top: rest, footer: ["search", "settings"] });
    expect(navPlace("search", p, basic)).toBe("footer");
    // anpinnen holt Search zurück nach oben, ausblenden nimmt ihn ganz heraus
    expect(navLayout(pinNav(p, "search"), basic).top).toContain("search");
    expect(navLayout(pinNav(p, "search"), basic).footer).toEqual(["settings"]);
    expect(navLayout(hideNav(p, "search"), basic)).toEqual({ top: rest, footer: ["settings"] });
  });

  it("im Fuß umsortieren; später Angepinntes kommt hinter die eigene Reihenfolge", () => {
    let p = moveNav(EMPTY_NAV_PREFS, "library", "footer", "trash", basic);
    expect(navLayout(p, basic).footer).toEqual(["library", "trash", "settings"]);
    p = moveNav(p, "settings", "footer", "library", basic);
    expect(navLayout(p, basic)).toEqual({ top: ["search", "home", "chat", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive"], footer: ["settings", "library", "trash"] });
    p = pinNav(p, "graph");
    expect(navLayout(p, basic).top).toEqual(["search", "home", "chat", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive", "graph"]);
    expect(navLayout(p, basic).footer).toEqual(["settings", "library", "trash"]);
  });

  it("auf sich selbst ziehen ändert nichts; Coding bleibt angepinnt, auch wenn es gerade nicht erscheint", () => {
    expect(moveNav(EMPTY_NAV_PREFS, "home", "top", "home", basic)).toBe(EMPTY_NAV_PREFS);
    const p = moveNav(pinNav(EMPTY_NAV_PREFS, "coding"), "chat", "top", "search", basic);
    expect(navLayout(p, basic).top).toEqual(["chat", "search", "home", "library", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive"]);
    expect(navLayout(p, adv).top).toEqual(["chat", "search", "home", "library", "tasks", "calendar", "team", "connections", "mail", "foryou", "notifications", "calls", "customers", "drive", "coding"]);
  });

  it("gespeicherte Werte säubern: unbekannte IDs fallen weg, alte Werte ohne Reihenfolge bleiben gültig", () => {
    expect(cleanNavPrefs({ pinned: ["tasks"], hidden: [], order: ["chat", "nope", "search"], lowered: ["home", "x"], footerOrder: [] })).toEqual({ pinned: ["tasks"], hidden: [], lowered: ["home"], order: ["chat", "search"] });
    expect(cleanNavPrefs({ pinned: ["tasks"], hidden: ["chat"] })).toEqual({ pinned: ["tasks"], hidden: ["chat"] });
    // alte Wahl von vor dem 11.12.: Tasks und Library waren angepinnt – beide stehen jetzt ohnehin oben, nichts doppelt
    expect(navLayout(cleanNavPrefs({ pinned: ["tasks", "library"], hidden: [] }), basic)).toEqual({ top: TOP, footer: ["trash", "settings"] });
  });
});

describe("AI-Schalter in der Seitenleiste und in ⌘K", () => {
  const off = { advanced: true, ai: false };
  it("ohne AI keine Einträge Chat, Tasks, Agents, Coding – auch nicht angepinnt; Library und Calendar bleiben", () => {
    const p = pinNav(pinNav(EMPTY_NAV_PREFS, "graph"), "coding");
    expect(navLayout(p, off)).toEqual({ top: ["search", "home", "library", "calendar", "connections", "mail", "notifications", "calls", "customers", "drive", "graph"], footer: ["trash", "settings"] });
    expect(navLayout(p, { advanced: true, ai: true }).top).toEqual([...TOP, "graph", "coding"]);
    expect(navAvailable("calendar", off)).toBe(true);
    for (const id of ["chat", "tasks", "team", "coding", "foryou"] as const) expect(navAvailable(id, off), id).toBe(false);
    expect(navAvailable("notifications", off)).toBe(true);
  });
  it("ohne AI keine Befehle für Chat, Tasks, Agents, Coding und Dashboard", () => {
    expect(matchCommands("chat", { ai: false })).toEqual([]);
    expect(matchCommands("dash", { ai: false })).toEqual([]);
    expect(matchCommands("cod", { ai: false })).toEqual([]);
    expect(matchCommands("agents", { ai: false })).toEqual([]);
    expect(matchCommands("team", { ai: false })).toEqual([]);
    expect(matchCommands("chat").map((c) => c.id)).toContain("chat");
    expect(matchCommands("meet", { ai: false }).map((c) => c.id)).toEqual(["meetings", "meeting"]);
    expect(matchCommands("cal", { ai: false }).map((c) => c.id)).toEqual(["calendar", "calls"]);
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
