// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { calendarConnection, serverLabel, serverPlace, calendarState, grouped, lastRead, listKey, marketplace, mergeAccounts, offerCategory, moveRow, primaryAction, providerListed, providerState, searchConnections, searchOffers, sortConnections, summary, toolProblem, toolAccess, toolState } from "./model.js";
import { connectionSources, registerConnectionSource, type ConnectionItem, type ConnectionOffer } from "./sources.js";

const item = (p: Partial<ConnectionItem> & Pick<ConnectionItem, "id" | "name">): ConnectionItem => ({ group: "tools", icon: "link", state: "connected", actions: [], ...p });
const ago = () => "2 min ago";

it("MCP search finds connected tools by type, not just marketplace offers", () => {
  const tool = item({ id: "tool:internal", name: "Tracker" });
  expect(searchConnections([tool, item({ id: "other", name: "Other" })], "MCP Tracker")).toEqual([tool]);
});

describe("Verbindungen: Zustand je Art", () => {
  it("Kalender: angehalten, lädt, verbunden mit Terminen, neu verbinden nach Fehler", () => {
    expect(calendarState({ paused: true, fetchedAt: 1, events: 3 }, ago)).toEqual({ state: "paused" });
    expect(calendarState({}, ago)).toEqual({ state: "connecting" });
    expect(calendarState({ fetchedAt: 1, events: 1 }, ago)).toEqual({ state: "connected", stateText: "1 event in the next 7 days · updated 2 min ago" });
    expect(calendarState({ error: "The calendar was not found." }, ago)).toEqual({ state: "reconnect", stateText: "The calendar was not found." });
    expect(calendarState({ fetchedAt: 1, events: 4, error: "offline" }, ago).state).toBe("reconnect");
  });

  it("ein gestörter Kalender nennt den letzten gelungenen Abruf mit Datum, ohne den jetzigen Zugang zu behaupten (#840)", () => {
    const fetchedAt = new Date(2026, 11, 24, 9, 30).getTime();
    const broken = calendarState({ fetchedAt, events: 4, error: "offline" }, ago);
    expect(broken).toEqual({ state: "reconnect", stateText: "offline", calendarRead: { detail: lastRead(fetchedAt), empty: false } });
    expect(lastRead(fetchedAt)).toMatch(/^Last successful read .*24.* · Current access unverified$/);
    // Nie gelesen oder angehalten: kein Nachweis.
    expect(calendarState({ error: "offline" }, ago).calendarRead).toBeUndefined();
    expect(calendarState({ paused: true, fetchedAt, error: "offline" }, ago).calendarRead).toBeUndefined();
  });

  it("Werkzeuge: aus = angehalten, bereit mit Anzahl, Fehler = neu verbinden, lokaler Befehl geht hier nicht", () => {
    expect(toolState(false, { status: "ready", tools: 2 }, true)).toEqual({ state: "paused" });
    expect(toolState(true, { status: "ready", tools: 2 }, true)).toEqual({ state: "connected", stateText: "2 tools" });
    expect(toolState(true, { status: "ready", tools: 1 }, false)).toEqual({ state: "connected", stateText: "1 tool · chat only" });
    expect(toolState(true, { status: "failed", tools: 0, error: "HTTP 401" }, true)).toEqual({ state: "reconnect", stateText: "The server did not accept the token. Check it and try again." });
    expect(toolState(true, { status: "unsupported", tools: 0 }, true).state).toBe("unavailable");
    expect(toolState(true, undefined, true)).toEqual({ state: "connecting" });
  });

  it("Anbieter: steht in der Liste mit Schlüssel oder Modellen; ohne Schlüssel oder Modelle braucht er einen Blick", () => {
    const base = { needsKey: true, hasKey: true, baseURL: "https://api.anthropic.com", models: ["a", "b"], active: true };
    expect(providerListed({ ...base, hasKey: false, models: [] })).toBe(false);
    expect(providerListed({ ...base, models: [] })).toBe(true);
    expect(providerState(base)).toEqual({ state: "configured", stateText: "2 models · in use" });
    expect(providerState({ ...base, hasKey: false }).state).toBe("reconnect");
    expect(providerState({ ...base, models: [] }).stateText).toBe("No models are listed yet.");
    expect(providerState({ ...base, needsKey: false, viaServer: true, hasKey: false, baseURL: "", models: ["auto"], active: false })).toEqual({ state: "configured", stateText: "Check sign-in", notice: "Check sign-in" });
  });
});

