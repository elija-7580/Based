// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Zweite Durchsicht, Teil 8 (Verbindungen; Astra Runde 2, 27.12.2026): E8-009 bis E8-014 und E8-026 bis E8-034.
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import type { GithubConnection } from "../brain/github.js";
import { contactsConnectionSource } from "./contactSource.js";
import { ConnectionsScreen } from "./ConnectionsScreen.js";
import { GithubSetup, githubConnectionSource, githubItem, type GithubDeps } from "./githubSource.js";
import { mergeAccounts, primaryAction } from "./model.js";
import { waitAtServer } from "./oauth.js";
import { afterConnect, newRow, offerStatus } from "./providers.js";
import { servesStep } from "./setup.js";
import { registerConnectionSource, type ConnectionItem, type ConnectionOffer } from "./sources.js";

vi.mock("./builtin.js", async (original) => ({ ...(await original<object>()), MARKET_ORDER: [], registerBuiltinConnections: () => {} }));
vi.mock("./serverAgents.js", () => ({ registerServerAgentConnections: () => {} }));
vi.mock(import("../mail/store.js"), async (original) => ({ ...await original(), serverAccess: async () => ({ url: "https://based.test", token: "owner" }) }));

const later = <T,>() => { let done!: (v: T) => void, fail!: (e: Error) => void; const promise = new Promise<T>((a, b) => { done = a; fail = b; }); return { promise, done, fail }; };
let view: ReturnType<typeof mountView>;
let off: (() => void) | undefined;
const mount = (node: ReactNode) => { view = mountView(node); return view; };
const settle = () => new Promise((r) => setTimeout(r, 15));
const text = () => document.body.textContent ?? "";
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label));
const row = (id: string) => document.querySelector<HTMLElement>(`[data-row="${id}"]`);
const press = (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); el.click(); return settle(); };
const proto = HTMLDialogElement.prototype, { showModal, close } = proto;
beforeEach(() => {
  sessionStorage.clear(); localStorage.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("CSS", { escape: (s: string) => s });
  HTMLElement.prototype.scrollIntoView = () => {};
  HTMLElement.prototype.showPopover ??= () => {}; HTMLElement.prototype.hidePopover ??= () => {};
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
});
afterEach(() => { view?.close(); off?.(); off = undefined; Object.assign(proto, { showModal, close }); vi.unstubAllGlobals(); vi.useRealTimers(); });

// MARK: Die Seite mit einer Quelle, die der Test in der Hand hat

type Done = (message?: string, id?: string) => void;
function page(start: { items?: ConnectionItem[]; offers?: string[] }) {
  let version = 0, items = start.items ?? [];
  const listeners = new Set<() => void>(), done: Record<string, Done[]> = {};
  const offers = (start.offers ?? []).map((name): ConnectionOffer => ({
    id: name === "mail" ? name : "calendar:" + name, group: "accounts", icon: name === "mail" ? "mail" : "calendar", purpose: "Example", name: "Offer " + name,
    Form: ({ onDone }) => {
      const [value, setValue] = useState("");
      (done[name] ??= []).push(onDone);
      return <input aria-label={"Field " + name} value={value} onChange={(e) => setValue(e.target.value)} />;
    } }));
  off = registerConnectionSource({ id: "test", subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, getVersion: () => version, items: () => items, offers: () => offers });
  const status = { state: "local" };
  mount(<ConnectionsScreen client={{ subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient} embedded />);
  return { done, set: async (next: ConnectionItem[]) => { items = next; version++; for (const fn of listeners) fn(); await settle(); } };
}
const item = (id: string, more: Partial<ConnectionItem> = {}): ConnectionItem => ({ id, name: id, group: "accounts", icon: "calendar", state: "connected", actions: [], ...more });
const input = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
const write = (el: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return settle();
};
const key = async (k: string) => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await settle(); };
const search = (value: string) => write(document.querySelector<HTMLInputElement>("[data-testid=connections-search] input")!, value);
const current = () => document.querySelector("[aria-current=true]")?.getAttribute("data-row");
const toast = () => document.querySelector("[data-testid=connections-message]")?.textContent;

