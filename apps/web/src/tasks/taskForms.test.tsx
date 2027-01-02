// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras Durchsicht der Aufgaben (E2): Getipptes bleibt bei seinem Ziel, Meldungen auch, gespeichert wird nur Geändertes.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { ANSWER_PAUSE_MS } from "../components/answering.js";
import { IssuesBoard } from "./IssuesBoard.js";
import { AgentSettingsSection } from "./AgentSettingsSection.js";
import { connectTaskActivity, TaskActivity } from "./TaskActivity.js";
import { connectTaskSubtasks, TaskSubtasks } from "./TaskSubtasks.js";
import { TasksScreen } from "./TasksScreen.js";
import { openTab } from "./TaskTracker.js";

const rt = vi.hoisted(() => ({ confirm: vi.fn(), dismiss: vi.fn() }));
vi.mock("./runtime.js", () => { const ui = { ready: true, approvals: [], active: [] }; return { tasksRuntime: () => ({ getState: () => ui, subscribe: () => () => undefined, runner: rt, agents: {} }) }; });
const issue = vi.hoisted(() => vi.fn());
vi.mock("../brain/github.js", () => ({ reviewGitHubTask: vi.fn(), githubApi: { issue } }));
vi.mock("../shell/storage.js", async (original) => { const c = { url: "https://test.invalid", token: "x" }; return { ...await original<object>(), syncConfig: { get: () => c, subscribe: () => () => undefined } }; });
vi.mock("../shell/ai.js", async (original) => ({ ...await original<object>(), aiSetting: { get: () => true, subscribe: () => () => undefined } }));
vi.mock("../components/AssignSource.js", () => ({ AssignSource: () => null, AssignForm: () => null, useMayAssign: () => false }));
vi.mock("../home/IssueReview.js", () => ({ IssueReview: () => null }));
const { TaskGithubPanel } = await import("./TaskGithub.js");

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  Element.prototype.scrollIntoView ??= () => undefined;
  sessionStorage.clear();
  host = document.body.appendChild(document.createElement("main"));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.unstubAllGlobals(); });
const show = (node: ReactNode) => act(async () => root.render(node));
const later = <T,>() => { let done!: (v: T) => void, fail!: (e: unknown) => void; const p = new Promise<T>((a, b) => { done = a; fail = b; }); return { p, done, fail }; };
const named = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
const buttons = (name: string, inside: ParentNode = document) => [...inside.querySelectorAll<HTMLButtonElement>("button, [role=menuitem]")].filter((b) => named(b).startsWith(name));
const click = (name: string, nth = 0, inside: ParentNode = document) => act(async () => buttons(name, inside)[nth]!.click());
const field = (label: string) => [...document.querySelectorAll("label")].find((l) => l.textContent?.trim().startsWith(label))!.control as HTMLInputElement;
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const client = (agents: (q: { op: string } & Record<string, unknown>) => Promise<unknown>) => {
  const listeners = new Set<() => void>(), state = { agents: { tasks: [], runs: [] } as object };
  return { agents, command: () => new Promise(() => undefined), subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); }, getState: () => state, showNotice() {},
    news: () => act(async () => { state.agents = { ...state.agents }; for (const l of listeners) l(); }) } as unknown as StoreClient & { news: () => Promise<void> };
};

const comment = (id: string) => ({ kind: "comment", id, who: "Me", author: "me", own: true, atMs: 1, body: "Old " + id });

it("E2-001: jeder Kommentar behält seine Bearbeitung, auch was beim Speichern dazukommt", async () => {
  const saved = later<void>();
  connectTaskActivity(client((q) => (q.op === "taskActivity" ? Promise.resolve([comment("A"), comment("B")]) : saved.p)));
  await show(<TaskActivity rowID="r" readOnly={false} />);
  const edit = async (nth: number) => { await click("Comment actions", nth); await click("Edit"); };
  const areas = () => [...host.querySelectorAll<HTMLTextAreaElement>("[data-testid=task-comment] textarea")];
  await edit(0);
  await type(areas()[0]!, "A new");
  await edit(0); // A trägt jetzt kein Menü mehr, das erste gehört B
  await type(areas()[1]!, "B new");
  expect(areas().map((a) => a.value)).toEqual(["A new", "B new"]);
  await click("Save", 0);
  await type(areas()[0]!, "A new plus");
  await act(async () => saved.done());
  expect(areas().map((a) => a.value)).toEqual(["A new plus", "B new"]);
});

