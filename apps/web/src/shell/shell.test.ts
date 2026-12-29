import { buildOutline, createPage, createTeamspace, MemoryPersistence, setFavorite, WorkspaceStore } from "@based/core";
import { describe, expect, it, vi } from "vitest";
import { backSteps } from "./backSteps.js";
import { browserTabsStorage, History, routeFromHash, routeToHash, type Route, type SavedTabs, type TabsStorage } from "./router.js";
import { ancestorsInOutline, dropZone, flattenSidebar, openPages, pickRows, recentRows, rowIndexOf, steadyRecent } from "./sidebarModel.js";

// Passing undefined selects browserTabsStorage(), shared between tests on Node 26.

function outline() {
  const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "n" });
  const t = createTeamspace(s, "Team");
  const a = createPage(s, { title: "A" });
  const b = createPage(s, { parent: a, title: "B" });
  const c = createPage(s, { parent: b, title: "C" });
  const d = createPage(s, { section: { kind: "teamspace", id: t }, title: "D" });
  setFavorite(s, [b], true);
  return { o: buildOutline(s), a, b, c, d, t };
}

// Passing undefined selects browserTabsStorage(), shared across tests on Node with Web Storage.
const isolatedTabs: TabsStorage = { load: () => undefined, save: () => undefined };