it("E8-009: die späte Antwort des ersten Formulars schließt das zweite nicht, auch nicht beim selben Angebot", async () => {
  const p = page({ offers: ["A", "B"] });
  for (const next of ["B", "A"]) {
    await press(row("add:calendar:A")!.querySelector("button"));
    const old = p.done["A"]!.at(-1)!;
    await key("Escape");
    expect(input("Field A")).toBeNull();
    await press(row("add:calendar:" + next)!.querySelector("button"));
    await write(input("Field " + next)!, "typed");
    old("Connected A.");
    await settle();
    expect(input("Field " + next)?.value).toBe("typed");
    expect(text()).toContain("Connected A.");
    await key("Escape");
  }
});

it("E8-010: Suchen nimmt einem offenen Formular nichts, neu oder beim Bearbeiten", async () => {
  const Edit = () => { const [v, setV] = useState(""); return <input aria-label="Edit field" value={v} onChange={(e) => setV(e.target.value)} />; };
  const p = page({ offers: ["A", "B"], items: [item("x", { Edit })] });
  await press(row("add:calendar:A")!.querySelector("button"));
  await write(input("Field A")!, "Team North");
  const field = input("Field A");
  await search("zzzzz");
  expect(input("Field A")).toBe(field);
  expect(row("add:calendar:B")).toBeNull();
  await search("");
  expect(input("Field A")).toBe(field);
  expect(field!.value).toBe("Team North");
  await key("Escape");
  await press(row("x"));
  await write(input("Edit field")!, "typed");
  await search("zzzzz");
  expect(input("Edit field")?.value).toBe("typed");
  await search("");
  // Woanders entfernt: das Formular geht zu, und die Tasten der Liste gehen wieder
  await p.set([item("y")]);
  expect(input("Edit field")).toBeNull();
  await key("j");
  expect(current()).toBe("y");
});

it("E8-012: gewählt wird die Zeile, die entstanden ist, nicht irgendeine neue", async () => {
  const p = page({ offers: ["ics"] });
  await press(row("add:calendar:ics")!.querySelector("button"));
  await p.set([item("calendar:alpha", { offerID: "calendar:ics" })]);
  p.done["ics"]!.at(-1)!("Connected Zulu.", "calendar:zulu");
  await settle();
  expect(current()).toBeUndefined();
  await p.set([item("calendar:alpha", { offerID: "calendar:ics" }), item("calendar:zulu", { offerID: "calendar:ics" })]);
  expect(current()).toBe("calendar:zulu");
  const want = { offer: { id: "mail" }, before: new Set<string>() };
  expect(newRow(want, [], [item("a", { offerID: "mail" })])?.id).toBe("a");
  expect(newRow(want, [], [item("a", { offerID: "mail" }), item("b", { offerID: "mail" })])).toBeUndefined();
  expect(newRow(want, [], [item("c", { offerID: "calendar:ics" })])).toBeUndefined();
});

it("bestätigt Mail in der gemeinsamen Zeile erst nach dem ersten Abgleich", async () => {
  const account = "team@example.org";
  const calendar = item("caldav:1", { account, offerID: "caldav:other", state: "configured" });
  const mail = item("mail:1", { account, offerID: "mail", icon: "mail", state: "connecting" });
  const p = page({ offers: ["mail"], items: [calendar] });
  await press(row("add:mail")!.querySelector("button"));
  await p.set([calendar, mail]);
  p.done["mail"]!.at(-1)!("Connected team@example.org.");
  await settle();
  expect(current()).toBe("account:" + account);
  expect(toast()).toBe("Connected team@example.org.");
  expect(row("add:mail")!.textContent).toContain("Connecting…");
  await p.set([calendar, mail, { ...mail, id: "mail:2", account: "other@example.org", state: "connected" }]);
  expect(toast()).toBe("Connected team@example.org.");
  await p.set([calendar, { ...mail, state: "connected" }]);
  expect(row("add:mail")!.textContent).toContain("Connected");
  expect(toast()).toBe("Connected team@example.org. It now works in Mail. Manage or remove it in its row.");
  // Ein leeres Kalenderverzeichnis derselben Anmeldung betrifft nur den Kalender.
  await p.set([{ ...calendar, calendarRead: { detail: "Check calendar access.", empty: true } }, { ...mail, state: "connected" }]);
  expect(toast()).toBe("Connected team@example.org. It now works in Mail. Manage or remove it in its row.");
});

