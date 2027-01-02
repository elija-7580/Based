// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Astras Durchsicht von Rückgängig, Berichten, Verlauf und Suche (E16): je Befund ein Test (Ablage der Berichte in reportStore.test.ts).
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";
import type { SyncConfig } from "../worker/protocol.js";
import { mount } from "./testDom.js";

const reports = vi.hoisted(() => ({ saved: new Map<string, { send: boolean }>(), queue: new Set<string>(), broken: new Set<string>(), full: false, hold: undefined as Promise<void> | undefined, n: 0 }));
vi.mock("./reportStore.js", () => ({
  reportsChanged: () => undefined, onReportsChanged: () => () => undefined,
  reportStore: async () => ({
    save: async (b: { id: string }, _shot: unknown, send = false) => { await reports.hold; reports.saved.set(b.id, { send }); if (send && !reports.full) reports.queue.add(b.id); return { id: b.id }; },
    load: async (id: string) => { if (reports.broken.has(id)) throw new SyntaxError("halb"); return { bundle: { id, format: "based-bug-report" } }; },
    queue: async (id: string, on: boolean) => { if (reports.full) throw new Error("QuotaExceeded"); if (on) reports.queue.add(id); else reports.queue.delete(id); },
    queued: async () => [...reports.queue].sort(),
  }),
}));
vi.mock("./bugReport.js", () => ({
  captureScreenshot: async () => undefined, freezeReport: () => ({}),
  makeBundle: () => ({ id: `20261228-090000-${String(reports.n += 1).padStart(4, "0")}`, recording: { events: [] }, layout: { issues: [] } }),
}));
const account = vi.hoisted(() => ({ answer: undefined as ((v: boolean) => void) | undefined }));
vi.mock("./account.js", async (real) => ({ ...await real<object>(), accountConfigured: () => new Promise<boolean>((r) => { account.answer = r; }) }));

import { objectDirectory, objectsChanged, registerObjectSource, resetObjectDirectory } from "./objectDirectory.js";
import { registerBuiltinObjectSources } from "./objectSources.js";
import { objectAt, objectMenu, type ObjectContext } from "./objects.js";
import { chatDeleted, movedToTrash, nextRedo, offerUndo, onUndoFailed, redoNext, runUndoable,  takeStep, undoNext, changeEventsUndoable } from "./pageUndo.js";
import { sendSaved } from "./reportSend.js";
import { closeReport, reportUI, saveReport, sendReport, startReport } from "./reportUI.js";
import { History, routeFromHash, routeToHash, type Route, type TabsStorage } from "./router.js";
import { SecretStore } from "./secrets.js";
import { installSelectAll } from "./selectAll.js";
import { connectSync, decideServerChange } from "./serverChange.js";
import { validateSyncForm } from "./settings.js";
import { installShareLinks, sameServer, type ShareTarget } from "./shareLinks.js";
import { matchShortcut } from "./shortcuts.js";
import { EMPTY_NAV_PREFS, matchCommands, moveNav, navPlace } from "./sidebarNav.js";
import { hiddenCalendarIDs, syncConfig } from "./storage.js";
import { SyncDenied } from "./SyncDenied.js";
import { LEAVE_MS, noteNewPage, watchNewPages } from "./untouchedPages.js";

const flush = async (n = 12) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const held = <T,>() => { let done!: (v: T) => void, fail!: (e: unknown) => void; const p = new Promise<T>((r, j) => { done = r; fail = j; }); return { p, done, fail }; };
const store = (command: (c: { op: string; ids?: string[]; step?: string }) => Promise<unknown>) => ({ command, showNotice: () => undefined }) as unknown as StoreClient;
const ok = async () => true;

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); while (takeStep()) { /* leer */ } });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); resetObjectDirectory(); });

