// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Astras Durchsicht von Tastatur, Reitern und geteilter Ansicht (E15): je Befund ein Test (E15-015 in guestTrash.test.ts, E15-026 in arrowNav.test.ts).
import { flushSync } from "react-dom";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import { aiSetting } from "./ai.js";
import { useListKeys as useAreaListKeys } from "./areaKeys.js";
import { ActivePane, PaneTab } from "./areaSidebar.js";
import { SplitMenu } from "./AreaTopbar.js";
import { waitForCompanyCode } from "./companySignIn.js";
import { editShownMentions, shownMentions } from "./composeMention.js";
import { composerDraft } from "./composerDraft.js";
import { requestCreate, takePending, useCreateIntent } from "./createIntent.js";
import { confirmLeave, registerDraft } from "./draftGuard.js";
import { revealRange } from "./findInPage.js";
import { followSync } from "./followSync.js";
import { beginFreshPage, cancelFreshPage, takeTypedAhead } from "./freshPage.js";
import { installGoKeys, type GoAction } from "./goKeys.js";
import { guestPageFromSearch, guestSearch, guestIDFromSearch, loadGuest, rememberGuest, watchGuestRevocation } from "./guest.js";
import { guestAllowsKey } from "./guestScope.js";
import { installHistoryGestures } from "./historyGestures.js";
import { holdTyping } from "./holdTyping.js";
import { workspaceKeys } from "./jumpKeys.js";
import { KEYMAP } from "./keymap.js";
import { currentLayout, updateLayout } from "./layoutOptions.js";
import { listActions, listKeyAction, useListKeys } from "./listKeys.js";
import { syncConfig } from "./storage.js";

const ends: (() => void)[] = [];
const end = (f: () => void) => { ends.push(f); };
beforeEach(() => { Element.prototype.scrollIntoView ??= () => {}; });
afterEach(() => {
  for (const f of ends.splice(0).reverse()) f();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
});
const press = (on: EventTarget, key: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true, ...more });
  flushSync(() => { on.dispatchEvent(e); });
  return e;
};
const add = (tag: "input" | "textarea" | "div" | "span" | "button" | "dialog", set: object = {}, to: Element = document.body) => {
  const el = Object.assign(document.createElement(tag) as HTMLInputElement, set);
  to.append(el);
  return el;
};

describe("Erwähnungen und Entwürfe", () => {
  const link = (id: string) => `[Alex](based://page/${id})`;
  it("E15-001: Heißen zwei Erwähnungen gleich, sagt die Schreibmarke, welche gelöscht wurde", () => {
    const [a, b] = [link("AAAAAAAAAAAAAAAAAAAAAAAAAA"), link("BBBBBBBBBBBBBBBBBBBBBBBBBB")];
    expect(shownMentions(`${a} ${b}`)).toBe("@Alex @Alex");
    expect(editShownMentions(`${a} ${b}`, "@Alex", 5).text).toBe(a);
    expect(editShownMentions(`${a} ${b}`, "@Alex", 0).text).toBe(b);
    // Eine Marke, die nicht zum Text passt, zählt nicht.
    expect(editShownMentions(`${a} ok`, "@Alex okay", 2).text).toBe(`${a} okay`);
  });

  it("E15-005: dieselben Worte noch einmal geschrieben sind die nächste Nachricht", () => {
    const d = composerDraft("e15");
    d.write("Weiter");
    const at = d.revision();
    d.write("Neu"); d.write("Weiter");
    d.acknowledge("Weiter", at);
    expect(d.read()).toBe("Weiter");
    d.acknowledge("Weiter", d.revision());
    expect(d.read()).toBe("");
  });

  it("E15-006: Zeigt die Ansicht bei der Antwort ein anderes Ding, wird für dieses neu gefragt", async () => {
    const thing = { id: "a", label: "A", open: new Set(["a", "b"]) };
    const o = { get id() { return thing.id; }, get label() { return thing.label; }, dirty: () => thing.open.has(thing.id), save: async () => true, discard: () => { thing.open.delete(thing.id); } };
    const asked: string[] = [];
    const ok = await confirmLeave(o, async (text) => {
      asked.push(text);
      if (asked.length === 1) { Object.assign(thing, { id: "b", label: "B" }); return "alt"; }
      return "cancel";
    });
    expect(ok).toBe(false);
    expect(asked.map((t) => t[1])).toEqual(["A", "B"]);
    expect([...thing.open]).toEqual(["a", "b"]);
  });

  it("E15-008: Ein gespeicherter Entwurf, der inzwischen wieder geändert ist, wird noch einmal gefragt", async () => {
    const dirty = { a: true, b: true };
    const own = (k: "a" | "b") => ({ label: k, active: () => true, dirty: () => dirty[k], save: async () => { dirty[k] = false; return true; }, discard: () => { dirty[k] = false; } });
    end(registerDraft(own("a"))); end(registerDraft(own("b")));
    const asked: string[] = [];
    expect(await confirmLeave(undefined, async (text) => {
      asked.push(text[1]!);
      if (asked.length === 2) dirty.a = true; // während der Frage zu B weitergeschrieben
      return "ok";
    })).toBe(true);
    expect(asked).toEqual(["a", "b", "a"]);
    expect(dirty).toEqual({ a: false, b: false });
  });
});