it("zeigt einen fehlgeschlagenen Mail-Abgleich und überschreibt keine neuere Meldung", async () => {
  const mail = item("mail:1", { offerID: "mail", icon: "mail", state: "connecting" });
  const p = page({ offers: ["mail", "ics"] });
  await press(row("add:mail")!.querySelector("button"));
  p.done["mail"]!.at(-1)!("Connected team@example.org.");
  await settle();
  expect(toast()).toBe("Connected team@example.org.");
  await p.set([mail]);
  expect(current()).toBe("mail:1");
  // Nach der verspäteten Zeile kommt eine weitere dazu. Nur die erste gehört zur Meldung.
  await p.set([{ ...mail, state: "reconnect", stateText: "Check the password." }, { ...mail, id: "mail:2", state: "connected" }]);
  expect(toast()).toContain("Check the password.");
  expect(toast()).not.toContain("It now works");
  await press(row("add:calendar:ics")!.querySelector("button"));
  p.done["ics"]!.at(-1)!("Connected Work.");
  await settle();
  await p.set([{ ...mail, state: "connected" }]);
  expect(toast()).toBe("Connected Work. It now works in Calendar and Home. Manage or remove it in its row.");
});

it("E8-029: Cancel trifft die laufende Anmeldung, auch wenn schon etwas ansteht", async () => {
  const pause = vi.fn(async () => {}), signals: AbortSignal[] = [];
  const signIn = (signal?: AbortSignal) => new Promise<void>((_, no) => { signals.push(signal!); signal!.addEventListener("abort", () => no(new Error("Cancelled."))); });
  page({ items: [item("x", { state: "reconnect", actions: [{ id: "reconnect", label: "Sign in again", waits: true, run: signIn }, { id: "pause", label: "Pause", run: pause }] })] });
  await key("j");
  await key("r");
  await key("r");
  await key("p");
  expect(signals).toHaveLength(1);
  expect(pause).not.toHaveBeenCalled();
  await press(button("Cancel"));
  expect(signals[0]!.aborted).toBe(true);
  await vi.waitFor(() => expect(pause).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(row("x")!.hasAttribute("aria-busy")).toBe(false));
  expect(signals).toHaveLength(1);
});