describe("Seitenleisten-Zeilen", () => {
  it("eigene Apps stehen ganz oben, klappen zu, fehlen beim Gast und ohne Apps", () => {
    const o = { ...outline().o, apps: [{ id: "x1", name: "Sales", icon: "chart" }, { id: "x2", name: "Team", icon: "people" }] };
    const kinds = (...a: Parameters<typeof flattenSidebar> extends [unknown, ...infer R] ? R : never) => flattenSidebar(o, ...a).map((r) => r.kind);
    expect(kinds(new Set()).slice(0, 4)).toEqual(["header", "app", "app", "header"]);
    expect(kinds(new Set(), new Set(["apps"])).slice(0, 2)).toEqual(["header", "header"]);
    expect(kinds(new Set(), new Set(), { guest: true })).not.toContain("app");
    expect(flattenSidebar({ ...o, apps: [] }, new Set())[0]).toMatchObject({ label: "Favorites" });
  });

  it("Adressen eigener Apps: App, Seite und gewählte Zeile kommen unverändert zurück", () => {
    for (const r of [{ name: "apps" }, { name: "app", id: "a-1/x" }, { name: "app", id: "a", page: "p" }, { name: "app", id: "a", page: "p", row: "r ö" }] as Route[]) expect(routeFromHash("#" + routeToHash(r))).toEqual(r);
  });

  it("zugeklappt: Abschnitte und oberste Seiten", () => {
    const { o, a, b, d } = outline();
    const rows = flattenSidebar(o, new Set());
    expect(rows.map((r) => (r.kind === "header" ? "#" + r.label : r.kind === "teamspace" ? "ts:" + r.name : r.kind === "page" ? r.id : "-")))
      .toEqual(["#Favorites", b, "#Teamspaces", "ts:Team", d, "#Private", a]);
    // Seiten eines Teamspaces sind unter ihm eingerückt
    expect(rows.find((r) => r.kind === "page" && r.id === d)).toMatchObject({ depth: 1 });
    expect(rows.find((r) => r.kind === "teamspace")).toMatchObject({ count: 1, collapsed: false });
  });

  it("BSD-235 Gast: ein Abschnitt „Shared with you“ ohne „+“, keine Teamspaces", () => {
    const { o, a, b, d } = outline();
    const rows = flattenSidebar(o, new Set(), new Set(), { guest: true });
    expect(rows.map((r) => (r.kind === "header" ? "#" + r.label : r.kind === "page" ? r.id : r.kind))).toEqual(["#Favorites", b, "#Shared with you", a, d]);
    const head = rows.find((r) => r.kind === "header" && r.label === "Shared with you");
    expect(head && "section" in head ? head.section : undefined).toBeUndefined();
  });

  it("aufgeklappt bis zur leeren Seite; Abschnitte zuklappbar", () => {
    const { o, a, b, c, t } = outline();
    const rows = flattenSidebar(o, new Set([a, b, c]), new Set(["favorites", t]));
    expect(rows.map((r) => r.key)).toEqual(["h/favorites", "h/teamspaces", "ts/" + t, "h/private", "s:private/" + a, `s:private/${a}/${b}`, `s:private/${a}/${b}/${c}`, `s:private/${a}/${b}/${c}/empty`]);
    expect(rowIndexOf(rows, c)).toBe(6);
    expect(ancestorsInOutline(o, c)).toEqual([a, b]);
  });

  // Elija 24.12.2026: ohne Seitenbaum stehen nur Favorites und Recent in der Leiste, Teamspaces und Private nicht.
  it("ohne Seitenbaum: Favorites und Recent, kein Teamspace, kein Private, nichts doppelt", () => {
    const { o, a, b, c, d } = outline();
    const rows = flattenSidebar(o, new Set(), new Set(), { recent: [d, b, "gone", a, c] });
    expect(rows.map((r) => r.key)).toEqual(["h/favorites", "fav/" + b, "h/recent", "rec/" + d, "rec/" + a, "rec/" + c]);
    expect(flattenSidebar(o, new Set(), new Set(["recent"]), { recent: [d] }).map((r) => r.key)).toEqual(["h/favorites", "fav/" + b, "h/recent"]);
    expect(flattenSidebar(o, new Set(), new Set(), { recent: [] }).map((r) => r.key)).toEqual(["h/favorites", "fav/" + b]);
  });

  it("Recent hält seine Plätze: Öffnen ordnet nicht um, Neues nimmt den frei gewordenen Platz", () => {
    expect(steadyRecent(["a", "b", "c"], ["c", "a", "b"], 3)).toEqual(["a", "b", "c"]);
    expect(steadyRecent(["a", "b", "c"], ["d", "c", "a", "b"], 3)).toEqual(["a", "d", "c"]);
    expect(steadyRecent(["a", "b"], ["c", "b", "a"], 3)).toEqual(["a", "b", "c"]);
    expect(steadyRecent([], ["x", "y"], 3)).toEqual(["x", "y"]);
  });

  it("Recent: neu Geöffnetes erscheint sofort, auch wenn der Verlauf länger ist als die Zeilen", () => {
    const { o, a, b, c, d } = outline(); // b ist Favorit
    expect(recentRows([], ["weg", b, a, c], o, 2)).toEqual([a, c]);
    expect(recentRows([a, c], [d, a, c], o, 2)).toEqual([a, d]);
    expect(recentRows([a, d], [d, a, c], o, 2)).toEqual([a, d]);
  });

  it("⇧-Auswahl geht nach Zeilen, auch wenn eine Seite zweimal dasteht", () => {
    const rows = ["a", "b", "c", "c/b", "d"].map((key) => ({ key, id: key.split("/").at(-1)! }));
    expect(pickRows(rows, { id: "d", key: "d" }, { id: "b", key: "c/b" })).toEqual(["b", "d"]);
    expect(pickRows(rows, { id: "a" }, { id: "b", key: "b" })).toEqual(["a", "b"]);
    expect(pickRows(rows, { id: "a" }, { id: "b", key: "c/b" })).toEqual(["a", "b", "c"]);
    expect(pickRows(rows, { id: "x" }, { id: "b", key: "b" })).toEqual([]);
  });

  it("ohne Teamspaces: kein leerer Abschnitt, „Private“ bietet das Anlegen an", () => {
    const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "n" });
    const a = createPage(s, { title: "A" });
    const o = buildOutline(s);
    expect(flattenSidebar(o, new Set()).map((r) => r.key)).toEqual(["h/private", "s:private/" + a]);
    expect(flattenSidebar(o, new Set(), new Set(["teamspaces", "private"])).map((r) => r.key)).toEqual(["h/private"]);
    expect(flattenSidebar(o, new Set())[0]).toMatchObject({ kind: "header", offerTeamspace: true });
  });

  it("aufgeklappt: von Hand Gemerktes plus der Weg zur offenen Seite, ohne für sie Zugeklapptes", () => {
    const { o, a, b, c } = outline();
    const byHand = new Set<string>();
    // offene Seite C: A und B sind aufgeklappt, gemerkt wird davon nichts
    expect([...openPages(byHand, ancestorsInOutline(o, c))]).toEqual([a, b]);
    expect(byHand.size).toBe(0);
    // weiter zu einer Seite ohne Vorfahren: wieder zu
    expect(openPages(byHand, ancestorsInOutline(o, a))).toBe(byHand);
    // B für die offene Seite zugeklappt: bleibt zu; von Hand Aufgeklapptes bleibt
    expect([...openPages(new Set([c]), [a, b], new Set([b]))]).toEqual([c, a]);
  });

  it("Ablagezonen", () => {
    expect(dropZone(2, 32, true)).toBe("before");
    expect(dropZone(16, 32, true)).toBe("inside");
    expect(dropZone(30, 32, true)).toBe("after");
    expect(dropZone(16, 32, false)).toBe("after");
  });
});

