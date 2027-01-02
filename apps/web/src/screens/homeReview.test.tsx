// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras Durchsicht von Home (E14, 27.12.2026): späte Antworten, Erledigen und das Laden der Arbeit.
import type { AgentSnapshot } from "@based/brain";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANSWER_LIMIT_MS } from "../components/answering.js";
import type { HomePreview } from "../home/HomePreview.js";
import { chooseHome } from "../home/dailyHome.js";
import { doneItems } from "../home/doneItems.js";
import { later, mount, settle } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { Home } from "./Home.js";

const seen = vi.hoisted(() => ({ preview: undefined as unknown, submit: undefined as unknown, assign: vi.fn(), answer: vi.fn(), realPreview: false, approvals: [] as object[] }));
vi.mock("../tasks/runtime.js", () => { const ui = { ready: true, get approvals() { return seen.approvals; }, active: [] }; return { tasksRuntime: () => ({ canConverse: () => true, getState: () => ui, subscribe: () => () => undefined, agents: { pendingApprovals: [] }, runner: { answer: seen.answer } }) }; });
vi.mock("../home/HomePreview.js", async (load) => {
  const real = await load<typeof import("../home/HomePreview.js")>();
  return { ...real, HomePreview: (p: Parameters<typeof real.HomePreview>[0]) => { seen.preview = p; return seen.realPreview ? <real.HomePreview {...p} /> : null; } };
});
vi.mock("../components/Composer.js", () => ({ Composer: (p: { onSubmit: unknown; placeholder: string }) => { seen.submit = p.onSubmit; return <textarea id="home-ask" placeholder={p.placeholder} />; } }));
vi.mock("../home/PlannerControls.js", () => ({ PlannerControls: () => null }));
vi.mock("../components/ModelState.js", async (load) => ({ ...(await load<object>()), ModelState: () => null }));
vi.mock("../home/WorkStage.js", async (load) => ({ ...(await load<object>()), WorkStage: () => null }));
vi.mock("../home/HomeAgenda.js", () => ({ HomeAgenda: () => null }));
vi.mock("../home/HomeBriefExport.js", () => ({ HomeBriefExport: () => null }));
vi.mock("../home/HomeMailReview.js", () => ({ useHomeMail: () => ({ count: 0, action: null, review: () => undefined }) }));
vi.mock("../shell/AreaActions.js", () => ({ AreaActions: () => null }));
vi.mock("../shell/AreaFootKeys.js", () => ({ AreaKeys: () => null }));
vi.mock("../shell/ai.js", async (load) => ({ ...(await load<object>()), aiSetting: { get: () => true, subscribe: () => () => undefined } }));
vi.mock("../team/unassign.js", () => ({ assignTaskTo: seen.assign, assignSteps: () => ({ undo: async () => undefined, redo: async () => undefined }), unassignTask: async () => undefined }));