describe("Verbindungen: Suche, Gruppen, Zusammenfassung", () => {
  const items = [
    item({ id: "1", name: "Work", group: "accounts", detail: "calendar.google.com" }),
    item({ id: "2", name: "GitHub", state: "reconnect", stateText: "HTTP 401" }),
    item({ id: "3", name: "Anthropic", group: "models", state: "paused" }),
  ];
  const offers: ConnectionOffer[] = [{ id: "o", group: "accounts", name: "iCloud Calendar", purpose: "Events", icon: "calendar", keywords: ["apple"], Form: () => null }];

  it("sucht in Name, Adresse, Zustand und Gruppe; jedes Wort muss passen", () => {
    expect(searchConnections(items, "google").map((i) => i.id)).toEqual(["1"]);
    expect(searchConnections(items, "not connected").map((i) => i.id)).toEqual(["2"]);
    expect(searchConnections(items, "ai models").map((i) => i.id)).toEqual(["3"]);
    expect(searchConnections(items, "git 401").map((i) => i.id)).toEqual(["2"]);
    expect(searchConnections(items, "git google")).toEqual([]);
    expect(searchConnections(items, "  ")).toHaveLength(3);
    expect(searchOffers(offers, "Apple")).toHaveLength(1);
    expect(searchOffers(offers, "outlook")).toEqual([]);
  });

  it("gruppiert in fester Reihenfolge; ohne AI bleibt nur „Mail & calendar“", () => {
    expect(grouped(items).map((g) => g.title)).toEqual(["Mail & calendar", "Agent tools", "AI models"]);
    expect(grouped(items, { ai: false }).map((g) => g.id)).toEqual(["accounts"]);
    expect(grouped([])).toEqual([]);
  });

  it("fasst zusammen und stellt nach vorn, was einen Blick braucht", () => {
    expect(summary([])).toBe("");
    expect(summary([], true)).toBe("Could not be loaded");
    expect(summary(items.slice(0, 1), true)).toBe("Some could not be loaded");
    expect(summary(items)).toBe("1 needs attention");
    expect(summary(items.slice(0, 1))).toBe("");
    expect(sortConnections(items).map((i) => i.name)).toEqual(["GitHub", "Work", "Anthropic"]);
  });
});

describe("Verbindungen: Registry der Quellen", () => {
  it("meldet Quellen an und ab, zählt Stände mit und übersteht eine kaputte Quelle", () => {
    let notify = () => {};
    const before = connectionSources.getVersion();
    const off = registerConnectionSource({ id: "t-mail", subscribe: (fn) => { notify = fn; return () => { notify = () => {}; }; }, getVersion: () => 0, items: () => [item({ id: "mail:1", name: "Inbox", group: "accounts" })], offers: () => [] });
    const bad = registerConnectionSource({ id: "t-bad", subscribe: () => () => {}, getVersion: () => 0, items: () => { throw new Error("boom"); }, offers: () => [] });
    expect(connectionSources.items().map((i) => i.id)).toContain("mail:1");
    const v = connectionSources.getVersion();
    expect(v).toBeGreaterThan(before);
    notify();
    expect(connectionSources.getVersion()).toBe(v + 1);
    off(); bad();
    expect(connectionSources.items().map((i) => i.id)).not.toContain("mail:1");
  });
});

describe("Verbindungen: Tastatur", () => {
  it("j/k und Pfeile wandern, Enter öffnet, p/r/⌫ wirken auf die Zeile, / sucht; mit ⌘ gehört die Taste der App", () => {
    expect(["j", "ArrowDown", "k", "ArrowUp", "Enter", "p", "r", "Backspace", "Escape", "/", "x", "Home", "End"].map((key) => listKey({ key })))
      .toEqual(["next", "next", "prev", "prev", "open", "pause", "reconnect", "remove", "leave", undefined, undefined, "first", "last"]);
    expect(listKey({ key: "k", metaKey: true })).toBeUndefined();
    expect(listKey({ key: "r", ctrlKey: true })).toBeUndefined();
  });

  it("wandert durch die Zeilen und bleibt an den Enden stehen", () => {
    const keys = ["a", "b", "c"];
    expect(moveRow(keys, undefined, 1)).toBe("a");
    expect(moveRow(keys, undefined, -1)).toBe("c");
    expect(moveRow(keys, "a", 1)).toBe("b");
    expect(moveRow(keys, "c", 1)).toBe("c");
    expect(moveRow(keys, "a", -1)).toBe("a");
    expect(moveRow(keys, "gone", 1)).toBe("a");
    expect(moveRow([], "a", 1)).toBeUndefined();
  });

  it("Enter: erst beheben, sonst bearbeiten, sonst auffrischen oder fortsetzen", () => {
    const act = (id: string) => ({ id, label: id, run: () => {} });
    const Edit = () => null;
    expect(primaryAction({ state: "reconnect", actions: [act("reconnect")], Edit })).toEqual({ kind: "action", id: "reconnect" });
    expect(primaryAction({ state: "connected", actions: [act("reconnect")], Edit })).toEqual({ kind: "edit" });
    expect(primaryAction({ state: "connected", actions: [act("reconnect"), act("pause")] })).toEqual({ kind: "action", id: "reconnect" });
    // C08-5: die Mail lehnt das Passwort ab, da hilft kein neuer Versuch.
    expect(primaryAction({ state: "reconnect", actions: [act("reconnect")], Edit, fixInEdit: true })).toEqual({ kind: "edit" });
    expect(primaryAction({ state: "paused", actions: [act("resume"), act("remove")] })).toEqual({ kind: "action", id: "resume" });
    expect(primaryAction({ state: "connected", actions: [act("remove")] })).toBeUndefined();
  });
});