it("E8-033: P und Enter führen beim angehaltenen Adressbuch zur Rückfrage", async () => {
  const run = vi.fn(async () => {});
  const paused = item("contacts:1", { state: "paused", actions: [{ id: "enable", label: "Enable sync", danger: true, confirm: "Both ways.", run }, { id: "remove", label: "Disconnect", danger: true, run }] });
  expect(primaryAction(paused)).toEqual({ kind: "action", id: "enable" });
  page({ items: [paused] });
  const asked = () => [...document.querySelectorAll("dialog")].find((d) => d.open && d.textContent?.includes("Both ways."));
  await key("j");
  for (const k of ["p", "Enter"]) {
    await key(k);
    await vi.waitFor(() => expect(asked()).toBeTruthy());
    await press([...asked()!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancel"));
    await vi.waitFor(() => expect(asked()).toBeUndefined());
  }
  expect(run).not.toHaveBeenCalled();
});

it("E8-032: eine Verbindung, die angehalten beginnt, heißt nicht „Connected“", () => {
  const paused = item("contacts:1", { offerID: "contacts:google", state: "paused" });
  expect(offerStatus({ id: "contacts:google" }, [], [paused])).toMatchObject({ connected: 1, paused: true });
  expect(offerStatus({ id: "contacts:google" }, [], [paused, { ...paused, id: "2", state: "connected" }])?.paused).toBeUndefined();
  expect(afterConnect({ id: "contacts:google", worksIn: "People" }, paused)).toBe("");
  expect(afterConnect({ id: "contacts:google", worksIn: "People" })).toBe("");
  expect(afterConnect({ id: "calendar:ics", worksIn: "Calendar" })).toContain("It now works in Calendar.");
});

it("E8-034: ein Konto mit Mail und Kalender steht in beiden Schritten der Einrichtung", () => {
  const [both] = mergeAccounts([item("mail:1", { icon: "mail", account: "a@example.org" }), item("caldav:1", { account: "a@example.org" })]);
  expect(["mail", "calendar", "models"].map((s) => servesStep(both!, s as "mail"))).toEqual([true, true, false]);
  expect(servesStep(item("mail:2"), "calendar")).toBe(false);
});

// MARK: GitHub

const connection = (login: string, repositories: GithubConnection["repositories"] = []): GithubConnection => ({ source: "connection", token: true, webhook: true, login, repositories });
const repo = (name: string) => ({ repo: name, private: false });
function github(over: Partial<GithubDeps["api"]>, more: Partial<GithubDeps> = {}) {
  const api = { connection: async () => connection("ada"), repositories: async () => ({ repositories: [repo("ada/one"), repo("ada/two")] }), webhook: async () => undefined, status: async () => undefined, save: async () => connection("ada"), ...over };
  return { server: async () => ({ url: "https://based.test", token: "owner" }), projects: () => [], createProject: async (n: string) => "p-" + n, ...more, api } as unknown as GithubDeps;
}
const choose = async (name: string, label: string) => {
  const at = document.querySelector<HTMLElement>(`[data-testid=github-repo][aria-label="${name}"]`)!;
  // Die Menüs hängen außerhalb der Zeile, in der Reihenfolge der Zeilen
  const nth = [...document.querySelectorAll("[data-testid=github-repo]")].indexOf(at);
  const option = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=option]")].filter((x) => x.textContent?.startsWith(label)).at(nth);
  await press(at.querySelector("button"));
  await vi.waitFor(() => expect(option()).toBeTruthy());
  await press(option());
};

it("E8-013: scheitert das zweite neue Projekt, legt „Save“ das erste kein zweites Mal an", async () => {
  let refuse = true;
  const createProject = vi.fn(async (name: string) => { if (name === "two" && refuse) throw new Error("offline"); return "p-" + name; });
  const save = vi.fn(async (..._: unknown[]) => connection("ada"));
  mount(<GithubSetup deps={github({ save } as never, { createProject })} onDone={() => {}} />);
  await vi.waitFor(() => expect(text()).toContain("ada/two"));
  await choose("ada/one", "New project");
  await choose("ada/two", "New project");
  view.press("Save");
  await vi.waitFor(() => expect(text()).toContain("offline"));
  refuse = false;
  view.press("Save");
  await vi.waitFor(() => expect(text()).toContain("Saved."));
  expect(createProject.mock.calls.map(([n]) => n)).toEqual(["one", "two", "two"]);
  expect(save.mock.calls[0]![1]).toMatchObject({ repositories: [{ repo: "ada/one", projectID: "p-one" }, { repo: "ada/two", projectID: "p-two" }] });
});

it("E8-014, E8-027: nach dem Wechsel des Kontos zählt nur dessen Liste, ohne den alten Filter", async () => {
  const slow = later<{ repositories: ReturnType<typeof repo>[] }>();
  let asked = 0;
  mount(<GithubSetup deps={github({ repositories: async () => (asked++ ? { repositories: [repo("bo/one"), repo("bo/two")] } : slow.promise), save: async () => connection("bo") } as never)} onDone={() => {}} />);
  await vi.waitFor(() => expect(text()).toContain("@ada"));
  view.press("Replace token…");
  view.type("Access token", "github_pat_example_example");
  view.press("Connect");
  await vi.waitFor(() => expect(text()).toContain("bo/two"));
  slow.done({ repositories: [repo("ada/old")] });
  await settle();
  expect(text()).toContain("@bo");
  expect(text()).not.toContain("ada/old");
});

it("E8-027: der Filter des alten Kontos versteckt die Repositories des neuen nicht", async () => {
  let asked = 0;
  mount(<GithubSetup deps={github({ repositories: async () => ({ repositories: asked++ ? [repo("bo/one"), repo("bo/two")] : Array.from({ length: 9 }, (_, i) => repo("ada/r" + i)) }), save: async () => connection("bo") } as never)} onDone={() => {}} />);
  await vi.waitFor(() => expect(text()).toContain("ada/r8"));
  view.type("Filter repositories", "zzzzz");
  expect(text()).toContain("No repository matches.");
  view.press("Replace token…");
  view.type("Access token", "github_pat_example_example");
  view.press("Connect");
  await vi.waitFor(() => expect(text()).toContain("bo/one"));
});

it("E8-011, E8-026: beim Speichern sind die Projekte fest, und die Liste erfährt sofort davon", async () => {
  const wait = later<GithubConnection>(), onSaved = vi.fn();
  mount(<GithubSetup deps={github({ save: () => wait.promise } as never)} onDone={() => {}} onSaved={onSaved} />);
  await vi.waitFor(() => expect(text()).toContain("ada/one"));
  view.press("Save");
  const picker = document.querySelector<HTMLButtonElement>('[aria-label="ada/one"] button')!;
  expect(picker.disabled || picker.getAttribute("aria-disabled") === "true").toBe(true);
  wait.done(connection("ada"));
  await vi.waitFor(() => expect(text()).toContain("Saved."));
  expect(onSaved).toHaveBeenCalledOnce();
});

it("E8-026: das Token gilt, auch wenn die Liste danach nicht lädt", async () => {
  const onSaved = vi.fn();
  mount(<GithubSetup deps={github({ connection: async () => ({ ...connection("x"), source: "none", token: false }), repositories: async () => { throw new Error("offline"); } } as never)} onDone={() => {}} onSaved={onSaved} />);
  await vi.waitFor(() => expect(view.maybeField("Access token")?.disabled).toBe(false));
  await settle();
  view.type("Access token", "github_pat_example_example");
  view.press("Connect");
  await vi.waitFor(() => expect(text()).toContain("offline"));
  expect(onSaved).toHaveBeenCalledOnce();
});

it("E8-028: eine unbekannte Zahl ist keine Null", () => {
  const c = connection("ada", [{ repo: "a/b", projectID: "p", write: false, tasks: true }]);
  expect(githubItem(c, undefined, { actions: [] })!.stateText).toMatch(/^Issue count not available/);
  expect(githubItem(c, { enabled: true, repositories: [{ repo: "a/b", count: 0 }] }, { actions: [] })!.stateText).toMatch(/^0 issues/);
});

// MARK: Server nicht zu erreichen

it("E8-031: ein Ausfall beim ersten Öffnen und bei gemeinsamen Konten wird gesagt, ein alter Server nicht", async () => {
  let status = 500;
  const answer = async () => { if (status !== 200) throw Object.assign(new Error("down"), { status }); return connection("ada"); };
  const git = githubConnectionSource(github({ connection: answer } as never));
  const refresh = async (s: { refresh?(): void }) => { s.refresh!(); await settle(); };
  await refresh(git);
  expect(git.unreachable!()).toBe("GitHub");
  status = 404;
  await refresh(git);
  expect(git.unreachable!()).toBeUndefined();

  let up = true;
  vi.stubGlobal("fetch", async () => { if (!up) throw new TypeError("Failed to fetch"); return Response.json({ accounts: [{ id: "g", provider: "google", gmailAccountID: "1", name: "G", user: "a@example.org", enabled: true, linked: 3 }] }); });
  const contacts = contactsConnectionSource(), gmail = item("mail:1", { offerID: "mail:google", icon: "mail" });
  await refresh(contacts);
  expect(contacts.withSharedContacts(gmail).stateText).toBe("Contacts · 3 linked");
  up = false;
  await refresh(contacts);
  expect(contacts.unreachable!()).toBe("Address books");
  expect(contacts.withSharedContacts(gmail).stateText).toBe("Contacts: the server could not be reached");
});

it("E8-030: ein Server, der nur Fehler liefert, lässt die Anmeldung nicht ewig warten", async () => {
  vi.useFakeTimers();
  const request = vi.fn(async () => new Response(null, { status: 500 }));
  vi.stubGlobal("fetch", request);
  const waiting = expect(waitAtServer({ url: "https://based.test", token: "owner" }, "s")).rejects.toThrow("could not check the sign-in");
  await vi.advanceTimersByTimeAsync(10_000);
  await waiting;
  expect(request).toHaveBeenCalledTimes(3);
});

it("E8-030: die Anmeldung bei Google Contacts lässt sich abbrechen, ein geschlossenes Fenster wird genannt", async () => {
  const popup = { closed: false, close: vi.fn(), location: { replace: vi.fn() }, opener: null };
  vi.stubGlobal("open", () => popup);
  vi.stubGlobal("fetch", async (url: string) => Response.json(url.endsWith("/client") ? { configured: true } : url.split("?")[0]!.endsWith("/start") ? { url: "https://accounts.google.com/x", state: "s" } : { pending: true }));
  const Form = contactsConnectionSource().offers().find((o) => o.id === "contacts:google")!.Form, cancel = vi.fn();
  mount(<Form onDone={() => {}} onCancel={cancel} />);
  await vi.waitFor(() => expect(document.querySelector("[data-testid=contacts-google-shared]")).toBeTruthy());
  view.press(/Sign in with Google/);
  await vi.waitFor(() => expect(text()).toContain("Finish signing in"));
  popup.closed = true;
  await vi.waitFor(() => expect(text()).toContain("looks closed"), { timeout: 2500 });
  view.press("Cancel");
  expect(cancel).toHaveBeenCalledOnce();
});

it("keeps the calendar shortcut before a long list of connected calendars", async () => {
  const items = Array.from({ length: 60 }, (_, i) => item("calendar:team-" + i, { offerID: "calendar:ics" }));
  page({ items, offers: ["ics"] });
  await settle();
  const shortcut = button("Add calendar");
  const rows = document.querySelectorAll('[data-testid="connection"]');
  expect(rows).toHaveLength(60);
  expect(shortcut).toBeTruthy();
  expect(shortcut!.compareDocumentPosition(rows[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await press(shortcut);
  await vi.waitFor(() => expect(text()).toContain("Calendar link (.ics)"));
});

/** Die Seite mit einem offenen Formular, dessen Felder erst mit `ready` kommen (wie bei Google: erst „Checking Google sign-in…“). */
async function lateForm() {
  let ready = () => {};
  const Form = () => {
    const [shown, setShown] = useState(false);
    ready = () => setShown(true);
    return shown ? <input aria-label="Late field" /> : <p role="status">Checking sign-in…</p>;
  };
  off = registerConnectionSource({ id: "test", subscribe: () => () => {}, getVersion: () => 0, items: () => [], offers: () => [{ id: "calendar:one", group: "accounts", icon: "calendar", purpose: "Example", name: "Offer one", Form }] });
  const status = { state: "local" };
  mount(<ConnectionsScreen client={{ subscribe: () => () => {}, getState: () => ({ status }) } as unknown as StoreClient} embedded />);
  await press(row("add:calendar:one")?.querySelector("button"));
  // Ohne Feld hält das Formular selbst den Fokus. Sonst läge er frei, und die Hülle gäbe ihn der nächsten Karte.
  await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector("[data-testid=connection-dialog]")));
  return { ready: () => ready() };
}

it("hält den Fokus im Formular, dessen Felder erst später kommen, und setzt ihn dann ins erste Feld", async () => {
  (await lateForm()).ready();
  await vi.waitFor(() => expect(document.activeElement).toBe(input("Late field") ?? "noch kein Feld"));
});

it("holt den Fokus nicht zurück, wenn jemand weitergeht, bevor die Felder da sind", async () => {
  const form = await lateForm(), search = document.querySelector<HTMLInputElement>("[data-testid=connections-search] input")!;
  search.focus();
  form.ready();
  await vi.waitFor(() => expect(input("Late field")).toBeTruthy());
  await settle();
  expect(document.activeElement).toBe(search);
});
