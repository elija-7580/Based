// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras Durchsicht des Eingangs (E1): „Done“ meint immer die Zeile, die man sieht, und nichts geht still verloren.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { redoNext, takeStep, undoNext } from "../shell/pageUndo.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { CaptureDialog } from "./CaptureDialog.js";
import { NotificationsScreen } from "./NotificationsScreen.js";
import { SuggestionQueue } from "./ForYouScreen.js";

const saved = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("./capture.js", async (original) => ({ ...await original<object>(), saveCapture: saved.save }));
const head = vi.hoisted(() => ({ more: [] as { label?: string; onSelect?: () => void }[] }));
vi.mock("../shell/AreaActions.js", () => ({ AreaActions: (p: { more: typeof head.more }) => { head.more = p.more; return null; } }));
vi.mock("./ticker.js", () => ({ inboxTicker: () => ({ tick: async () => true }) }));
vi.mock("../tasks/runtime.js", () => {
  const ui = { ready: false, approvals: [] };
  return { tasksRuntime: () => ({ getState: () => ui, subscribe: () => () => undefined }) };
});

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  HTMLElement.prototype.scrollIntoView = () => {};
  while (takeStep());
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const nowS = Date.now() / 1000 - 978_307_200;
const note = (i: number, state = "unseen") => ({ id: "n" + i, updatedAt: nowS - i, data: { v: 1, kind: "runFinished", state, at: nowS - i * 60, key: "run:r" + i, title: "Agent finished", subject: "Bed " + i, actor: { kind: "agent", id: "a", name: "Gardener" }, target: { type: "run", id: "r" + i } } });
const state = (notifications: unknown[], more = {}, status = "local") => ({ ready: true, titles: new Map(), status: { state: status }, agents: { notifications, suggestions: [], runs: [], tasks: [], projects: [], schedules: [], memories: [], ...more } }) as unknown as ShellState;
type Q = { op: string; ids?: string[]; id?: string };
const client = (agents: (q: Q) => Promise<unknown>, s: ShellState) => ({ agents, subscribe: () => () => undefined, getState: () => s }) as unknown as StoreClient;
const press = (el: Element, key: string, more = {}) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); });
const list = () => host.querySelector("[data-testid=notifications-list]")!;
const marked = () => list().querySelector("[aria-selected=true]")?.textContent ?? "";
const screen = (c: StoreClient, s: ShellState) => act(async () => root.render(<NotificationsScreen client={c} state={s} onNavigate={() => {}} showSuggestions={false} />));

it("E1-014, E1-015: scheitert „Done“, bleibt die Zeile gewählt und die nächste ungelesen; gehaltenes E erledigt nur eine", async () => {
  const asked: Q[] = [], s = state([note(0, "seen"), note(1), note(2)]);
  let refuse = true;
  const c = client(async (q) => { asked.push(q); if (q.op === "inboxDone" && refuse) throw new Error("busy"); return q.ids ?? []; }, s);
  await screen(c, s);
  await press(list(), "j");
  await press(list(), "e");
  expect(marked()).toContain("Bed 0");
  expect(asked.filter((q) => q.op === "inboxSeen")).toEqual([]);
  expect(document.body.textContent).toContain("Couldn’t save that");
  refuse = false;
  await press(list(), "e");
  await press(list(), "e", { repeat: true });
  await press(list(), "e", { repeat: true });
  expect(asked.filter((q) => q.op === "inboxDone").map((q) => q.ids)).toEqual([["n0"], ["n0"]]);
  expect(marked()).toContain("Bed 1");
});

it("E1-018, E1-019: ⇧⌘Z nach „Clear today“ nimmt nur dieselben Nachrichten; „today“ gilt ab dem Klick", async () => {
  const asked: (Q & { scope?: { sinceMs: number } })[] = [], s = state([note(0)]);
  await screen(client(async (q) => { asked.push(q); return q.op === "inboxClear" ? ["n0"] : q.ids ?? []; }, s), s);
  await press(list(), "1"); // All uses the calendar-day scope, including routine notifications.
  const tomorrow = new Date(Date.now() + 86_400_000), midnight = new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate()).getTime();
  const clock = vi.spyOn(Date, "now").mockReturnValue(midnight + 5000);
  vi.useFakeTimers({ toFake: ["Date"], now: midnight + 5000 });
  try { await act(async () => head.more.find((m) => m.label === "Clear today")!.onSelect!()); } finally { vi.useRealTimers(); clock.mockRestore(); }
  expect(asked.find((q) => q.op === "inboxClear")!.scope!.sinceMs).toBe(midnight);
  await act(async () => { await undoNext(async (step) => { await (step.undo as () => Promise<unknown>)(); return true; }); });
  asked.length = 0;
  await act(async () => { await redoNext(); });
  expect(asked).toEqual([{ op: "inboxDone", ids: ["n0"] }]);
});

it("E1-039: im Lesemodus erledigt E auch eine Auswahl nicht und lässt sie stehen", async () => {
  const asked: Q[] = [], s = state([note(0, "seen"), note(1, "seen")], {}, "readonly");
  await screen(client(async (q) => { asked.push(q); return []; }, s), s);
  await press(list(), "a", { metaKey: true });
  await press(list(), "e");
  expect(asked.filter((q) => q.op === "inboxDone")).toEqual([]);
  expect(host.querySelector("[data-testid=notifications-picked]")?.textContent).toContain("2 selected");
});