describe("Marktplatz", () => {
  const o = (id: string, group: "accounts" | "tools" | "models", category?: string) => ({ id, group, ...(category ? { category } : {}) });
  it("ordnet Kalender zuerst, dann die Kategorien in fester Reihenfolge, übrige Werkzeuge, zuletzt KI-Modelle", () => {
    const list = [o("ai", "models"), o("custom", "tools"), o("notion", "tools", "Docs & notes"), o("docs", "tools", "Google Workspace"), o("cal", "accounts"), o("x", "tools", "Unknown")];
    const s = marketplace(list, { order: ["Google Workspace", "Docs & notes"] });
    // Konten ohne festen Anbieter (IMAP, CalDAV, Link) stehen seit der Ordnung nach Anbieter unter „Other mail & calendar“.
    expect(s.map((g) => g.title)).toEqual(["Other mail & calendar", "Google Workspace", "Docs & notes", "Unknown", "Agent tools", "AI models"]);
    expect(marketplace(list, { order: ["Google Workspace"], category: "Google Workspace" }).map((g) => g.items.map((i) => i.id))).toEqual([["docs"]]);
    expect(marketplace(list, { ai: false }).map((g) => g.title)).toEqual(["Other mail & calendar"]);
  });
  it("findet Angebote auch über Kategorie und „edit“", () => {
    const offers = [{ id: "a", group: "tools", name: "Google Docs", purpose: "Read and edit documents.", category: "Google Workspace", access: "write" }, { id: "b", group: "tools", name: "Other", purpose: "Reads.", access: "read" }] as unknown as Parameters<typeof searchOffers>[0];
    expect(searchOffers(offers, "workspace").map((x) => x.id)).toEqual(["a"]);
    expect(searchOffers(offers, "edit").map((x) => x.id)).toEqual(["a"]);
    expect(offerCategory({ group: "tools" })).toBe("Agent tools");
  });
});

it("shows only the service host, never credentials or URL parameters", () => {
  expect(serverLabel("https://a:b@sync.example:8080/private?secret=x#key")).toBe("sync.example:8080");
  expect(serverLabel("http://127.0.0.1:8080")).toBe("This computer");
  expect(serverLabel("secret")).toBe("Unknown server");
  // Mitten im Satz klein: „stored on this computer“
  expect(serverPlace("http://127.0.0.1:8080")).toBe("this computer");
  expect(serverPlace("https://a:b@sync.example:8080/private")).toBe("sync.example:8080");
  expect(serverPlace(undefined)).toBe("no server");
});

