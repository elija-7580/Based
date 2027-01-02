// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { addMeetingTrack, applyMeetingSummary, createMeeting, createPage, MemoryPersistence, replaceTranscript, setMeetingTitle, WorkspaceStore } from "@based/core";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { CallScreen } from "./CallScreen.js";
import { CallsScreen } from "./CallsScreen.js";

const recorder = vi.hoisted(() => ({ state: { recording: false, meetingID: undefined as string | undefined, summarizing: [], processing: [], warning: undefined as string | undefined }, startOnPage: vi.fn(async () => true),
  importOnPage: vi.fn(async () => true), summarize: vi.fn(async () => {}) }));
const model = vi.hoisted(() => ({ title: vi.fn(async () => "Budget for Vienna") }));
vi.mock("../chat/load.js", () => ({ chatWrite: model.title, loadChatRuntime: async () => ({}) }));
vi.mock("../editorSlot.js", () => ({ meetingHost: () => ({
  subscribe: () => () => {}, getState: () => recorder.state, canRecord: () => true, hasTranscriber: () => true, hasSummaryEngine: () => true, summaryAvailable: () => true, errorFor: () => undefined, startOnPage: recorder.startOnPage, importOnPage: recorder.importOnPage, summarize: recorder.summarize,
}) }));
vi.mock("../shell/ai.js", async (original) => ({ ...(await original<object>()), aiEnabled: () => true }));
vi.mock("../components/Connected.js", () => ({ Connected: () => null }));
vi.mock("./CallsSidebar.js", () => ({ CallsSidebar: () => null }));

const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let host: HTMLElement, root: Root, store: WorkspaceStore, id: string, pageID: string;
const command = vi.fn(async () => ({ ok: true }));
const showNotice = vi.fn();
const navigate = vi.fn();
let created: ((made: object | undefined) => void) | undefined;
/** Fragen, die gerade scheitern, und was Liste und Suche antworten. */
const broken = new Set<string>();
let rows: object[] = [];
let search: (query: string) => Promise<object[]> = async () => [];
const asked: { op: string }[] = [];
const assetGet = vi.fn(async () => ({ ok: false, message: "The file is missing." }));
const client = {
  objectRevision: 0, subscribeObjects: () => () => {}, subscribe: () => () => {}, getState: () => ({}),
  assetGet,
  openPage: async () => { if (broken.has("page")) throw new Error("offline"); return { store, close() {} }; },
  calls: (q: { op: string; query?: string }) => asked.push(q) && broken.has(q.op) ? Promise.reject(new Error("offline")) : q.op === "list" ? Promise.resolve(rows) : q.op === "search" ? search(q.query!) : q.op === "create" ? new Promise((r) => { created = r; }) : Promise.resolve(q.op === "get" ? { pageID, kind: "meeting" } : []),
  command, showNotice,
} as unknown as StoreClient;
const shell = (state: string) => ({ ready: true, titles: new Map(), status: { state } }) as unknown as ShellState;
const call = (state: string) => flushSync(() => root.render(<CallScreen client={client} state={shell(state)} callID={id} onNavigate={navigate} onOpenPage={() => {}} />));
const list = (state: string) => flushSync(() => root.render(<CallsScreen client={client} state={shell(state)} onNavigate={navigate} onOpenPage={() => {}} />));
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(name) || b.textContent?.startsWith(name));
const press = (key: string) => flushSync(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  pageID = createPage(store, { title: "Planning" });
  id = createMeeting(store, { parent: "b:" + pageID, title: "Planning", info: { status: "done" } });
  replaceTranscript(store, id, [{ id: "1", s: 0, e: 2, t: "Hello" }]);
  recorder.state = { ...recorder.state, recording: false, meetingID: undefined, warning: undefined };
  broken.clear();
  asked.length = 0;
  rows = [];
  search = async () => [];
  created = undefined;
  model.title.mockClear();
  for (const f of [command, showNotice, navigate, recorder.startOnPage]) f.mockClear();
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
  Object.assign(proto, { showModal, close });
  vi.unstubAllGlobals();
});