describe("Routen und Verlauf", () => {
  it("Hash hin und zurück", () => {
    const rs: Route[] = [{ name: "home" }, { name: "graph" }, { name: "library" }, { name: "settings" }, { name: "trash" }, { name: "calendar" }, { name: "team" }, { name: "team", plan: "plan-1" }, { name: "team", tab: "runs" }, { name: "foryou" }, { name: "notifications" }, { name: "page", id: "ABC-1" }, { name: "agent", id: "run-1" }, { name: "project", id: "p-1" }];
    for (const r of rs) expect(routeFromHash("#" + routeToHash(r))).toEqual(r);
    expect(routeToHash({ name: "calendar" })).toBe("calendar");
    expect(routeFromHash("#calendar")).toEqual({ name: "calendar" });
    expect(routeFromHash("#lecture")).toEqual({ name: "home" });
    expect(routeToHash({ name: "team", tab: "agents" })).toBe("team");
  });

  it("Vor und Zurück", () => {
    const entries: { state: unknown; hash: string }[] = [{ state: null, hash: "" }];
    let i = 0;
    const listeners: (() => void)[] = [];
    const win = {
      location: { get hash() { return entries[i]!.hash; } },
      history: {
        get state() { return entries[i]!.state; },
        replaceState: (s: unknown, _: string, h: string) => { entries[i] = { state: s, hash: h }; },
        pushState: (s: unknown, _: string, h: string) => { entries.splice(i + 1); entries.push({ state: s, hash: h }); i++; },
        back: () => { i--; listeners.forEach((f) => f()); },
        forward: () => { i++; listeners.forEach((f) => f()); },
      },
      addEventListener: (_: string, f: () => void) => listeners.push(f),
    } as unknown as Window;
    const h = new History(win, isolatedTabs);
    expect(h.canBack).toBe(false);
    h.navigate({ name: "page", id: "x" });
    h.navigate({ name: "trash" });
    expect(h.canBack).toBe(true);
    h.back();
    expect(h.route).toEqual({ name: "page", id: "x" });
    expect(h.canForward).toBe(true);
    h.forward();
    expect(h.route).toEqual({ name: "trash" });
    h.back();
    h.navigate({ name: "graph" });
    expect(h.canForward).toBe(false);
  });

  it("jeder Reiter von Agents ist ein Schritt; was darin gewählt ist, schreibt nur die Adresse fort", () => {
    const { win } = fakeWindow();
    const h = new History(win, isolatedTabs);
    h.navigate({ name: "team" });
    h.navigate({ name: "team", item: "a1" });
    h.navigate({ name: "team", tab: "plans" });
    h.navigate({ name: "team", plan: "p1" });
    h.navigate({ name: "team", tab: "runs" });
    h.navigate({ name: "agent", id: "run-1" });
    const seen: Route[] = [];
    while (h.canBack) { h.back(); seen.push(h.route); }
    expect(seen).toEqual([{ name: "team", tab: "runs" }, { name: "team", plan: "p1" }, { name: "team", item: "a1" }, { name: "home" }]);
  });

  it("Einstellungen sind ein Halt im Verlauf: Zurück führt zur Seite davor, nicht durch die Einstellungs-Seiten", () => {
    const { win, entries } = fakeWindow();
    const h = new History(win, isolatedTabs);
    const page: Route = { name: "page", id: "x" };
    h.navigate(page);
    h.navigate({ name: "settings" });
    const browserEntries = entries.length;
    h.navigate({ name: "settings", page: "sync" });
    h.navigate({ name: "settings", page: "about" });
    expect(h.route).toEqual({ name: "settings", page: "about" });
    expect(entries.length).toBe(browserEntries);
    expect(entries.at(-1)!.hash).toBe("#prefs-about");
    h.back();
    expect(h.route).toEqual(page);
    h.forward();
    expect(h.route).toEqual({ name: "settings", page: "about" });
    h.leaveSettings();
    expect(h.route).toEqual(page);
    h.leaveSettings(); // außerhalb der Einstellungen: nichts
    expect(h.route).toEqual(page);
  });

  it("Einstellungen verlassen ohne Seite davor: Startseite; alte gespeicherte Verläufe werden zusammengezogen", () => {
    const direct = new History(fakeWindow("#prefs-sync").win, isolatedTabs);
    direct.leaveSettings();
    expect(direct.route).toEqual({ name: "home" });

    const saved: SavedTabs = { v: 1, active: "t", tabs: [{ id: "t", entries: ["page-x", "appearance", "prefs-sync", "prefs-about", "page-y", "prefs-updates"], index: 2 }] };
    const h = new History(fakeWindow().win, { load: () => saved, save: () => undefined });
    expect(h.route).toEqual({ name: "settings", page: "sync" });
    h.back();
    expect(h.route).toEqual({ name: "page", id: "x" });
    h.forward();
    h.forward();
    expect(h.route).toEqual({ name: "page", id: "y" });
    h.forward();
    expect(h.route).toEqual({ name: "settings", page: "updates" });
    expect(h.canForward).toBe(false);
  });

  it("Tabs: eigener Verlauf je Tab, öffnen im Hintergrund, schließen, verschieben, gespeichert", () => {
    const { win, entries } = fakeWindow();
    let saved: SavedTabs | undefined;
    const storage: TabsStorage = { load: () => saved && structuredClone(saved), save: (s) => (saved = structuredClone(s)) };
    const h = new History(win, storage);
    const page = (id: string): Route => ({ name: "page", id });
    h.navigate(page("a"));
    h.navigate(page("b"));
    const first = h.activeID;

    // ⌘-Klick: neuer Tab im Hintergrund, aktiver bleibt
    const t2 = h.openTab(page("c"), { background: true });
    expect(h.activeID).toBe(first);
    expect(h.tabs.map((t) => t.route)).toEqual([page("b"), page("c")]);

    // neuer Tab vorne: eigener Verlauf
    h.activate(t2);
    expect(h.route).toEqual(page("c"));
    expect(entries.at(-1)!.hash).toBe("#page-c");
    expect(h.canBack).toBe(false);
    h.navigate(page("d"));
    h.back();
    expect(h.route).toEqual(page("c"));
    h.activate(first);
    expect(h.route).toEqual(page("b"));
    h.back();
    expect(h.route).toEqual(page("a"));

    // ⌘T, verschieben, ⌘W
    const t3 = h.openTab();
    expect(h.route).toEqual({ name: "home" });
    expect(h.tabs.map((t) => t.id)).toEqual([first, t3, t2]);
    h.move(t2, 0);
    expect(h.tabs.map((t) => t.id)).toEqual([t2, first, t3]);
    expect(h.activeID).toBe(t3);
    h.close();
    expect(h.tabs.map((t) => t.id)).toEqual([t2, first]);
    expect(h.activeID).toBe(first);

    // gespeichert: neues Fenster stellt Tabs, aktiven Tab und Verläufe wieder her
    const again = new History(fakeWindow().win, storage);
    expect(again.tabs.map((t) => t.id)).toEqual([t2, first]);
    expect(again.route).toEqual(page("a"));
    expect(again.canForward).toBe(true);
    again.forward();
    expect(again.route).toEqual(page("b"));
    again.activate(t2);
    expect(again.canForward).toBe(true);

    // ausdrücklicher Hash (Link) öffnet im aktiven Tab
    const linked = fakeWindow("#page-z");
    const third = new History(linked.win, storage);
    expect(third.route).toEqual(page("z"));
    expect(third.canBack).toBe(true);

    // letzten Tab schließen: ein leerer bleibt
    third.close(third.tabs[0]!.id);
    third.close();
    expect(third.tabs).toHaveLength(1);
    expect(third.route).toEqual({ name: "home" });
  });

  it("Browser-Zurück geht im aktiven Tab zurück", () => {
    const { win, popTo } = fakeWindow();
    const h = new History(win, isolatedTabs);
    h.navigate({ name: "page", id: "a" });
    h.navigate({ name: "page", id: "b" });
    popTo(1);
    expect(h.route).toEqual({ name: "page", id: "a" });
    popTo(2);
    expect(h.route).toEqual({ name: "page", id: "b" });
  });
});