type Preview = Parameters<typeof HomePreview>[0];
const preview = () => seen.preview as Preview;
const row = (id: string, title: string) => ({ rowID: id, title, databaseID: "db", dueMs: 0 });
const snap = { agents: [{ id: "A", name: "Ada", data: {} }], squads: [], projects: [], runs: [], tasks: [], schedules: [], notifications: [], main: { permissions: { mode: "askEdits", rules: "" } } } as unknown as AgentSnapshot;
let ops: Record<string, (c: Record<string, unknown>) => unknown>, open: object[], fails: Set<string>, view: ReturnType<typeof mount>;
const state = (agents = snap) => ({ ready: true, status: { state: "local" }, titles: new Map(), agents, outline: { workspaceName: "W", sections: [], nodes: {}, trash: [], favorites: [] } }) as unknown as ShellState;
const load = (name: string, value: () => unknown) => vi.fn(async () => { if (fails.has(name)) throw new Error("offline"); return value(); });
const client = () => ({
  objectRevision: 0, subscribeObjects: () => () => undefined,
  getState: () => state(), subscribe: () => () => undefined, request: async () => [], openTodos: load("todos", () => ({ items: [], total: 0 })),
  completeDue: async () => true, completeTodo: async () => true, calls: async () => undefined, agentSnapshot: async () => ({}),
  agents: async (c: Record<string, unknown>) => ops[c["op"] as string]?.(c), command: async (c: Record<string, unknown>) => ops[c["op"] as string]?.(c),
}) as unknown as StoreClient;
const show = async (agents = snap, c = client()) => {
  view = mount(<Home client={c} state={state(agents)} showDetails={false} onOpenPage={() => undefined} onNavigate={() => undefined} onNewPage={() => undefined} />);
  await settle();
};
const rowOf = (title: string) => [...document.querySelectorAll<HTMLElement>("[data-testid=home-row]")].find((el) => el.textContent?.includes(title));
const click = (title: string) => flushSync(() => rowOf(title)!.click());
const placeholder = () => document.querySelector<HTMLTextAreaElement>("#home-ask")!.placeholder;
const press = (key: string) => flushSync(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });

beforeEach(() => {
  chooseHome("classic");
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  open = [row("r1", "Angebot schreiben"), row("r2", "Reise buchen"), row("r3", "Rechnung prüfen")];
  fails = new Set();
  ops = {
    homePriorities: () => {
      if (fails.has("tasks") || fails.has("due")) throw new Error("offline");
      return { due: [], open, projects: [] };
    },
    taskAssignees: () => ({ assignable: true, assignees: [] }), undoable: () => ({ ok: true, step: "s" }) };
});
afterEach(() => { seen.realPreview = false; seen.approvals = []; seen.answer.mockReset(); view.unmount(); for (const k of [...doneItems.get()]) doneItems.remove(k as string); vi.unstubAllGlobals(); });

it("E14-003: eine Zuweisung, die spät ankommt, zieht die Auswahl nicht vom Auftrag weg, dem man gerade schreibt", async () => {
  const run = (id: string, status: string, more: object) => ({ id, data: { kind: "subagent", status, title: id, agentID: "A", createdAt: Date.now() - 60_000, updatedAt: Date.now() - 30_000, startedAt: Date.now() - 60_000, finishedAt: status === "done" ? Date.now() - 30_000 : undefined, ...more } });
  const agents = { ...snap, runs: [run("fertig", "done", {}), run("neu", "queued", { taskRowID: "r1" })] } as unknown as AgentSnapshot;
  const assigned = later<unknown>(), sent: unknown[] = [];
  seen.assign.mockReturnValue(assigned.promise);
  ops["followUp"] = (c) => { sent.push(c["id"]); return { id: "danach" }; };
  await show(agents);
  click("Angebot");
  await settle();
  flushSync(() => preview().assign!.onAssign(preview().assign!.options[0]!.value));
  click("fertig");
  press("f");
  expect(placeholder()).toContain("Follow up");
  assigned.resolve({ status: "assigned", run: { id: "neu" } });
  await settle();
  expect(placeholder()).toContain("Follow up");
  await (seen.submit as (t: string) => Promise<boolean>)("Bitte kürzer");
  expect(sent).toEqual(["fertig"]);
  // Ohne andere Auswahl steht der neue Lauf danach gewählt da.
  click("Angebot");
  await settle();
  seen.assign.mockResolvedValue({ status: "assigned", run: { id: "neu" } });
  flushSync(() => preview().assign!.onAssign(preview().assign!.options[0]!.value));
  await settle();
  expect(document.querySelector("[aria-selected=true]")?.getAttribute("data-key")).toContain("neu");
});

it("E14-015: hakt ein älteres Based-Fenster ab, sagt Undo, dass die Aufgabe erledigt bleibt", async () => {
  ops["undoable"] = () => ({ ok: true });
  await show();
  click("Angebot");
  press("e");
  await settle();
  expect(view.text()).toContain("Marked done");
  press("z");
  await settle();
  expect(view.text()).toContain("“Angebot schreiben” stays done");
});