it("Nur Lesen: kein Umbenennen, Löschen oder Zusammenfassen, auch nicht über die Tasten; Exportieren bleibt", async () => {
  call("ready");
  await vi.waitFor(() => expect(button("Generate summary")).toBeTruthy());
  expect(button("Edit attendees")).toBeTruthy();
  flushSync(() => button("More")!.click());
  expect(button("Rename")).toBeTruthy();
  expect(button("Delete")).toBeTruthy();

  root.unmount();
  root = createRoot(host);
  call("ready");
  await vi.waitFor(() => expect(button("Generate summary")).toBeTruthy());
  press(ACTION_KEYS.edit);
  expect(document.querySelector('[data-testid="call-rename"]')).toBeTruthy();

  root.unmount();
  root = createRoot(host);
  call("readonly");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No summary yet."));
  expect(button("Generate summary")).toBeUndefined();
  press(ACTION_KEYS.edit);
  press(ACTION_KEYS.remove);
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(document.querySelector('[data-testid="call-rename"]')).toBeNull();
  flushSync(() => button("More")!.click());
  expect(button("Export transcript")).toBeTruthy();
  expect([...document.querySelectorAll("[role=menuitem]")].filter((m) => /^(Rename|Delete|Import)/.test(m.textContent ?? ""))).toEqual([]);
});

it("wird der Workspace zu „nur Lesen“, schließt das offene Formular der Teilnehmer", async () => {
  call("ready");
  await vi.waitFor(() => expect(button("Edit attendees")).toBeTruthy());
  flushSync(() => button("Edit attendees")!.click());
  expect(document.querySelector('[data-testid="call-attendees"]')).toBeTruthy();
  call("readonly");
  expect(document.querySelector('[data-testid="call-attendees"]')).toBeNull();
});

it("Löschen fragt nach; beginnt währenddessen eine Aufnahme, bleibt das Meeting", async () => {
  call("ready");
  await vi.waitFor(() => expect(button("More")).toBeTruthy());
  flushSync(() => button("More")!.click());
  flushSync(() => button("Delete")!.click());
  const confirm = () => [...document.querySelectorAll<HTMLElement>("dialog button, [role=alertdialog] button")].find((b) => b.textContent?.startsWith("Delete"));
  await vi.waitFor(() => expect(confirm()).toBeTruthy());
  recorder.state = { ...recorder.state, recording: true, meetingID: id };
  flushSync(() => confirm()!.click());
  await vi.waitFor(() => expect(showNotice).toHaveBeenCalledWith("Stop the recording before you delete it."));
  expect(command).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
});

it("Ruhe (elements.md v13, Punkt 15): leere Liste ohne Suchfeld und Erklärung, die Seite nennt nichts doppelt und keine Platzhalter", async () => {
  list("ready");
  await vi.waitFor(() => expect(text()).toContain("No meetings yet"));
  expect(document.querySelector("input[type=search]")).toBeNull();
  expect(text()).not.toContain("Recording is optional");
  expect(document.querySelector('[data-testid="calls-count"]')?.className).toBe("sr-only");
  rows = [{ id: "a", pageID, title: "Alpha call", kind: "meeting", status: "failed", speakers: [], atMs: Date.now() }];
  flushSync(() => root.render(null));
  list("ready");
  // Abweichung bleibt an der Zeile.
  await vi.waitFor(() => expect(document.querySelector(".calls-badge")?.textContent).toBe("Failed"));
  expect(document.querySelector("input[type=search]")).not.toBeNull();
  call("ready");
  await vi.waitFor(() => expect(button("Edit attendees")).toBeTruthy());
  expect(text()).not.toMatch(/Started|Ended|Status|–/);
  expect([...document.querySelectorAll("button")].filter((b) => b.textContent?.startsWith("Open notes"))).toHaveLength(1);
});

it("Liste: nur Lesen legt nichts an; wer weggeht, bevor die Notiz da ist, wird weder zurückgeholt noch aufgenommen", async () => {
  list("readonly");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No meetings yet"));
  expect(button("New meeting")).toBeUndefined();

  list("ready");
  flushSync(() => button("New meeting")!.click());
  flushSync(() => button("Record a meeting")!.click());
  expect(created).toBeTruthy();
  root.unmount();
  created!({ id, pageID });
  await new Promise((r) => setTimeout(r, 20));
  expect(navigate).not.toHaveBeenCalled();
  expect(recorder.startOnPage).not.toHaveBeenCalled();
  root = createRoot(host);
});