describe("Rückgängig und Wiederholen", () => {
  it("noch einmal löschen: zurück geht nur, was wirklich ging; ging nichts, ist es kein Schritt (E16-001)", async () => {
    let moved = ["a"];
    movedToTrash(["a", "b"], "a", store(async () => moved));
    await undoNext(ok);
    expect((await redoNext())).toMatchObject({ undo: { op: "restore", ids: ["a"] }, text: "Moved to Trash", reopen: "a" });
    await undoNext(ok);
    moved = [];
    await expect(redoNext()).rejects.toThrow("Nothing to redo.");
    expect(takeStep()).toBeUndefined();
  });

  it("Termine: scheitert der verbundene Kalender beim Wiederholen, geht der Teil hier auch zurück (E16-002)", async () => {
    const sent: string[] = [];
    let n = 0, down = false;
    const client = store(async (c) => { sent.push(c.op); return c.op === "undoStep" ? true : { ok: true, step: `h:${n += 1}` }; });
    await changeEventsUndoable(client, [{ id: "e1" }] as never, "Moved", { undo: async () => undefined, redo: async () => { if (down) throw new Error("offline"); } } as never);
    await undoNext(async (s) => { await (s.undo as () => Promise<unknown>)(); return true; });
    down = true;
    sent.length = 0;
    await expect(redoNext()).rejects.toThrow("offline");
    expect([sent.length, sent.at(-1)]).toEqual([2, "undoStep"]);
    down = false;
    expect(await redoNext()).toBeDefined();
  });

  it("während des Zurücknehmens etwas Neues getan: Wiederholen gibt es nicht mehr (E16-003)", async () => {
    const slow = held<void>();
    const back = offerUndo("Archived", () => slow.p, { redo: async () => undefined });
    const job = back();
    movedToTrash(["neu"]);
    slow.done();
    await job;
    expect(nextRedo()).toBeUndefined();
  });

  it("Chat noch einmal löschen ohne neue Kennung ist ein Fehler, kein leerer Schritt (E16-004)", async () => {
    chatDeleted("h:1", () => undefined, (async () => undefined) as never);
    await undoNext(ok);
    await expect(redoNext()).rejects.toThrow("Nothing to redo.");
  });

  it("„Undo“ im Hinweis: abgelaufen führt nichts mehr aus und sagt es (E16-011)", async () => {
    let sent = 0, said = 0;
    const off = onUndoFailed(() => { said += 1; });
    let valid = true;
    const back = offerUndo("Sent", async () => { sent += 1; }, { valid: () => valid });
    valid = false;
    await back();
    expect([sent, said]).toEqual([0, 1]);
    off();
  });

  it("„Undo“ im Hinweis wartet, bis ein laufendes ⌘Z fertig ist (E16-012)", async () => {
    const order: string[] = [], slow = held<void>();
    const first = offerUndo("A", async () => { order.push("a"); });
    offerUndo("B", async () => { order.push("b"); await slow.p; order.push("b fertig"); });
    const z = undoNext(async (s) => { await (s.undo as () => Promise<unknown>)(); return true; });
    const click = first();
    await flush();
    expect(order).toEqual(["b"]);
    slow.done();
    await Promise.all([z, click]);
    expect(order).toEqual(["b", "b fertig", "a"]);
  });
  it("runUndoable bleibt wiederholbar", async () => {
    let n = 0;
    await runUndoable(store(async () => ({ ok: true, step: `h:${n += 1}` })), { op: "rename", id: "a", title: "b" }, "Renamed");
    await undoNext(ok);
    expect(await redoNext()).toMatchObject({ undo: { op: "undoStep", step: "h:2" }, text: "Renamed" });
  });
});