it("E2-002: ein nicht angelegter Name steht mit „Retry“ da, der nächste bleibt im Feld", async () => {
  const first = later<undefined>(), add = vi.fn().mockReturnValueOnce(first.p).mockResolvedValue("id");
  connectTaskSubtasks(client((q) => (q.op === "taskSubtasks" ? Promise.resolve([]) : add(q.title))));
  await show(<TaskSubtasks rowID="r" readOnly={false} />);
  const input = () => host.querySelector("input")!;
  await type(input(), "Offer");
  await act(async () => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await type(input(), "Invoice");
  await act(async () => first.fail(new Error("busy")));
  expect(input().value).toBe("Invoice");
  expect(host.textContent).toContain("“Offer” was not added.");
  await click("Add “Offer” again");
  expect(add.mock.calls).toEqual([["Offer"], ["Offer"]]);
  expect(host.textContent).not.toContain("was not added");
});

it("E2-021: scheitert das Aktualisieren, bleiben Einträge und Feld stehen", async () => {
  let ok = true;
  const c = client(async (q) => { if (!ok) throw new Error("gone"); return q.op === "taskActivity" ? [comment("A")] : [{ id: "s", title: "Step", done: false }]; });
  connectTaskActivity(c); connectTaskSubtasks(c);
  await show(<><TaskSubtasks rowID="r" readOnly={false} /><TaskActivity rowID="r" readOnly={false} /></>);
  ok = false;
  await c.news();
  expect(host.textContent).toContain("Old A");
  expect(host.textContent).toContain("Step");
  expect(buttons("Retry")).toHaveLength(2);
  ok = true;
  await click("Retry", 1);
  expect(buttons("Retry")).toHaveLength(1);
});

const settings = (main: object) => ({ ready: true, status: { state: "local" }, agents: { main: { v: 1, kind: "main", permissions: { mode: "askEdits", rules: "" }, ...main }, spentEUR: 0, schedules: [], tasks: [], runs: [], projects: [] } }) as unknown as ShellState;

it("E2-005: gespeichert wird nur Geändertes; was sich anderswo geändert hat, wird erst gemeldet", async () => {
  const save = vi.fn(async () => undefined), c = client((q) => (q.op === "saveMain" ? save(...[q] as unknown as []) : Promise.resolve()));
  const view = (main: object) => <AgentSettingsSection client={c} state={settings(main)} navigate={() => undefined} appearance={undefined as never} setAppearance={() => undefined} />;
  await show(view({ monthlyBudgetEUR: 10 }));
  await type(field("Rules"), "ask based.create_page");
  await show(view({ monthlyBudgetEUR: 50 }));
  expect(field("Monthly budget").value).toBe("50");
  await click("Save");
  expect(save).toHaveBeenLastCalledWith({ op: "saveMain", patch: { rules: "ask based.create_page" }, clear: [] });
  await type(field("Monthly budget"), "20");
  await show(view({ monthlyBudgetEUR: 70, permissions: { mode: "askEdits", rules: "ask based.create_page" } }));
  await click("Save");
  expect(save).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("monthly budget, now 70");
  await click("Save");
  expect(save).toHaveBeenLastCalledWith({ op: "saveMain", patch: { monthlyBudgetEUR: 20 }, clear: [] });
});

it("E2-006: „Saved“ steht erst da, wenn der sichtbare Betrag gespeichert ist", async () => {
  const first = later<void>(), save = vi.fn().mockReturnValueOnce(first.p).mockResolvedValue(undefined);
  const c = client((q) => (q.op === "saveMain" ? save(q.patch) : Promise.resolve()));
  const view = (main: object) => <AgentSettingsSection client={c} state={settings(main)} navigate={() => undefined} appearance={undefined as never} setAppearance={() => undefined} />;
  const status = () => host.querySelector("[data-testid=agent-settings-status]")?.textContent;
  await show(view({}));
  await type(field("Monthly budget"), "10");
  await click("Save");
  await type(field("Monthly budget"), "20");
  await act(async () => first.done());
  expect(status()).toBeUndefined();
  await show(view({ monthlyBudgetEUR: 10 }));
  expect(field("Monthly budget").value).toBe("20");
  await click("Save");
  expect(save).toHaveBeenLastCalledWith({ monthlyBudgetEUR: 20 });
  expect(status()).toBe("Saved");
  expect(field("Monthly budget").value).toBe("20");
});

const issueTask = (n: number) => ({ id: "t" + n, name: "Issue " + n, title: "Issue " + n, createdAt: 0, updatedAt: 0, data: { v: 1, state: "failed", input: "Issue " + n, createdAt: 0, updatedAt: 0, githubIssue: { repo: "acme/app", number: n, title: "Issue " + n, state: "open", updatedAt: "r1", labels: [] } } });

it("E2-022: ohne Netz sagt die Fläche, dass die Aktionen fehlen, und holt sie nach", async () => {
  issue.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ write: true, labels: [] });
  await show(<TaskGithubPanel task={issueTask(1) as never} readOnly={false} />);
  expect(host.textContent).toContain("Couldn’t load what you can do on GitHub");
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(host.textContent).not.toContain("Couldn’t load");
  await click("GitHub actions");
  expect(buttons("Comment…")).toHaveLength(1);
});