/** Nur die Ansicht: der Ansager für Vorlesehilfen steht daneben und kennt noch den vorigen Test. */
const text = () => host.textContent ?? "";
const row = (rowID: string, title: string) => ({ id: rowID, pageID, title, kind: "meeting", status: "done", atMs: Date.now(), speakers: [], attendees: [] });
const type = (value: string) => flushSync(() => {
  const field = document.querySelector<HTMLInputElement>('input[type="search"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});

it("ein eigener Titel bleibt, auch wenn er wie einer von Based beginnt oder erst während der Zusammenfassung entsteht (E6-009)", async () => {
  const titled = async (title: string, during?: string) => {
    root.unmount();
    root = createRoot(host);
    asked.length = 0;
    setMeetingTitle(store, id, title);
    recorder.summarize.mockImplementation(async () => { applyMeetingSummary(store, id, "We agreed on the budget.", "Test"); });
    model.title.mockImplementation(async () => { if (during) setMeetingTitle(store, id, during); return "Budget for Vienna"; });
    replaceTranscript(store, id, [{ id: "1", s: 0, e: 2, t: "Hello" }]);
    call("ready");
    await vi.waitFor(() => expect(button("Generate summary") ?? button("Regenerate summary")).toBeTruthy());
    flushSync(() => (button("Generate summary") ?? button("Regenerate summary"))!.click());
    await new Promise((r) => setTimeout(r, 20));
    return asked.filter((q) => q.op === "rename");
  };
  expect(await titled("Meeting notes — Budget Wien")).toEqual([]);
  expect(await titled("Meeting notes — Dec 11, 2026, 15:00", "My title")).toEqual([]);
  expect(await titled("Meeting notes — Dec 11, 2026, 15:00")).toEqual([{ op: "rename", id, title: "Budget for Vienna", from: "Meeting notes — Dec 11, 2026, 15:00" }]);
});

it("läuft schon eine Aufnahme, entsteht keine zweite leere Notiz, und beide Seiten führen zu ihr (E6-011)", async () => {
  recorder.state = { ...recorder.state, recording: true, meetingID: "running" };
  list("ready");
  flushSync(() => button("New meeting")!.click());
  flushSync(() => button("Record a meeting")!.click());
  expect(created).toBeUndefined();
  expect(text()).toContain("Another meeting is being recorded");
  flushSync(() => button("Show recording")!.click());
  expect(navigate).toHaveBeenLastCalledWith({ name: "call", id: "running" });
  root.unmount();
  root = createRoot(host);
  store = new WorkspaceStore({ node: "u", persistence: new MemoryPersistence() });
  pageID = createPage(store, { title: "Next" });
  id = createMeeting(store, { parent: "b:" + pageID, title: "Next" });
  call("ready");
  await vi.waitFor(() => expect(document.querySelector('[data-testid="call-other-recording"]')).toBeTruthy());
  expect(button("Start recording")).toBeUndefined();
});

it("ein Hinweis der Aufnahme steht neben der Uhr (E6-012)", async () => {
  recorder.state = { ...recorder.state, recording: true, meetingID: id, warning: "The microphone was disconnected." };
  call("ready");
  await vi.waitFor(() => expect(document.querySelector('[data-testid="call-warning"]')?.textContent).toBe("The microphone was disconnected."));
});

it.each(["page", "get"])("lässt sich die Aufnahme nicht laden (%s), sagt sie es und versucht es erneut; gelöscht ist sie nicht (E6-017, E6-027)", async (what) => {
  broken.add(what);
  call("ready");
  await vi.waitFor(() => expect(document.querySelector('[data-testid="call-failed"]')).toBeTruthy());
  expect(text()).not.toContain("no longer exists");
  expect(button("Back to Meetings")).toBeTruthy();
  broken.clear();
  flushSync(() => button("Retry")!.click());
  await vi.waitFor(() => expect(document.querySelector('[data-testid="call-title"]')?.textContent).toBe("Planning"));
});

it("ein Fehler beim Herunterladen steht am Kopf, auch im Reiter Transkript (E6-028)", async () => {
  addMeetingTrack(store, id, { role: "upload", asset: { id: "a", name: "a.webm" }, offset: 0, duration: 3 });
  flushSync(() => root.render(<CallScreen client={client} state={shell("ready")} callID={id} viewID="transcript" onNavigate={navigate} onOpenPage={() => {}} />));
  await vi.waitFor(() => expect(button("More")).toBeTruthy());
  flushSync(() => button("More")!.click());
  flushSync(() => button("Download recording")!.click());
  await vi.waitFor(() => expect(document.querySelector(".call-head [role=alert]")?.textContent).toContain("The file is missing."));
});

it("scheitert die Liste, ist sie nicht leer: Fehler, Retry, und die letzte bleibt stehen (E6-027)", async () => {
  rows = [row("a", "Alpha call")];
  broken.add("list");
  list("ready");
  await vi.waitFor(() => expect(text()).toContain("Couldn’t load your meetings."));
  expect(text()).not.toContain("No meetings yet");
  broken.clear();
  flushSync(() => button("Retry")!.click());
  await vi.waitFor(() => expect(text()).toContain("Alpha call"));
  expect(text()).not.toContain("Couldn’t load");
  broken.add("search");
  type("alpha");
  await vi.waitFor(() => expect(text()).toContain("Couldn’t search your meetings."));
  expect(text()).not.toContain("No meetings match");
  broken.clear();
  search = async () => [{ id: "a", snippet: "alpha beta", seconds: 3 }];
  flushSync(() => button("Retry")!.click());
  await vi.waitFor(() => expect(text()).toContain("alpha beta"));
});

it("solange die neue Suche läuft, lassen sich die alten Treffer nicht öffnen (E6-026)", async () => {
  rows = [row("a", "Alpha call"), row("b", "Beta call")];
  let beta: (hits: object[]) => void = () => {};
  search = (q) => q === "beta" ? new Promise((r) => { beta = r; }) : Promise.resolve([{ id: "a", snippet: "alpha", seconds: 3 }]);
  list("ready");
  type("alpha");
  const results = () => document.querySelector<HTMLElement>('[data-testid="calls-list"]');
  await vi.waitFor(() => expect(results()?.textContent).toContain("Alpha call"));
  await vi.waitFor(() => expect(results()!.hasAttribute("inert")).toBe(false));
  type("beta");
  expect(results()!.hasAttribute("inert")).toBe(true);
  await vi.waitFor(() => expect(asked.filter((q) => q.op === "search")).toHaveLength(2));
  beta([{ id: "b", snippet: "beta", seconds: 5 }]);
  await vi.waitFor(() => expect(results()?.textContent).toContain("Beta call"));
  expect(results()!.hasAttribute("inert")).toBe(false);
});

it("doppelt geklickt entsteht eine Notiz; nach einem Fehler geht es wieder (E6-033)", async () => {
  list("ready");
  await vi.waitFor(() => expect(document.querySelector('[data-testid="calls-empty"]')).toBeTruthy());
  const make = () => flushSync(() => [...document.querySelectorAll<HTMLElement>('[data-testid="calls-empty"] button')][0]!.click());
  make();
  make();
  const creates = () => asked.filter((q) => q.op === "create").length;
  expect(creates()).toBe(1);
  created!(undefined);
  await vi.waitFor(() => expect(text()).toContain("Could not create the notes."));
  make();
  expect(creates()).toBe(2);
});

it("legt der Import keine Notiz an, sagt er es (E6-034)", async () => {
  vi.stubGlobal("Audio", class extends EventTarget { duration = 5; set src(_: string) { queueMicrotask(() => this.dispatchEvent(new Event("loadedmetadata"))); } });
  Object.assign(URL, { createObjectURL: () => "blob:a", revokeObjectURL: () => {} });
  list("ready");
  const picker = document.querySelector<HTMLInputElement>('[data-testid="calls-file"]')!;
  Object.defineProperty(picker, "files", { value: [new File(["x"], "a.mp3", { type: "audio/mpeg" })] });
  Object.defineProperty(picker, "value", { value: "", writable: true });
  flushSync(() => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(created).toBeTruthy());
  created!(undefined);
  await vi.waitFor(() => expect(text()).toContain("Could not create the notes."));
  expect(recorder.importOnPage).not.toHaveBeenCalled();
});