describe("Lostippen, bevor das Feld da ist", () => {
  const typed = (text: string) => { for (const k of text.split(/(Enter)|/).filter(Boolean)) press(document.body, k); };

  it("E15-002: Ein altes Feld und ein Suchfeld bekommen das Getippte nicht, das neue schon", () => {
    vi.useFakeTimers();
    const old = add("input", { value: "alt" });
    holdTyping();
    typed("Milch");
    const title = add("input");
    title.focus();
    old.focus(); // drängt sich dazwischen, bevor eingesetzt wird
    vi.advanceTimersByTime(1);
    expect([old.value, title.value]).toEqual(["alt", "Milch"]);
    expect(document.activeElement).toBe(title);

    holdTyping();
    typed("Brot");
    const search = add("input", { type: "search" });
    search.focus();
    vi.advanceTimersByTime(10);
    expect(search.value).toBe("");
    const next = add("textarea");
    next.focus();
    vi.advanceTimersByTime(1);
    expect(next.value).toBe("Brot");
  });

  it("E15-003: Geht das Formular erst nach 16 Sekunden auf, steht der Text trotzdem darin", () => {
    vi.useFakeTimers();
    holdTyping();
    expect(press(document.body, "M").defaultPrevented).toBe(true);
    vi.advanceTimersByTime(16_000);
    // Aufgefangen wird nicht mehr: Die Tasten gelten wieder, wo der Fokus ist.
    expect(press(document.body, "x").defaultPrevented).toBe(false);
    const title = add("input");
    title.focus();
    vi.advanceTimersByTime(1);
    expect(title.value).toBe("M");
  });

  it("E15-003: Ohne Getipptes endet das Auffangen nach drei Sekunden, ein Klick daneben beendet es sofort", () => {
    vi.useFakeTimers();
    holdTyping();
    vi.advanceTimersByTime(3001);
    expect(press(document.body, "a").defaultPrevented).toBe(false);
    holdTyping();
    press(document.body, "a");
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    const title = add("input");
    title.focus();
    vi.advanceTimersByTime(1);
    expect(title.value).toBe("");
  });

  it("E15-004: „Plan“, Enter, „Morgen“ bleibt im einzeiligen Titel ganz", () => {
    vi.useFakeTimers();
    holdTyping();
    typed("Plan"); press(document.body, "Enter"); typed("Morgen");
    const title = add("input");
    title.focus();
    vi.advanceTimersByTime(1);
    expect(title.value).toBe("Plan Morgen");
  });

  it("E15-010: Von einer Zeicheneingabe zählt nur die bestätigte Fassung", () => {
    const token = beginFreshPage();
    end(() => cancelFreshPage(token));
    const compose = (data: string) => window.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertCompositionText", data, cancelable: true }));
    window.dispatchEvent(new Event("compositionstart"));
    compose("k"); compose("ka"); compose("か");
    window.dispatchEvent(new Event("compositionstart"));
    compose("か");
    expect(takeTypedAhead()?.title).toBe("かか");
  });
});