it("E2-023: die späte Meldung zu Issue 1 steht nicht im Blatt von Issue 2", async () => {
  const given = later<never>();
  const c = client((q) => (q.op === "assignIssue" ? given.p : Promise.resolve()));
  const snap = { tasks: [issueTask(1), issueTask(2)], runs: [], agents: [{ id: "a", name: "Ada", data: { v: 1, kind: "agent" } }], squads: [], projects: [], schedules: [], plans: [], main: { permissions: {} } };
  await show(<IssuesBoard client={c} snap={snap as never} writable />);
  const card = (n: number) => act(async () => host.querySelector<HTMLElement>(`[data-issue=t${n}]`)!.click());
  await card(1);
  const sheet = () => document.querySelector("[data-testid=issue-detail]")!;
  await click("Assign", 0, sheet());
  await act(async () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].at(-1)!.click());
  await card(2);
  await act(async () => given.fail(new Error("Server busy")));
  expect(sheet().textContent).toContain("Issue 2");
  expect(document.body.textContent).not.toContain("Server busy");
  await card(1);
});

it("E2-024, E2-025: die Karte zählt den Hauptagenten mit und nimmt bis zur Antwort eine Entscheidung an", async () => {
  const c = client(async () => undefined), confirm = later<void>();
  rt.confirm.mockReturnValue(confirm.p); rt.dismiss.mockResolvedValue(undefined);
  const t = (id: string, data: object) => ({ id, name: id, createdAt: 0, updatedAt: 0, data: { v: 1, input: id, createdAt: 0, updatedAt: 0, ...data } });
  const state = settings({ eurPerUSD: 0.5 });
  Object.assign(state.agents!, { tasks: [
    t("paid", { state: "done", result: "Done", usage: { costUSD: 1 } }),
    t("asks", { state: "proposal", proposal: ["Create a page"], plan: { actions: [{ id: "x", type: "create_page", title: "P" }] } }),
  ] });
  await show(<TasksScreen request="asks" client={c} state={state} onReview={() => undefined} />);
  expect(host.querySelector("[data-item=paid]")!.textContent).toMatch(/0[.,]50/);
  await click("Go ahead"); await click("Go ahead"); await click("File as note");
  expect(rt.confirm).toHaveBeenCalledOnce();
  expect(rt.dismiss).not.toHaveBeenCalled();
  await act(async () => confirm.done());
  // Kurz nach der Antwort gehört ein Klick noch zum Doppelklick auf die alte Karte.
  await click("File as note");
  expect(rt.dismiss).not.toHaveBeenCalled();
  await act(() => new Promise<void>((r) => setTimeout(r, ANSWER_PAUSE_MS + 20)));
  await click("File as note");
  expect(rt.dismiss).toHaveBeenCalledOnce();
});

it("E2-032: nach dem Wechsel der Ansicht bleibt der Fokus im Feld, in das inzwischen jemand geklickt hat", async () => {
  host.insertAdjacentHTML("beforeend", "<div id=v><button role=tab>T</button><div role=grid tabindex=0></div></div><input id=q>");
  const view = host.querySelector<HTMLElement>("#v")!, tab = view.querySelector<HTMLElement>("[role=tab]")!, grid = view.querySelector<HTMLElement>("[role=grid]")!, q = host.querySelector<HTMLInputElement>("#q")!;
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  openTab(view, tab);
  q.focus();
  await frames();
  expect(document.activeElement).toBe(q);
  q.blur();
  openTab(view, tab);
  await frames();
  expect(document.activeElement).toBe(grid);
});