describe("Startseite", () => {
  it("neuer Tab, App-Start und Schließen des letzten Tabs führen zur gewählten Startseite", () => {
    const start: Route = { name: "page", id: "start" };
    const h = new History(fakeWindow().win, isolatedTabs, () => start);
    expect(h.route).toEqual(start);
    h.navigate({ name: "graph" });
    h.openTab();
    expect(h.route).toEqual(start);
    h.close();
    h.close();
    expect(h.tabs).toHaveLength(1);
    expect(h.route).toEqual(start);
  });

  it("ein Link (Hash) beim Start gewinnt über die Startseite", () => {
    const h = new History(fakeWindow("#graph").win, isolatedTabs, () => ({ name: "page", id: "start" }));
    expect(h.route).toEqual({ name: "graph" });
  });
});

function fakeWindow(hash = "") {
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash }];
  let i = 0;
  const listeners: (() => void)[] = [];
  const win = {
    location: { get hash() { return entries[i]!.hash; } },
    history: {
      get state() { return entries[i]!.state; },
      replaceState: (s: unknown, _: string, h: string) => { entries[i] = { state: s, hash: h }; },
      pushState: (s: unknown, _: string, h: string) => { entries.splice(i + 1); entries.push({ state: s, hash: h }); i++; },
      back: () => { i--; listeners.forEach((f) => f()); },
      forward: () => { i++; listeners.forEach((f) => f()); },
      go: (d: number) => { i += d; listeners.forEach((f) => f()); },
    },
    addEventListener: (_: string, f: () => void) => listeners.push(f),
  } as unknown as Window;
  const popTo = (n: number) => {
    i = n;
    listeners.forEach((f) => f());
  };
  return { win, entries, popTo };
}