describe("Listen", () => {
  it("E15-007: Enter auf einem Knopf in der Liste öffnet nicht die gewählte Zeile", () => {
    const open = vi.fn();
    const View = () => { const { props } = useListKeys({ count: 2, initial: 0, onOpen: open }); return <div data-testid="list" {...props}><button type="button">B</button></div>; };
    const v = mountView(<View />);
    end(v.close);
    expect(press(v.maybeButton("B")!, "Enter").defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
    press(v.host.querySelector("[data-testid=list]")!, "Enter");
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("E15-027: gehaltenes Enter öffnet einmal", () => {
    expect(listKeyAction({ key: "Enter", altKey: true }, 0, 2)).toEqual({ kind: "open", beside: true });
    expect(listKeyAction({ key: "Enter", altKey: true, repeat: true }, 0, 2)).toBeUndefined();
  });

  it("E15-028: Die Liste meldet, was sie kann", () => {
    const f = () => undefined;
    expect(listActions({ onOpen: f, onDone: f, onToggle: f })).toBe("open beside done select");
    expect(listActions({ onToggle: f })).toBe("select");
    expect(listActions({})).toBe("none");
  });

  function area() {
    const View = () => {
      const root = useRef<HTMLDivElement>(null);
      useAreaListKeys(root, "[data-r]");
      return <><div role="tree"><button type="button">Tree</button></div><div ref={root}><input type="search" aria-label="Search" /><button type="button" data-r>One</button></div></>;
    };
    const v = mountView(<ActivePane.Provider value={true}><View /></ActivePane.Provider>);
    end(v.close);
    return v;
  }
  it("E15-022: Pfeile im Seitenbaum holen den Fokus nicht in den Bereich, J schon", () => {
    const v = area(), tree = v.maybeButton("Tree")!;
    tree.focus();
    expect(press(tree, "ArrowDown").defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(tree);
    press(tree, "j");
    expect(document.activeElement).toBe(v.maybeButton("One"));
  });
  it("E15-023: Pfeil und Esc während der Zeichenauswahl gehören der Eingabehilfe", () => {
    const search = area().host.querySelector("input")!;
    search.focus();
    press(search, "ArrowDown", { isComposing: true });
    press(search, "Escape", { isComposing: true });
    expect(document.activeElement).toBe(search);
    press(search, "ArrowDown");
    expect(document.activeElement).not.toBe(search);
  });
});

describe("Folgetasten und Zurück", () => {
  function go() {
    const did: GoAction[] = [];
    end(installGoKeys(window, (a) => did.push(a)));
    return did;
  }
  it("E15-020: S gehalten ist ein Druck", () => {
    const did = go();
    press(document.body, "s"); press(document.body, "s", { repeat: true });
    expect(did).toEqual([]);
    press(document.body, "s");
    expect(did).toEqual([{ kind: "otherPane" }]);
  });
  it("E15-021: Ein Klick beendet die Folge", () => {
    const did = go();
    press(document.body, "s");
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    press(document.body, "c");
    expect(did).toEqual([{ kind: "create" }]);
  });

  function history() {
    const back = vi.fn();
    end(installHistoryGestures(window, { back, forward: vi.fn(), canBack: true, canForward: true }, undefined, true));
    return back;
  }
  it("E15-024: ⌘← in einem Feld mit „plaintext-only“ bleibt im Text", () => {
    const back = history(), field = add("div");
    field.setAttribute("contenteditable", "plaintext-only");
    expect(press(field, "ArrowLeft", { metaKey: true }).defaultPrevented).toBe(false);
    expect(back).not.toHaveBeenCalled();
    press(document.body, "ArrowLeft", { metaKey: true });
    expect(back).toHaveBeenCalledTimes(1);
  });
  it("E15-025: Über einer Rückfrage geht ⌘← nicht zurück", () => {
    vi.stubGlobal("CSS", { supports: () => false });
    end(() => vi.unstubAllGlobals());
    const back = history(), dialog = add("dialog");
    dialog.setAttribute("open", "");
    expect(press(add("button", {}, dialog), "ArrowLeft", { metaKey: true }).defaultPrevented).toBe(true);
    expect(back).not.toHaveBeenCalled();
    // Geschlossen bleibt sie mit aria-modal im Baum (BasedConfirm in Drive, im Papierkorb, unter jeder Seite) und sperrt nichts.
    dialog.setAttribute("aria-modal", "true");
    dialog.removeAttribute("open");
    press(document.body, "ArrowLeft", { metaKey: true });
    window.dispatchEvent(new MouseEvent("mouseup", { button: 3, cancelable: true }));
    expect(back).toHaveBeenCalledTimes(2);
  });
});

describe("Geteilte Ansicht und zwei Fenster", () => {
  it("E15-009: „New task“ gilt der gemeinten Ansicht und nicht noch beim nächsten Besuch", () => {
    vi.useFakeTimers();
    const did: string[] = [];
    const Pane = ({ id }: { id: string }) => { useCreateIntent("task", () => did.push(id)); return null; };
    const v = mountView(<>{["left", "right"].map((id) => <PaneTab.Provider key={id} value={id}><Pane id={id} /></PaneTab.Provider>)}</>);
    end(v.close);
    requestCreate("task", "right");
    expect(did).toEqual(["right"]);
    requestCreate("person");
    vi.advanceTimersByTime(61_000);
    expect(takePending("person")).toBe(false);
  });

  const elsewhere = (key: string, value: string) => { localStorage.setItem(key, value); window.dispatchEvent(new StorageEvent("storage", { key })); };
  it("E15-012: Eine Änderung aus einem anderen Fenster geht nicht verloren", () => {
    updateLayout({ briefing: true });
    const raw = JSON.parse(localStorage.getItem("based.layout.v1")!) as Record<string, unknown>;
    localStorage.setItem("based.layout.v1", JSON.stringify({ ...raw, briefing: false }));
    const other = Object.keys(raw).find((k) => k !== "briefing" && typeof raw[k] === "boolean") as "briefing";
    updateLayout(Object.fromEntries([[other, !raw[other]]]));
    expect(currentLayout()).toMatchObject(Object.fromEntries([["briefing", false], [other, !raw[other]]]));
  });
  it("E15-013: AI in einem Fenster ausgeschaltet gilt auch im anderen", () => {
    aiSetting.set(true);
    const seen = vi.fn();
    end(aiSetting.subscribe(seen));
    const key = Object.keys(localStorage).find((k) => /ai/i.test(k))!;
    const on = localStorage.getItem(key)!;
    aiSetting.set(false);
    const off = localStorage.getItem(key)!;
    aiSetting.set(true);
    expect(localStorage.getItem(key)).toBe(on);
    seen.mockClear();
    elsewhere(key, off);
    expect(aiSetting.get()).toBe(false);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("E15-019: Projects bietet Agents an, Voice notes die Meetings", () => {
    const labels = (route: Parameters<typeof SplitMenu>[0]["route"]) => {
      const el = SplitMenu({ route, ai: true, homePage: undefined, onSplit: () => undefined }) as unknown as { props: { items?: { label: string }[] } };
      return JSON.stringify(el.props);
    };
    expect(labels({ name: "team", tab: "projects" })).toContain('"Agents"');
    expect(labels({ name: "team" })).not.toContain('"Agents"');
    expect(labels({ name: "calls", voice: true })).toContain('"Meetings"');
    expect(labels({ name: "meetings" })).not.toContain('"Meetings"');
  });

  it("E15-018: Eine Fundstelle wird in jeder Fläche geholt, die rollt, auch zur Seite", () => {
    const page = add("div"), table = add("div", {}, page), cell = add("span", { textContent: "BudgetQ4" }, table);
    table.style.overflowX = "auto";
    const size = (el: Element, o: Record<string, number>) => { for (const [k, value] of Object.entries(o)) Object.defineProperty(el, k, { value, configurable: true }); };
    size(page, { clientHeight: 600, scrollHeight: 4000, clientWidth: 900, scrollWidth: 900 });
    size(table, { clientHeight: 300, scrollHeight: 300, clientWidth: 900, scrollWidth: 2400 });
    page.getBoundingClientRect = () => new DOMRect(0, 0, 900, 600);
    table.getBoundingClientRect = () => new DOMRect(0, -page.scrollTop, 900, 300);
    const r = document.createRange();
    r.selectNodeContents(cell.firstChild!);
    let y = 300;
    r.getBoundingClientRect = () => new DOMRect(1500 - table.scrollLeft, y - page.scrollTop, 80, 20);
    revealRange(r, page);
    expect(page.scrollTop).toBe(0); // die Höhe stimmte schon
    expect(1500 - table.scrollLeft).toBe(410);
    y = 2000;
    revealRange(r, page);
    expect(2000 - page.scrollTop).toBe(290);
  });
});

describe("Gäste, Anmeldung und Synchronisierung", () => {
  it("E15-011: Zwei Links derselben Freigabe teilen den Zugang, jeder Tab behält seine Seite", async () => {
    const kept = new Map<string, string>();
    const vault = { getSecret: async (n: string) => kept.get(n), setSecret: async (n: string, v: string) => void kept.set(n, v), removeSecret: async (n: string) => void kept.delete(n) };
    const cfg = { server: "https://s.example", secret: "x" };
    const a = await rememberGuest(vault, { ...cfg, page: "A" }), b = await rememberGuest(vault, { ...cfg, page: "B" });
    expect(a).toBe(b);
    expect(await loadGuest(vault, a)).toEqual(cfg);
    expect(guestIDFromSearch(guestSearch(a, "A"))).toBe(a);
    expect(guestPageFromSearch(guestSearch(a, "A"))).toBe("A");
    expect(guestPageFromSearch(guestSearch(a))).toBeUndefined();
  });

  it("E15-014: Scheitert das Einschalten, wird es weiter versucht", async () => {
    vi.useFakeTimers();
    vi.spyOn(syncConfig, "load").mockResolvedValue({ url: "https://s.example", token: "t" });
    vi.spyOn(syncConfig, "unread").mockReturnValue(false);
    const announce = vi.spyOn(syncConfig, "announce").mockReturnValue(undefined);
    const setSync = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(undefined);
    followSync({ setSync, showNotice: vi.fn() }, 100);
    await vi.advanceTimersByTimeAsync(110);
    expect([setSync.mock.calls.length, announce.mock.calls.length]).toEqual([1, 0]);
    await vi.advanceTimersByTimeAsync(1000);
    expect([setSync.mock.calls.length, announce.mock.calls.length]).toEqual([2, 1]);
  });

  it("E15-016: Eine hängende Abfrage hält die nächste nicht auf", async () => {
    vi.useFakeTimers();
    const signals: (AbortSignal | null | undefined)[] = [], revoked = vi.fn(), events = new EventTarget();
    const fetcher = vi.fn((_: unknown, init?: RequestInit) => {
      signals.push(init?.signal);
      return signals.length === 1 ? new Promise<Response>(() => undefined) : Promise.resolve(Response.json({ error: "unauthorized" }, { status: 401 }));
    }) as unknown as typeof fetch;
    const w = watchGuestRevocation({ server: "https://s.example", secret: "x" }, revoked, { fetcher, events, intervalMs: 15_000, confirmMs: 0 });
    end(() => w.stop());
    w.poke();
    events.dispatchEvent(new Event("focus")); // gleich danach: die erste läuft noch
    expect(signals).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(6000);
    events.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(1);
    expect(signals[0]!.aborted).toBe(true);
    expect(revoked).toHaveBeenCalledTimes(1);
  });

  it("E15-017: Eine schon abgebrochene Anmeldung wartet nicht", async () => {
    const c = new AbortController();
    c.abort();
    await expect(waitForCompanyCode("state", c.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("Verzeichnis der Tasten", () => {
  const ids = (ai: boolean, channel: "dev" | "beta") => workspaceKeys(ai, channel, false).map((e) => e.id);
  it("E15-029: Ohne AI bleiben die Tasten der Aufgaben, die der Agenten gehen", () => {
    const off = ids(false, "dev");
    expect(off).toEqual(expect.arrayContaining(["tasks.new", "tasks.rename", "tasks.done", "tasks.status", "tasks.search"]));
    for (const id of ["tasks.assign", "home.allow", "home.deny", "home.ask", "home.retry", "people.ask", "calls.ask"]) expect(off, id).not.toContain(id);
    expect(ids(true, "dev")).toEqual(expect.arrayContaining(["tasks.assign", "home.allow", "people.ask"]));
  });
  it("E15-030: Die Beta nennt keine Tasten ausgeblendeter Bereiche", () => {
    const beta = ids(true, "beta");
    for (const id of ["mail.compose", "calendar.new"]) { expect(KEYMAP.some((e) => e.id === id), id).toBe(true); expect(beta, id).not.toContain(id); }
    expect(beta).toEqual(expect.arrayContaining(["quickFind", "newPage", "shortcuts"]));
    expect(ids(true, "dev")).toHaveLength(KEYMAP.length);
  });
  it("E15-031: Gäste sehen keine Handlungen der Bereiche, die Leiste klappt auch bei ihnen", () => {
    const shown = (id: string) => guestAllowsKey(KEYMAP.find((e) => e.id === id)!, true);
    expect(KEYMAP.some((e) => e.id === "action.create")).toBe(true);
    expect(shown("action.create")).toBe(false);
    expect([shown("toggleSidebar"), shown("quickFind"), shown("back")]).toEqual([true, true, true]);
  });
});