it("E14-016: nach einem anderen Hinweis meldet sich ein langsames Erledigen nicht mehr an dessen Stelle", async () => {
  const slow = later<unknown>();
  ops["undoable"] = () => slow.promise;
  await show();
  click("Angebot");
  press("e");
  press("h");
  expect(view.text()).toContain("Snoozed for 1 hour");
  slow.resolve({ ok: true, step: "s" });
  await settle();
  expect(view.text()).toContain("Snoozed for 1 hour");
  press("z");
  await settle();
  expect(rowOf("Reise")).toBeDefined();
});

it("E14-017: nimmt der Eingang „Done“ nicht an, steht kein „Done“ mit einem Undo ohne Wirkung da", async () => {
  ops["inboxDone"] = () => { throw new Error("The inbox did not answer."); };
  const agents = { ...snap, notifications: [{ id: "n1", data: { kind: "info", title: "Bericht liegt bereit", createdAt: Date.now() - 1000 } }] } as unknown as AgentSnapshot;
  await show(agents);
  click("Bericht liegt bereit");
  press("e");
  await settle();
  expect(view.text()).toContain("The inbox did not answer.");
  expect(rowOf("Bericht liegt bereit")).toBeDefined();
  expect(view.button("Undo")).toBeUndefined();
});

it("E14-030: lädt eine Abfrage nicht, steht der Rest da und oben, was fehlt; „Try again“ holt es nach", async () => {
  fails.add("todos");
  await show();
  expect(rowOf("Angebot")).toBeDefined();
  expect(view.text()).toContain("the to-dos in your pages");
  fails.clear();
  view.press("Try again");
  await settle();
  expect(view.text()).not.toContain("the to-dos in your pages");
  view.unmount();
  for (const f of ["due", "tasks", "todos"]) fails.add(f);
  await show();
  expect(view.text()).toContain("your tasks and to-dos");
  expect(document.querySelector("[data-testid=home-empty]")).toBeNull();
});

it("Daily Home keeps decisions actionable and undated tasks separate from the agenda", async () => {
  chooseHome("daily");
  const task = { id: "waiting", data: { input: "Check in", state: "question", createdAt: Date.now() - 300000,
    updatedAt: Date.now() - 60000, question: { text: "**Which project?**", options: ["Alpha", "Beta"] } } };
  try {
    await show({ ...snap, tasks: [task] } as unknown as AgentSnapshot);
    expect(view.host.querySelector("[data-testid=home-request-section]")).toBeNull();
    expect(rowOf("Angebot")).toBeUndefined();
    expect(view.host.querySelector("[data-testid=home-undated]")?.textContent).toContain("Angebot schreiben");
    // Healthy sources and a greeting stay silent: the first visible thing is the decision.
    expect(view.host.querySelector(".home-top")?.textContent).toBe("Home");
    expect(rowOf("Which project?")?.textContent).not.toContain("**");
    view.press("Answer: Which project?");
    expect(preview().item.taskID).toBe("waiting");
    flushSync(() => chooseHome("classic"));
    await settle();
    expect(rowOf("Angebot")).toBeDefined();
    expect(view.host.querySelector("[data-testid=home-undated]")).toBeNull();
  } finally { flushSync(() => chooseHome("classic")); }
});