it("S8-004: unter „Suggestions“ gibt es keine Auswahl aus der anderen Ansicht mehr", async () => {
  const asked: Q[] = [], s = state([note(0, "seen"), note(1, "seen")]);
  await act(async () => root.render(<NotificationsScreen client={client(async (q) => { asked.push(q); return []; }, s)} state={s} onNavigate={() => {}} showSuggestions />));
  await press(list(), "a", { metaKey: true });
  expect(host.querySelector("[data-testid=notifications-picked]")).toBeTruthy();
  const tab = (name: string) => [...host.querySelectorAll<HTMLElement>("[data-testid=notifications-views] button, [data-testid=notifications-views] [role=radio]")].find((b) => b.textContent?.startsWith(name))!;
  await act(async () => tab("Suggestions").click());
  expect(host.querySelector("[data-testid=notifications-picked]")).toBeNull();
  await act(async () => tab("All").click());
  expect(host.querySelector("[data-testid=notifications-picked]")).toBeNull();
  expect(asked.filter((q) => q.op === "inboxDone")).toEqual([]);
});

it("E1-028: lässt sich der Eingang nicht laden, steht das da, mit „Try again“", async () => {
  const s = { ...state([]), agents: undefined } as unknown as ShellState;
  const agentSnapshot = vi.fn(async () => { throw new Error("busy"); });
  await screen({ ...client(async () => [], s), agentSnapshot, getState: () => s } as unknown as StoreClient, s);
  expect(host.textContent).toContain("Could not load");
  expect(host.textContent).toContain("Try again");
});

const idea = (id: string) => ({ id, updatedAt: nowS, data: { v: 1, kind: "prompt", source: "agent", status: "open", title: "Idea " + id, createdAt: nowS, stateChangedAt: nowS, priority: 1, key: id, prompt: "x" } });
it("E1-016, E1-017: der Hinweis gehört zum jüngsten Schritt, ein gescheiterter lässt sich nicht zurücknehmen", async () => {
  const asked: Q[] = [], s = state([], { suggestions: [idea("a"), idea("b")] });
  const jobs = new Map<string, { ok: () => void; no: () => void }>();
  const c = client((q) => { asked.push(q); return q.op === "suggestionSettle" ? new Promise((ok, no) => jobs.set(q.id!, { ok: () => ok(undefined), no: () => no(new Error("busy")) })) : Promise.resolve(); }, s);
  await act(async () => root.render(<SuggestionQueue client={c} state={s} onNavigate={() => {}} />));
  const row = (id: string) => host.querySelector<HTMLElement>(`[data-id=${id}]`)!;
  const toast = () => document.querySelector("[data-testid=inbox-suggestions-toast]")?.textContent ?? "";
  await press(row("a"), "e");
  await press(row("b"), "d");
  await act(async () => jobs.get("a")!.ok());
  expect(toast()).not.toContain("Marked done");
  await act(async () => jobs.get("b")!.no());
  await press(row("b"), "z");
  expect(asked.filter((q) => q.op === "suggestionUndo")).toEqual([]);
});

it("E1-005: eine Datei, die während des Speicherns kommt, wird die nächste Idee", async () => {
  let done!: (page: string) => void;
  saved.save.mockImplementation(() => new Promise((ok) => { done = ok; }));
  const onClose = vi.fn(), next = new File(["b"], "B.pdf", { type: "application/pdf" });
  const dialog = (initial: { text: string; file?: File }) => act(async () => root.render(<CaptureDialog client={{} as StoreClient} inline initial={initial} onClose={onClose} />));
  await dialog({ text: "A" });
  await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Save to Inbox"))!.click(); });
  await dialog({ text: "A", file: next });
  expect(host.textContent).not.toContain("B.pdf");
  await act(async () => done("page"));
  expect(saved.save).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledWith("page", next);
});

it("For you clears only visible results, preserving hidden routines and outstanding questions", async () => {
  const question = note(1), routine = note(2);
  question.data.kind = "taskQuestion";
  routine.data.kind = "routineFinished";
  const asked: Q[] = [], s = state([note(0), question, routine]);
  await screen(client(async q => { asked.push(q); return q.ids ?? []; }, s), s);
  expect(list().querySelectorAll("[role=option]")).toHaveLength(2);
  await act(async () => head.more.find(m => m.label === "Clear all shown")!.onSelect!());
  expect(asked.filter(q => q.op === "inboxDone" || q.op === "inboxClear")).toEqual([{ op: "inboxDone", ids: ["n0"] }]);
});

it("All protects questions even when a later status update heads the group", async () => {
  const question = note(1), latest = note(0);
  question.data.kind = "taskQuestion";
  question.data.key = latest.data.key;
  const asked: Q[] = [], s = state([latest, question, note(2)]);
  await screen(client(async q => { asked.push(q); return []; }, s), s);
  await press(list(), "1");
  await act(async () => head.more.find(m => m.label?.startsWith("Clear all"))!.onSelect!());
  expect(asked.find(q => q.op === "inboxClear")).toMatchObject({ scope: { keep: ["n0", "n1"] } });
});