describe("Block-Links (BSD-101)", () => {
  it("#page-<id>/<block> hin und zurück; ohne Block wie bisher", async () => {
    const { routeFromHash, routeToHash } = await import("./router.js");
    expect(routeFromHash("#page-P1/B2")).toEqual({ name: "page", id: "P1", block: "B2" });
    expect(routeToHash({ name: "page", id: "P1", block: "B2" })).toBe("page-P1/B2");
    expect(routeFromHash("#page-P1")).toEqual({ name: "page", id: "P1" });
  });
});

describe("Zurück führt dorthin, wo man herkam (22.12.2026)", () => {
  const page = (id: string): Route => ({ name: "page", id });
  const at = (...rs: Route[]) => {
    const h = new History(fakeWindow().win, isolatedTabs);
    for (const r of rs) h.navigate(r);
    return h;
  };

  it("Home → Seite → Home ist eine Rückkehr: Zurück öffnet die Seite nicht noch einmal", () => {
    const h = at(page("a"), page("b"), { name: "home" });
    expect(h.route).toEqual({ name: "home" });
    expect(h.canBack).toBe(false);
    // Vor führt weiter in die Seite, die man verlassen hat
    h.forward();
    expect(h.route).toEqual(page("a"));
  });

  it("ein Klick auf einen schon besuchten Bereich ist ein neuer Schritt: Zurück führt auf das, was man zuletzt sah", () => {
    const h = at({ name: "mail" }, page("a"), { name: "mail" }, { name: "home" });
    const seen: Route[] = [];
    while (h.canBack) { h.back(); seen.push(h.route); }
    expect(seen).toEqual([{ name: "mail" }, page("a"), { name: "mail" }, { name: "home" }]);
  });

  it("Orte im Bereich sind Schritte mit eigener Adresse", async () => {
    const { routeFromHash, routeToHash } = await import("./router.js");
    const h = at({ name: "tasks" }, { name: "tasks", at: "requests" }, { name: "graph" });
    h.back();
    expect(h.route).toEqual({ name: "tasks", at: "requests" });
    h.back();
    expect(h.route).toEqual({ name: "tasks" });
    for (const r of [{ name: "tasks", at: "project/p 1" }, { name: "mail", at: "sent/a%b" }, { name: "foryou", at: "topic/x" }, { name: "notifications", at: "mentions" }] as Route[])
      expect(routeFromHash("#" + routeToHash(r))).toEqual(r);
  });

  it("ein anderer Bereich dazwischen bleibt ein eigener Schritt", () => {
    const h = at(page("a"), { name: "mail" }, { name: "home" });
    h.back();
    expect(h.route).toEqual({ name: "mail" });
    h.back();
    expect(h.route).toEqual(page("a"));
    h.back();
    expect(h.route).toEqual({ name: "home" });
  });

  it("„Back“ in einer Aufnahme, Person oder Datei pendelt nicht zwischen Liste und Sache", () => {
    const list = at({ name: "calls" }, { name: "call", id: "c" });
    list.navigate({ name: "calls" }, { up: true });
    list.back();
    expect(list.route).toEqual({ name: "home" });
    // direkt von einer Seite in die Aufnahme: ihre Liste nimmt ihren Platz ein
    const direct = at(page("a"), { name: "call", id: "c" });
    direct.navigate({ name: "calls" }, { up: true });
    direct.back();
    expect(direct.route).toEqual(page("a"));
    const drive = at({ name: "drive" }, { name: "drive", folder: "f" }, { name: "drive", file: "x" });
    drive.navigate({ name: "drive", folder: "f" }, { up: true });
    drive.back();
    expect(drive.route).toEqual({ name: "drive" });
    const run = at({ name: "team", tab: "runs" }, { name: "agent", id: "r" });
    run.navigate({ name: "team", tab: "runs" }, { up: true });
    run.back();
    expect(run.route).toEqual({ name: "home" });
  });

  it("Seiten, die sich gegenseitig verlinken, und ein neuer Chat bleiben gewöhnliche Schritte", () => {
    const h = at(page("a"), page("b"), page("a"));
    h.back();
    expect(h.route).toEqual(page("b"));
    const chat = at({ name: "chat" }, { name: "chat", id: "1" }, { name: "chat" });
    chat.back();
    expect(chat.route).toEqual({ name: "chat", id: "1" });
  });

  it("eine offene Ebene schließt zuerst, auch über den Browser", () => {
    const { win, popTo, entries } = fakeWindow();
    const h = new History(win, isolatedTabs);
    let seen = 0;
    h.subscribe(() => { seen += 1; });
    let closed = 0;
    const open = () => { const off = backSteps.add({ close: () => { closed += 1; off(); } }); };
    open();
    expect(h.canBack).toBe(true);
    expect(seen).toBe(1);
    h.back();
    expect(closed).toBe(1);
    expect(h.canBack).toBe(false);

    h.navigate(page("a"));
    open();
    popTo(0);
    expect(closed).toBe(2);
    expect(h.route).toEqual(page("a"));
    expect(entries.at(-1)!.hash).toBe("#page-a");
    // Ebene, die gerade nichts verdeckt, ist kein Schritt; `leave` übergeht auch eine offene
    const beside = backSteps.add({ close: () => { closed += 1; }, covers: () => false });
    h.back();
    expect(h.route).toEqual({ name: "home" });
    beside();
    h.navigate(page("b"));
    const over = backSteps.add({ close: () => { closed += 1; } });
    h.back({ leave: true });
    expect(h.route).toEqual({ name: "home" });
    expect(closed).toBe(2);
    over();
  });

  it("Zurück am Telefon schließt, was über der Ansicht liegt, auch vor dem ersten Eintrag; ohne etwas Offenes geht es hinaus", () => {
    const { win, entries, popTo } = fakeWindow();
    const h = new History(win, isolatedTabs);
    let open = true, asked = 0;
    const off = backSteps.cover(() => open ? { close: () => { open = false; } } : undefined);
    h.setLeaveGuard({ needs: () => { asked += 1; return true; }, ask: () => undefined } as never);
    h.keepOneBehind();
    h.keepOneBehind();
    expect(entries.map((e) => (e.state as { b: number }).b)).toEqual([0, 1]);
    popTo(0);
    expect(open).toBe(false);
    expect(asked).toBe(0);
    expect(h.route).toEqual({ name: "home" });
    expect(entries).toHaveLength(2);
    // Nichts mehr offen: der Halt hält nicht auf.
    let left = 0;
    win.history.back = () => { left += 1; };
    popTo(0);
    expect(left).toBe(1);
    h.setLeaveGuard(undefined);
    h.navigate(page("a"));
    open = true;
    popTo(0);
    expect(h.route).toEqual(page("a"));
    popTo(0);
    off();
  });

  it("nach einem Neustart bleiben Tabs und Seite, aber nicht der Weg aus der vorigen Sitzung", () => {
    const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
    vi.stubGlobal("localStorage", store());
    vi.stubGlobal("sessionStorage", store());
    try {
      const h = new History(fakeWindow().win, browserTabsStorage());
      h.navigate(page("a"));
      h.navigate({ name: "mail" });
      // Neuladen im selben Fenster: der Verlauf bleibt
      expect(new History(fakeWindow().win, browserTabsStorage()).canBack).toBe(true);
      vi.stubGlobal("sessionStorage", store());
      const again = new History(fakeWindow().win, browserTabsStorage());
      expect(again.route).toEqual({ name: "mail" });
      expect(again.canBack).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
});

it("hiding a sidebar app only affects the selected ID and is reversible", async () => {
  const { hiddenSidebarApps, showSidebarApp } = await import("./storage.js");
  const original = hiddenSidebarApps.get();
  try {
    showSidebarApp("id-1", false);
    showSidebarApp("id-2", false);
    showSidebarApp("id-1", true);
    expect(hiddenSidebarApps.get()).toEqual([...original, "id-2"]);
  } finally { hiddenSidebarApps.set(original); }
});