describe("Berichte", () => {
  const opts = { realText: false, screenshot: false };
  const answer = (status = 200) => vi.fn(async (_: string, init: RequestInit) => ({ status, json: async () => ({ ok: status === 200, id: (JSON.parse(String(init.body)) as { bundle: { id: string } }).bundle.id }) }));
  beforeEach(() => { reports.saved.clear(); reports.queue.clear(); reports.broken.clear(); reports.full = false; reports.hold = undefined; closeReport(); });

  it("der Wunsch zu senden steht mit dem Bericht da, bevor der erste Versuch läuft; nur sichern sendet nie (E16-006)", async () => {
    const wait = held<never>();
    vi.stubGlobal("fetch", vi.fn(() => wait.p));
    await startReport();
    const job = sendReport("x", opts);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const [id] = [...reports.saved.keys()];
    expect([reports.saved.get(id!)!.send, [...reports.queue]]).toEqual([true, [id]]);
    // Ein zweiter Auslöser für denselben Bericht hängt sich an.
    const again = sendSaved(id!);
    wait.fail(new Error("offline"));
    expect([(await job).kind, (await again).kind]).toEqual(["later", "later"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    closeReport();
    reports.queue.clear();
    await startReport();
    await saveReport("y", opts);
    expect(reports.queue.size).toBe(0);
  });

  it("weder gesendet noch vorgemerkt: der Dialog verspricht kein späteres Senden (E16-006)", async () => {
    reports.full = true;
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await startReport();
    expect((await sendReport("x", opts)).kind).toBe("kept");
    expect(reportUI.get()).toMatchObject({ phase: "saved", send: { kind: "kept" } });
  });

  it("geschlossen während des Sicherns: der Dialog geht nicht wieder auf (E16-013)", async () => {
    const wait = held<void>();
    reports.hold = wait.p;
    await startReport();
    const job = saveReport("x", opts);
    closeReport();
    await startReport();
    const draft = reportUI.get();
    wait.done();
    await job;
    expect(reportUI.get()).toBe(draft);
  });

  it("eine Antwort, die nie zu Ende kommt, hält das Senden höchstens eine Minute auf (E16-018)", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => ({ status: 200, json: () => new Promise(() => undefined) })));
    let kind = "";
    void sendSaved("20261228-090000-aaaa").then((r) => { kind = r.kind; });
    await vi.advanceTimersByTimeAsync(61_000);
    expect(kind).toBe("later");
  });

  it("ein unlesbarer Bericht hält die anderen nicht auf (E16-019)", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    reports.queue.add("20261228-090000-aaab").add("20261228-090000-aaac");
    reports.broken.add("20261228-090000-aaab");
    const f = answer();
    vi.stubGlobal("fetch", f);
    const { installReportOutbox } = await import("./reportSend.js");
    installReportOutbox({ setTimeout, clearTimeout, addEventListener: vi.fn() } as unknown as Window);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("Server und Freigabe", () => {
  const kv = () => { const m = new Map<string, unknown>(); return { get: async (k: string) => m.get(k), add: async (k: string, v: unknown) => { if (m.has(k)) throw new Error("da"); m.set(k, v); }, set: async (k: string, v: unknown) => void m.set(k, v), delete: async (k: string) => void m.delete(k), deleteIf: async (k: string, test: (v: unknown) => boolean) => { if (m.has(k) && test(m.get(k))) m.delete(k); } }; };

  it("ein altes Lesen überschreibt die eben gespeicherte Verbindung nicht (E16-007)", async () => {
    const secrets = new SecretStore(kv());
    syncConfig._use(secrets);
    const first = held<SyncConfig | undefined>();
    const real = secrets.getSync.bind(secrets);
    vi.spyOn(secrets, "getSync").mockImplementationOnce(() => first.p).mockImplementation(real);
    const reading = syncConfig.load();
    await flush();
    await syncConfig.save({ url: "https://neu.example", token: "t" });
    first.done(undefined);
    expect((await reading)?.url).toBe("https://neu.example");
    expect(syncConfig.get()?.url).toBe("https://neu.example");
  });

  it("eine neuere Verbindung verliert ihre Wahl nicht an die ältere (E16-008)", async () => {
    syncConfig._use(new SecretStore(kv()));
    const change = { to: "https://a.example", from: "x", reason: "address" };
    let shown: unknown = change;
    const confirm = held<boolean>();
    const client = { setSync: async () => true, confirmServerChange: () => confirm.p, declineServerChange: ok, getState: () => ({ status: { serverChange: shown } }) } as unknown as StoreClient;
    expect(await connectSync(client, { url: "https://a.example", token: "a" })).toBe(false);
    const deciding = decideServerChange(client, change as never, true);
    const second = connectSync(client, { url: "https://b.example", token: "b" });
    confirm.done(true);
    expect(await deciding).toBe(false);
    await second;
    expect(syncConfig.get()).toBeUndefined();
    shown = { ...change, to: "https://b.example" };
    expect(await decideServerChange(client, shown as never, true)).toBe(true);
    expect(syncConfig.get()?.url).toBe("https://b.example");
  });

  it("von zwei Teilen-Links gilt der zweite, nach dem Verlassen keiner; Pfade zählen genau (E16-009, E16-014)", async () => {
    const on = new Map<string, (e: Event) => void>();
    const link = (s: string) => "#/share/" + encodeURIComponent(`https://based.example.com/s/${s}`);
    const win = { location: { hash: link("bdl_a") }, addEventListener: (t: string, f: (e: Event) => void) => on.set(t, f), removeEventListener: () => undefined };
    const done: string[] = [], waits: ((t: ShareTarget) => void)[] = [];
    installShareLinks(win as unknown as Window, { tab: () => ({ guest: false, server: "https://based.example.com" }), openPage: (id) => done.push(id), enterGuest: () => done.push("guest"), gone: () => done.push("gone") },
      () => new Promise((r) => { waits.push(r); }));
    const go = (hash: string) => { win.location.hash = hash; on.get("popstate")!({ stopImmediatePropagation: () => undefined } as Event); };
    go(link("bdl_a"));
    go(link("bdl_b"));
    waits[1]!({ kind: "page", id: "b" });
    waits[0]!({ kind: "page", id: "a" });
    await flush();
    expect(done).toEqual(["b"]);
    go(link("bdl_a"));
    go("#home");
    waits[2]!({ kind: "page", id: "a" });
    await flush();
    expect(done).toEqual(["b"]);
    expect(sameServer("https://based.example.com/Team", "https://based.example.com/team")).toBe(false);
  });

  it("die Serveradresse endet vor „?“ und „#“, ein Unterpfad bleibt (E16-020)", () => {
    for (const url of ["https://host.example/based#home", "https://host.example/?x=1", "https://host.example/#"]) expect(validateSyncForm({ url, token: "tok" })).toMatchObject({ ok: false, field: "url" });
    expect(validateSyncForm({ url: "https://host.example/based/", token: "tok" })).toMatchObject({ ok: true, config: { url: "https://host.example/based" } });
  });

  it("vor der Auskunft über das Konto verspricht der Knopf keine Anmeldung (E16-021)", async () => {
    syncConfig._use(new SecretStore(kv()));
    await syncConfig.save({ url: "https://host.example", token: "t" });
    const m = mount(<SyncDenied status={{ state: "error", detail: "HTTP 401 unauthorized" }} route={{ name: "home" }} onNavigate={() => undefined} />);
    expect(m.text()).toContain("Sync settings…");
    await act(async () => { account.answer!(true); await flush(); });
    expect(m.text()).toContain("Sign in again…");
    m.unmount();
  });

  it("ein anderes Fenster blendet einen Kalender aus: hier gilt es auch (E16-015)", () => {
    hiddenCalendarIDs.set(["x"]);
    let told = 0;
    const off = hiddenCalendarIDs.subscribe(() => { told += 1; });
    localStorage.setItem("based.calendar.hidden", JSON.stringify(["x", "y"]));
    window.dispatchEvent(new StorageEvent("storage", { key: "based.calendar.hidden" }));
    expect([hiddenCalendarIDs.get(), told]).toEqual([["x", "y"], 1]);
    off();
  });
});

/** Wie der echte Browser: Schritte im Verlauf melden sich erst nach dem laufenden Ereignis. */
function browser(hash: string) {
  const entries: { state: unknown; hash: string }[] = [{ state: null, hash }];
  let at = 0;
  const pop: (() => void)[] = [];
  const go = (d: number) => void Promise.resolve().then(() => { if (at + d < 0 || at + d >= entries.length) return; at += d; pop.forEach((f) => f()); });
  const win = {
    location: { get hash() { return entries[at]!.hash; } },
    history: {
      get state() { return entries[at]!.state; }, go,
      replaceState(state: unknown, _t: string, url: string) { entries[at] = { state, hash: url }; },
      pushState(state: unknown, _t: string, url: string) { entries.splice(++at); entries.push({ state, hash: url }); },
    },
    addEventListener: (_: string, f: () => void) => pop.push(f),
  } as unknown as Pick<Window, "location" | "history" | "addEventListener">;
  return { win, go, hash: () => entries[at]!.hash };
}
const page = (id: string): Route => ({ name: "page", id });
const noTabs: TabsStorage = { load: () => undefined, save: () => undefined };

describe("Verlauf", () => {
  it("„Keep editing“ lässt Vor stehen, auch nach zweimal schnell Zurück (E16-016)", async () => {
    const b = browser("#page-a"), h = new History(b.win, noTabs);
    h.navigate(page("b"));
    h.navigate(page("c"));
    b.go(-1);
    await flush();
    expect(h.route).toEqual(page("b"));
    let dirty = true, answers: ((ok: boolean) => void)[] = [];
    h.setLeaveGuard({ needs: () => dirty, ask: () => new Promise<boolean>((r) => { answers.push(r); }) });
    const say = async (v: boolean) => { const all = answers; answers = []; all.forEach((f) => f(v)); await flush(); };
    b.go(-1);
    await flush();
    await say(false);
    expect([h.route, b.hash()]).toEqual([page("b"), "#page-b"]);
    b.go(-1);
    b.go(-1);
    await vi.waitFor(() => expect(answers.length).toBe(1));
    await say(false);
    expect([h.route, b.hash()]).toEqual([page("b"), "#page-b"]);
    b.go(1);
    await flush();
    await say(true);
    expect([h.route, b.hash()]).toEqual([page("c"), "#page-c"]);
    dirty = false;
    b.go(-1);
    await flush();
    expect([h.route, b.hash()]).toEqual([page("b"), "#page-b"]);
  });

  it("Tab schließen, dabei kommt ein dritter dazu: die andere Hälfte wird eigens gefragt (E16-010)", async () => {
    const h = new History(browser("#page-a").win, noTabs);
    h.openBeside(page("b"));
    const { left, right } = h.split!;
    h.activate(left.id);
    const asked: string[][] = [], answers: ((ok: boolean) => void)[] = [];
    h.setLeaveGuard({ needs: () => true, ask: (ids) => { asked.push([...ids]); return new Promise<boolean>((r) => { answers.push(r); }); } });
    h.close(left.id);
    expect(asked).toEqual([[left.id]]);
    h.openTab(page("c"), { background: true });
    answers[0]!(true);
    await flush();
    // Still verschwindet sie nicht: Rückt der neue Tab nach, wird auch für sie gefragt.
    expect(asked[1]).toEqual([left.id, right.id]);
    answers[1]!(false);
    await flush();
    expect([h.split?.left.id, h.split?.right.id]).toEqual([left.id, right.id]);
  });

  it("leere Seite: Zurück und gleich wieder Vor räumt sie trotzdem weg (E16-017)", async () => {
    vi.useFakeTimers();
    let tabs: { route: Route }[] = [];
    const subs = new Set<() => void>(), sent: string[] = [], slow = held<boolean>();
    const client = { settled: async () => undefined, command: async (c: { op: string }) => { sent.push(c.op); return c.op === "restoreUntouched" ? slow.p : true; } } as unknown as StoreClient;
    const off = watchNewPages(client, { subscribe: (f) => { subs.add(f); return () => subs.delete(f); }, get tabs() { return tabs; } });
    const go = (r: Route) => { tabs = [{ route: r }]; subs.forEach((f) => f()); };
    noteNewPage("leer");
    go(page("leer"));
    go({ name: "home" });
    await vi.advanceTimersByTimeAsync(LEAVE_MS + 10);
    go(page("leer"));
    go({ name: "home" });
    slow.done(true);
    await vi.advanceTimersByTimeAsync(LEAVE_MS + 10);
    expect(sent).toEqual(["trashUntouched", "restoreUntouched", "trashUntouched"]);
    off();
  });
});

describe("Suche, Menüs und Tasten", () => {
  it("umbenannt, während die Liste unterwegs ist: die Suche kennt den neuen Namen (E16-022)", async () => {
    const first = held<{ id: string; title: string }[]>();
    let n = 0;
    registerObjectSource({ type: "person", list: async () => (n += 1) === 1 ? first.p : [{ id: "p", title: "Mira Neu" }] });
    const search = objectDirectory(() => undefined).search("mira");
    await flush();
    objectsChanged(["person"]);
    first.done([{ id: "p", title: "Mira Alt" }]);
    expect((await search).map((h) => h.title)).toEqual(["Mira Neu"]);
  });

  it("eine hängende Kundenabfrage gibt nach der Frist die nächste frei (E16-023)", async () => {
    vi.useFakeTimers();
    let n = 0;
    const customers = async () => (n += 1) === 1 ? new Promise(() => undefined) : { people: [{ id: "p", name: "Mira" }], companies: [] };
    const off = registerBuiltinObjectSources({ getState: () => ({}), subscribe: () => () => undefined, subscribeObjects: () => () => undefined, customers, calls: async () => [], agents: async () => [], chatList: async () => [], agentSnapshot: async () => ({ projects: [], runs: [] }), driveSnapshot: async () => ({ files: [], folders: [] }) } as unknown as StoreClient);
    const dir = objectDirectory(() => undefined);
    void dir.search("mira");
    await vi.advanceTimersByTimeAsync(11_000);
    const again = dir.search("mira");
    await vi.advanceTimersByTimeAsync(100);
    expect((await again).map((h) => h.link)).toContain("based://person/p");
    off();
  });

  it("„Open“ auf einem Link führt genau dorthin, wohin er zeigt (E16-024)", () => {
    const route: Route = { name: "customer", kind: "company", id: "c1", tab: "notes" } as Route;
    const a = document.createElement("a");
    a.setAttribute("href", "#" + routeToHash(route));
    document.body.append(a);
    const hit = objectAt(a)!, opened: Route[] = [];
    const ctx = { open: (r: Route) => opened.push(r) } as unknown as ObjectContext;
    const open = objectMenu(hit.ref, hit.el, ctx, hit.route).find((x) => "label" in x && x.label === "Open") as { run: () => void };
    open.run();
    expect(opened).toEqual([routeFromHash("#" + routeToHash(route))]);
    expect(JSON.stringify(opened)).toContain("notes");
    a.remove();
  });

  it("„create“ und „add“ finden dieselben Befehle wie „new“ (E16-025)", () => {
    const named = (q: string) => matchCommands(q, { ai: true, channel: "nightly" as never }).map((c) => c.label);
    const all = named("new");
    expect(all.length).toBeGreaterThan(0);
    expect(named("create " + all[0]!.replace(/^New /, ""))).toContain(all[0]);
    expect(named("add " + all[0]!.replace(/^New /, ""))).toContain(all[0]);
  });

  it("⌃A gehört am Mac dem Text, ⌘A wählt weiter alles (E16-026)", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    document.body.innerHTML = `<div class="panel"><input class="page-title" value="Titel"></div>`;
    const asked: string[] = [];
    const off = installSelectAll(window);
    const input = document.querySelector("input")!;
    input.select();
    const spy = vi.spyOn(Element.prototype, "closest").mockImplementation(function (this: Element) { asked.push("sah hin"); return null; });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true }));
    expect(asked).toEqual([]);
    spy.mockRestore();
    off();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("Klammern, die ⌥ brauchen, gelten mit ⌘ als Zurück und Vor (E16-027)", () => {
    const key = (k: string, more = {}) => matchShortcut({ key: k, metaKey: true, ctrlKey: false, shiftKey: false, altKey: true, code: "Digit5", ...more } as never, { apple: true });
    expect([key("["), key("]")]).toEqual([{ kind: "back" }, { kind: "forward" }]);
    expect(key("[", { metaKey: false })).toBeUndefined();
    expect(matchShortcut({ key: "[", metaKey: false, ctrlKey: true, shiftKey: false, altKey: true } as never, { apple: false })).toBeUndefined();
  });

  it("Agents bleibt unten, auch wenn man bei ausgeschalteter AI etwas verschiebt (E16-028)", () => {
    const on = { advanced: true, ai: true, workspace: true }, off = { ...on, ai: false };
    const low = moveNav(EMPTY_NAV_PREFS, "team", "footer", undefined, on);
    expect(navPlace("team", low, on)).toBe("footer");
    const after = moveNav(low, "mail", "top", "tasks", off);
    expect(navPlace("team", after, on)).toBe("footer");
    expect(after.footerOrder!.indexOf("team")).toBe(low.footerOrder!.indexOf("team"));
  });
});