it("keeps today's priority, project progress and the original question together when mail is offline", async () => {
  const { updateLayout, currentLayout } = await import("../shell/layoutOptions.js");
  const { mailStore } = await import("../mail/store.js");
  const original = currentLayout(), now = Date.now(), c = client();
  const mail = mailStore();
  const offline = vi.spyOn(mail, "getState").mockReturnValue({ ...mail.getState(), offline: true });
  ops["homePriorities"] = () => ({ due: [{ ...row("proof", "Review the cover"), dueMs: now, allDay: false, databaseTitle: "Studio" }], open, projects: [] });
  ops["projectsWork"] = () => ({ studio: {
    doneIDs: ["draft"], open: [{ id: "proof", title: "Review the cover", phase: "open", assignees: [], runIDs: [], updatedAtMs: now }],
  } });
  const project = { id: "studio", name: "Studio", createdAt: now, updatedAt: now, data: { v: 1, status: "active", createdAt: now } };
  const task = { id: "review", data: { projectID: project.id, input: "Arrange the review", state: "question",
    createdAt: now - 60_000, updatedAt: now, question: { text: "Which day?", options: ["Friday", "Monday"] } } };
  try {
    chooseHome("daily");
    updateLayout({ projects: true, calendar: true });
    await show({ ...snap, projects: [project], tasks: [task] } as unknown as AgentSnapshot, c);
    const text = (id: string) => view.host.querySelector(`[data-testid="${id}"]`)?.textContent;
    expect(text("home-source-mail")).toContain("Mail offline");
    expect(rowOf("Review the cover")).toBeDefined();
    expect(text("home-active-projects")).toContain("Studio");
    expect(text("home-active-projects")).toContain("1 of 2 done");
    view.press("Answer: Which day?");
    expect(preview().item.taskID).toBe(task.id);
  } finally {
    flushSync(() => updateLayout(original));
    offline.mockRestore();
  }
});

it("keeps all work reachable when classic Home filters tasks or the Daily calendar is hidden", async () => {
  const { updateLayout, currentLayout } = await import("../shell/layoutOptions.js");
  const original = currentLayout();
  chooseHome("daily");
  updateLayout({ view: "agents" });
  open.push(row("r4", "Offer to review"));
  try {
    await show();
    expect(rowOf("Offer")).toBeUndefined();
    view.press("View all tasks without a date");
    expect(rowOf("Offer")).toBeDefined();
    expect(view.host.querySelector("[data-testid=home-undated]")).toBeNull();
    expect(placeholder()).toContain("Ask Based");
    flushSync(() => updateLayout({ calendar: false }));
    await settle();
    expect(rowOf("Angebot")).toBeDefined();
    flushSync(() => chooseHome("classic"));
    expect(rowOf("Angebot")).toBeUndefined();
  } finally { flushSync(() => updateLayout(original)); }
});

it("offers an empty workspace one clear start instead of empty sections", async () => {
  chooseHome("daily");
  open = [];
  ops["projectsWork"] = () => ({});
  await show();
  expect(view.host.querySelector("[data-testid=home-start]")?.textContent).toContain("Create your first page");
  for (const id of ["home-undated", "home-active-projects", "home-continue", "home-empty", "home-clear"])
    expect(!!view.host.querySelector(`[data-testid=${id}]`), id).toBe(false);
});

it.each(["classic", "daily"] as const)("sagt auf Home (%s), warum „Mark complete“ nicht galt, obwohl die Karte mit dem neuen Ergebnis neu entsteht", async (kind) => {
  const delegated = (resultKey: string, result: string) => ({ ...snap, tasks: [{ id: "abnahme", data: { input: "Website", state: "question",
    runID: "main", delegatedRunIDs: ["main"], createdAt: Date.now() - 300_000, updatedAt: Date.now() - 60_000,
    question: { text: `${result}\nDoes this meet the goal “Website”?`, options: ["Mark complete", "File as note"], resultKey } } }] }) as unknown as AgentSnapshot;
  const c = client(), reject = later<void>();
  seen.realPreview = true;
  seen.answer.mockReturnValue(reject.promise);
  try {
    chooseHome(kind);
    await show(delegated("first", "First draft"), c);
    // Die Tagesansicht nennt erst nur die Frage, die Knöpfe stehen dahinter.
    if (!view.button("Mark complete")) view.press("First draft\nDoes this meet the goal “Website”?");
    await settle();
    view.press("Mark complete");
    view.press("Mark complete");
    await settle();
    expect(seen.answer).toHaveBeenCalledExactlyOnceWith("abnahme", "Mark complete", expect.objectContaining({ resultKey: "first" }));
    view.render(<Home client={c} state={state(delegated("second", "Second draft"))} showDetails={false} onOpenPage={() => undefined} onNavigate={() => undefined} onNewPage={() => undefined} />);
    // Der zweite Klick eines Doppelklicks träfe sonst die neue Karte und nähme ein Ergebnis ab, das niemand gelesen hat.
    expect(view.button("Mark complete")?.disabled).toBe(true);
    view.press("Mark complete");
    await settle();
    expect(seen.answer).toHaveBeenCalledOnce();
    reject.reject(new Error("The result changed. Review the updated request."));
    await settle();
    expect(view.text()).toContain("Second draft");
    expect(view.text().split("The result changed. Review the updated request.")).toHaveLength(2);
    await vi.waitFor(() => expect(view.button("Mark complete")?.disabled).toBe(false), 3_000);
  } finally { flushSync(() => chooseHome("classic")); }
});