describe("Ein Konto je Anbieter (Etappe 2)", () => {
  const act = (id: string, danger = false, log?: string[]) => ({ id, label: id, ...(danger ? { danger: true } : {}), run: () => { log?.push(id); } });
  it("Mail und Kalender mit demselben Login sind eine Zeile; Remove nimmt beide", async () => {
    const log: string[] = [];
    const items = mergeAccounts([
      { id: "mail:1", group: "accounts", account: "me@icloud.com", name: "iCloud", icon: "mail", state: "connected", stateText: "Synced", actions: [act("sync"), act("remove-mail", true, log)] },
      { id: "caldav:1", group: "accounts", account: "me@icloud.com", name: "iCloud", icon: "calendar", state: "configured", actions: [act("reconnect"), act("remove-cal", true, log)] },
      { id: "mail:2", group: "accounts", account: "w@example.org", name: "Work", icon: "mail", state: "connected", actions: [] },
      { id: "calendar:g", group: "accounts", name: "Google", icon: "calendar", state: "connected", actions: [] },
    ]);
    expect(items.map((i) => i.id)).toEqual(["account:me@icloud.com", "mail:2", "calendar:g"]);
    const merged = items[0]!;
    expect(merged.detail).toBe("me@icloud.com · Mail and Calendar");
    // Beide Angebote gelten als verbunden, auch wenn die Zeile nur eines tragen kann.
    const withOffers = mergeAccounts([
      { id: "mail:1", group: "accounts", account: "a@b.c", name: "A", icon: "mail", state: "connected", offerID: "mail", actions: [] },
      { id: "caldav:1", group: "accounts", account: "a@b.c", name: "A", icon: "calendar", state: "connected", offerID: "caldav:other", actions: [] },
    ]);
    expect(withOffers[0]!.offerIDs).toEqual(["mail", "caldav:other"]);
    expect(merged.state).toBe("connected");
    expect(merged.actions.map((a) => a.id)).toEqual(["sync", "reconnect", "remove"]);
    await merged.actions.find((a) => a.id === "remove")!.run();
    expect(log).toEqual(["remove-mail", "remove-cal"]);
  });

  it("M216: zwei Postfächer mit demselben Login bleiben zwei Zeilen", () => {
    const box = (id: string, icon: "mail" | "calendar") => ({ id, group: "accounts" as const, account: "me@example.org", name: id, icon, state: "connected" as const, actions: [act("pause"), act("remove", true)] });
    expect(mergeAccounts([box("mail:1", "mail"), box("mail:2", "mail"), box("caldav:1", "calendar")]).map((i) => i.id)).toEqual(["mail:1", "mail:2", "caldav:1"]);
  });

  it("der schlechtere Zustand gilt für die Zeile", () => {
    const [m] = mergeAccounts([
      { id: "mail:1", group: "accounts", account: "a", name: "A", icon: "mail", state: "reconnect", stateText: "Password rejected", actions: [] },
      { id: "caldav:1", group: "accounts", account: "a", name: "A", icon: "calendar", state: "configured", actions: [] },
    ]);
    expect(m).toMatchObject({ state: "reconnect", stateText: "Password rejected" });
  });
});

it("ein MCP-Fehler steht als Satz da, nicht als Rohmeldung des Transports", () => {
  const raw = 'Streamable HTTP error: Error POSTing to endpoint: {"error":"unauthorized"}';
  expect(toolProblem(raw)).toBe("The server did not accept the token. Check it and try again.");
  expect(toolState(true, { status: "failed", tools: 0, error: raw }, false)).toEqual({ state: "reconnect", stateText: "The server did not accept the token. Check it and try again." });
  expect(toolProblem("Error POSTing to endpoint (HTTP 403): forbidden")).toContain("refused access");
  expect(toolProblem("Streamable HTTP error: Error POSTing to endpoint (HTTP 404): not found")).toContain("Check the address");
  expect(toolProblem("TypeError: Failed to fetch")).toContain("Could not reach the server");
  expect(toolProblem("Streamable HTTP error: The server is busy")).toBe("The server is busy");
  expect(toolProblem("Unknown connection.")).toBe("Unknown connection.");
  expect(toolState(true, { status: "failed", tools: 0 }, false).stateText).toBe("The server did not answer.");
});

it("keeps calendar accounts and the mail-only setup action without unrelated services", () => {
  const account = item({ id: "m", name: "One", group: "accounts" });
  expect(calendarConnection(account)).toBe(false);
  expect(calendarConnection({ ...account, Finish: () => null })).toBe(true);
  expect(calendarConnection({ ...account, serves: ["mail", "calendar"] })).toBe(true);
  expect(calendarConnection({ ...account, icon: "calendar" })).toBe(true);
  expect(calendarConnection({ ...account, group: "tools", icon: "calendar" })).toBe(false);
});

it("reports Drive restrictions independently of discovery and agent selection", () => {
  const ready = { status: "ready", tools: 4, place: "everywhere" } as const;
  expect(toolAccess(ready, true, true, "off")).toContain("Chat and agents off");
  expect(toolAccess(ready, true, false, "read")).toContain("all devices · Read only · Chat only");
  expect(toolAccess(ready, true, true, "edit")).toContain("Edits require approval · Agent access unverified");
  expect(toolAccess({ status: "failed", tools: 0, error: "Mac offline" }, true, true, "edit")).toContain("Unavailable here");
});