it.each(["classic", "daily"] as const)("bleibt eine Antwort auf Home (%s) ganz aus, geht „Mark complete“ wieder, und ihr später Fehler stört nicht mehr", async (kind) => {
  const snapshot = { ...snap, tasks: [{ id: "verloren-" + kind, data: { input: "Website", state: "question", runID: "main", delegatedRunIDs: ["main"],
    createdAt: Date.now() - 300_000, updatedAt: Date.now() - 60_000, question: { text: "First draft", options: ["Mark complete", "File as note"], resultKey: "first" } } }] } as unknown as AgentSnapshot;
  const lost = later<void>();
  seen.realPreview = true;
  seen.answer.mockReturnValueOnce(lost.promise).mockResolvedValueOnce(undefined);
  try {
    chooseHome(kind);
    await show(snapshot);
    if (!view.button("Mark complete")) view.press("First draft");
    await settle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    view.press("Mark complete");
    vi.advanceTimersByTime(ANSWER_LIMIT_MS);
    vi.useRealTimers();
    await vi.waitFor(() => expect(view.button("Mark complete")?.disabled).toBe(false));
    view.press("Mark complete");
    await settle();
    expect(seen.answer).toHaveBeenCalledTimes(2);
    lost.reject(new Error("The result changed. Review the updated request."));
    await settle();
    expect(view.text()).not.toContain("The result changed.");
  } finally { vi.useRealTimers(); flushSync(() => chooseHome("classic")); }
});

it("zeigt nach einer gescheiterten Freigabe kein „Allowed“ und lässt noch einmal antworten", async () => {
  const ask = { ...snap, runs: [{ id: "lauf", data: { kind: "subagent", status: "needsYou", title: "Research", agentID: "A", createdAt: Date.now() - 60_000, updatedAt: Date.now() - 30_000, startedAt: Date.now() - 60_000 } }] } as unknown as AgentSnapshot;
  seen.realPreview = true;
  seen.approvals = [{ runID: "lauf", callID: "c1", name: "create_page", input: { title: "Plan" } }];
  await show(ask);
  flushSync(() => (document.querySelector<HTMLElement>("[data-testid=home-row]"))!.click());
  // Dieselbe Frage steht auch in der Zeile; gemeint ist die geöffnete Ansicht daneben.
  const opened = () => document.querySelector<HTMLElement>("[data-testid=home-approval]")!;
  const allow = () => [...opened().querySelectorAll("button")].find((b) => b.textContent?.trim() === "Allow");
  await vi.waitFor(() => expect(allow()?.disabled).toBe(false));
  flushSync(() => allow()!.click());
  await settle();
  expect(view.text()).toContain("This request was already answered. Nothing was changed.");
  expect(opened().textContent).not.toContain("Allowed");
  expect(allow()?.disabled).toBe(false);
});
