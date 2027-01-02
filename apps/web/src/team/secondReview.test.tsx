// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Zweite Durchsicht, Teil 5 (Agenten, Squads, Routinen, Läufe; Astra Runde 2, 27.12.2026): was E5-001 bis E5-032
// beschreiben, am Formular und an der Anfrage gemessen, die es schickt.
import type { ReactNode } from "react";
import { MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";

const undoable = vi.hoisted(() => ({ run: vi.fn(async (..._: unknown[]): Promise<unknown> => true), result: vi.fn(async (..._: unknown[]): Promise<unknown> => ({ value: { squadIDs: ["q"], agentIDs: ["new"] }, undoable: true })) }));
vi.mock("../tasks/runtime.js", () => { const s = { approvals: [], active: [], ready: true }; return { runsHere: () => true, tasksRuntime: () => ({ agents: { cancel: () => {} }, stopRun: async () => {}, subscribe: () => () => {}, getState: () => s }) }; });
vi.mock("../shell/pageUndo.js", () => ({ runUndoable: undoable.run, runUndoableResult: undoable.result, offerUndo: () => () => {} }));
vi.mock("../components/ModelState.js", () => ({ ModelState: () => null }));
vi.mock("../chat/AiSettingsSection.js", () => ({ AiSettingsSection: () => null }));
vi.mock("../chat/ModelPicker.js", () => ({ ModelPicker: () => null }));
const { AgentForm, AnalyticsTable, TeamScreen } = await import("./TeamScreen.js");
const { MemoryView } = await import("./MemoryView.js");
const { mergeSteps, nextStepID, nodesFromSteps, stepsFromNodes } = await import("./PlanForms.js");
const { PlansView } = await import("./PlansView.js");
const { planUsageStore, usageWarnings, warningText } = await import("./planUsage.js");
const { RoutineEditor } = await import("./RoutineEditor.js");
const { RoutinesView } = await import("./RoutinesView.js");
const { RunRowBody } = await import("./RunRow.js");
const { connectRunRow, RunRow } = await import("./RunRowSlot.js");
const { SquadEditor } = await import("./SquadEditor.js");
const { SquadsBoard } = await import("./SquadsBoard.js");
const { moveSeat } = await import("./squadSeats.js");
const { mergeSuggestion, parseSquad, undoSuggestion } = await import("./squadSuggest.js");
const { TaskAssignment } = await import("./TaskAssignment.js");
const { WriteTargets } = await import("./WriteTargets.js");

type Call = { op: string; [k: string]: unknown };
const answers = new Map<string, (q: Call) => unknown>();
const calls = vi.fn(async (q: Call): Promise<unknown> => answers.get(q.op)?.(q));
const sent = (op: string) => calls.mock.calls.map(([q]) => q).filter((q) => q.op === op);
const later = <T,>() => { let done!: (v: T) => void, fail!: (e: Error) => void; const promise = new Promise<T>((a, b) => { done = a; fail = b; }); return { promise, done, fail }; };

let state: Record<string, unknown>;
const command = vi.fn(async (_: unknown) => undefined as unknown);
const databases = vi.fn(async () => [] as unknown[]);
const request = async (q: { type: "brain"; action: Call } | { type: "memoryEmbeddings" }) =>
  q.type === "brain" ? calls(q.action) : { allowed: false, model: "installed" };
const client = { subscribe: () => () => {}, getState: () => state, agents: calls, command, listDatabases: databases, request, modelProgress: new Set() } as unknown as StoreClient;

const rec = (id: string, name: string, data: object) => ({ id, name, createdAt: 1, updatedAt: 1, data: { v: 1, ...data } });
const snap = (over: object = {}) => ({ plans: [], runs: [], agents: [], squads: [], projects: [], schedules: [], tasks: [], devices: [], main: {}, ...over }) as unknown as AgentSnapshot;

let view: ReturnType<typeof mountView>;
const mount = (node: ReactNode) => { view = mountView(node); return view; };
const settle = () => new Promise((r) => setTimeout(r, 10));
const text = () => document.body.textContent ?? "";
const buttons = (label: string) => [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim().startsWith(label));
const proto = HTMLDialogElement.prototype, { showModal, close } = proto;
const popover = { showPopover: HTMLElement.prototype.showPopover, hidePopover: HTMLElement.prototype.hidePopover };
beforeEach(() => {
  sessionStorage.clear();
  location.hash = "";
  answers.clear(); calls.mockClear(); command.mockClear(); undoable.run.mockClear(); undoable.result.mockClear();
  databases.mockReset(); databases.mockResolvedValue([]);
  state = { outline: { nodes: {} }, titles: new Map(), agents: undefined, ready: true, status: { state: "ready" } };
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  HTMLElement.prototype.showPopover = () => {}; HTMLElement.prototype.hidePopover = () => {};
  HTMLElement.prototype.scrollIntoView = () => {};
});
afterEach(() => { view?.close(); Object.assign(proto, { showModal, close }); Object.assign(HTMLElement.prototype, popover); vi.unstubAllGlobals(); vi.useRealTimers(); });

// MARK: Aufgabe vergeben

const team = snap({ agents: [rec("a", "Ada", {}), rec("b", "Ben", {})] });
const assignment = (id: string) => <TaskAssignment client={client} snap={team} requested={{ to: { agentID: id } }} onAssigned={() => {}} ready readOnly={false} onNavigate={() => {}} />;
const started = { status: "created", rowID: "row", run: rec("r9", "Run", { title: "Run", status: "queued" }) };

it("E5-001: die gewählte Aufgabe gehört zum Text und kommt mit ihm zurück", async () => {
  answers.set("searchTasks", () => [{ id: "x", title: "Task X" }, { id: "y", title: "Task Y" }]);
  answers.set("delegate", () => started);
  mount(assignment("a"));
  view.press("Existing task");
  await vi.waitFor(() => expect(text()).toContain("Task X"));
  view.type("Additional instructions", "Only for X");
  view.render(assignment("b"));
  expect(view.field("Task").value).toBe("");
  view.press("Existing task");
  await vi.waitFor(() => expect(text()).toContain("Task Y"));
  [...document.querySelectorAll<HTMLElement>("[role=option]")].find((o) => o.textContent?.includes("Task Y"))!.click();
  await settle();
  view.type("Additional instructions", "For Y");
  view.render(assignment("a"));
  await settle();
  expect(view.field("Additional instructions").value).toBe("Only for X");
  view.press(/^Assign task/);
  await vi.waitFor(() => expect(sent("delegate")).toHaveLength(1));
  expect(sent("delegate")[0]).toMatchObject({ to: { agentID: "a" }, text: "Only for X", rowID: "x" });
});

it("E5-001: gibt es die Aufgabe nicht mehr, wird keine andere genommen", async () => {
  answers.set("searchTasks", () => [{ id: "x", title: "Task X" }, { id: "y", title: "Task Y" }]);
  mount(assignment("a"));
  view.press("Existing task");
  await vi.waitFor(() => expect(text()).toContain("Task X"));
  view.type("Additional instructions", "Only for X");
  view.close();
  answers.set("searchTasks", () => [{ id: "y", title: "Task Y" }]);
  mount(<TaskAssignment client={client} snap={team} requested={undefined} onAssigned={() => {}} ready readOnly={false} onNavigate={() => {}} />);
  await vi.waitFor(() => expect(text()).toContain("Task Y"));
  expect(view.field("Additional instructions").value).toBe("Only for X");
  expect(buttons("Assign task").every((b) => b.disabled || b.getAttribute("aria-disabled") === "true")).toBe(true);
});

it("E5-002: abgeschickt ist nur die Zusatzanweisung, der angefangene neue Auftrag bleibt", async () => {
  const answer = later<unknown>();
  answers.set("searchTasks", () => [{ id: "x", title: "Task X" }]);
  answers.set("delegate", () => answer.promise);
  mount(assignment("a"));
  view.type("Task", "Check later");
  view.press("Existing task");
  await vi.waitFor(() => expect(text()).toContain("Task X"));
  view.type("Additional instructions", "Check now");
  view.press(/^Assign task/);
  view.render(assignment("b"));
  answer.done(started);
  await settle();
  view.render(assignment("a"));
  await settle();
  expect(view.field("Task").value).toBe("Check later");
  view.press("Existing task");
  await settle();
  expect(view.field("Additional instructions").value).toBe("");
});

// MARK: Routinen

const routine = (over: object = {}, name = "Briefing") => rec("s", name, { enabled: true, when: "daily 07:00", prompt: "Do it", targetPageID: "p", ...over });
const editor = (schedules: object[], props: object = {}) => <RoutineEditor client={client} snap={snap({ schedules })} id="s" onClose={() => {}} onNavigate={() => {}} {...props} />;
const pages = (...ids: string[]) => { state = { ...state, outline: { nodes: Object.fromEntries(ids.map((id) => [id, { kind: "page", parent: "in-" + id }])) }, titles: new Map(ids.flatMap((id) => [[id, "Protocol"], ["in-" + id, "Project " + id]] as [string, string][])) }; };

it("E5-003: eine woanders gelöschte Routine entsteht beim Speichern nicht neu", async () => {
  mount(editor([routine()]));
  view.render(editor([]));
  view.type("Name", "Renamed");
  view.press(/^Save/);
  await settle();
  expect(calls).not.toHaveBeenCalledWith(expect.objectContaining({ op: "createSchedule" }));
  expect(sent("updateSchedule")).toHaveLength(0);
  expect(text()).toContain("This routine was removed");
  expect(view.field("Name").value).toBe("Renamed");
});

it("E5-004: gespeichert wird nur das Geänderte; dieselbe Angabe von zwei Seiten sagt es erst", async () => {
  const onClose = vi.fn();
  mount(editor([routine()], { onClose }));
  view.render(editor([routine({ prompt: "Only Monday", targetPageID: "q" })], { onClose }));
  view.type("Name", "Week start");
  view.press(/^Save/);
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(sent("updateSchedule")).toEqual([{ op: "updateSchedule", id: "s", patch: { name: "Week start" } }]);
  view.close();
  calls.mockClear();
  mount(editor([routine()]));
  view.render(editor([routine({ prompt: "Only Monday" })]));
  view.type("What to do", "Mine");
  view.press(/^Save/);
  expect(text()).toContain("Also changed elsewhere: What to do");
  expect(sent("updateSchedule")).toHaveLength(0);
  view.press(/^Save/);
  expect(sent("updateSchedule")[0]).toMatchObject({ patch: { prompt: "Mine" } });
});

const choosePage = async () => {
  view.host.querySelector<HTMLElement>("[data-testid=routine-result-page] button, button[data-testid=routine-result-page]")!.click();
  await vi.waitFor(() => expect(text()).toContain("Choose a page…"));
  [...document.querySelectorAll<HTMLElement>("[role^=menuitem], [role=option]")].find((o) => o.textContent?.includes("Choose a page…"))!.click();
  await vi.waitFor(() => expect(view.maybeField("Find a page")).toBeTruthy());
};

it("E5-005, E5-022: offene Seitensuche speichert nicht; alle gleichnamigen Seiten sind mit ihrem Ort wählbar", async () => {
  pages("1", "2", "3", "4", "5", "6", "7");
  mount(<RoutineEditor client={client} snap={snap()} preset={{ id: "m", name: "Morning", description: "", when: "daily 07:00", prompt: "Do it", resultPage: true }} onClose={() => {}} onNavigate={() => {}} />);
  await choosePage();
  view.press(/^Create routine/);
  await settle();
  expect(sent("createSchedule")).toHaveLength(0);
  expect(text()).toContain("Press Use on a page");
  view.press("Show more pages");
  const seventh = document.querySelector<HTMLElement>('button[aria-label="Use page Protocol in Project 7"]')!;
  seventh.click();
  await settle();
  view.press(/^Create routine/);
  await vi.waitFor(() => expect(sent("createSchedule")[0]).toMatchObject({ target: { pageID: "7" } }));
});

it("E5-014: „Open“ und „Connect a calendar“ schließen das Formular nicht selbst", async () => {
  const onClose = vi.fn(), onNavigate = vi.fn();
  const runs = [rec("r", "Run", { status: "done", kind: "schedule", scheduleID: "s", startedAt: 1, endedAt: 2, title: "Run" })];
  mount(<RoutineEditor client={client} snap={snap({ schedules: [routine()], runs })} id="s" onClose={onClose} onNavigate={onNavigate} />);
  view.type("What to do", "Unread mail only");
  view.press("Recent runs");
  await vi.waitFor(() => expect(buttons("Open")).toHaveLength(1));
  view.press("Open");
  expect(onNavigate).toHaveBeenCalledWith({ name: "agent", id: "r" });
  expect(onClose).not.toHaveBeenCalled();
  view.press("Setup");
  await vi.waitFor(() => expect(view.field("What to do").value).toBe("Unread mail only"));
});

it("E5-023: nicht geladene Datenbanken heißen nicht „Removed“ und laden nach", async () => {
  databases.mockRejectedValueOnce(new Error("offline"));
  databases.mockResolvedValue([{ id: "db", title: "Tasks" }]);
  answers.set("databaseProperties", () => []);
  mount(editor([routine({ when: "", trigger: { kind: "event", event: "row.created", databaseID: "db" } })]));
  await vi.waitFor(() => expect(text()).toContain("Could not load the databases"));
  expect(text()).toContain("Selected database");
  expect(text()).not.toContain("Removed database");
  view.press("Try again");
  await vi.waitFor(() => expect(view.host.querySelector("[data-testid=routine-database]")!.closest("form, .routine-pickers")!.textContent).toContain("Tasks"));
});

it("E5-015, E5-017: je Routine ein Start; nur lesen startet und pausiert nichts", async () => {
  const first = later<unknown>();
  answers.set("runSchedule", (q) => (q.id === "s" ? first.promise : undefined));
  const two = snap({ schedules: [routine(), { ...routine({}, "Digest"), id: "t" }] });
  mount(<RoutinesView client={client} snap={two} onEdit={() => {}} readOnly={false} />);
  for (const b of [...buttons("Run now"), ...buttons("Run now")]) b.click();
  await settle();
  expect(sent("runSchedule").filter((q) => q.id === "s")).toHaveLength(1);
  expect(sent("runSchedule").some((q) => q.id === "t")).toBe(true);
  first.done(undefined);
  view.render(<RoutinesView client={client} snap={two} onEdit={() => {}} readOnly />);
  expect(buttons("Run now")).toHaveLength(0);
  expect(buttons("Pause")).toHaveLength(0);
});

// MARK: Läufe

const done = (id: string, over: object = {}) => rec(id, "Run " + id, { status: "done", kind: "subagent", startedAt: 1, endedAt: 2, title: "Run " + id, result: "ok", usage: { inputTokens: 0, outputTokens: 0 }, costEUR: 0, ...over });
const runPage = (id: string) => <RunRowBody client={client} runID={id} readOnly={false} />;

it("E5-006, E5-007: Weitergeschriebenes bleibt, und wer inzwischen woanders ist, bleibt dort", async () => {
  state = { ...state, agents: snap({ runs: [done("1"), done("2")] }) };
  const answer = later<{ id: string }>();
  answers.set("followUp", () => answer.promise);
  answers.set("rowOfRun", () => "row-new");
  mount(runPage("1"));
  view.type("Follow up", "Part 1");
  view.press(/^Send follow-up/);
  view.type("Follow up", "Part 1 and 2");
  answer.done({ id: "n" });
  await settle();
  expect(view.field("Follow up").value).toBe("Part 1 and 2");
  expect(location.hash).toBe("");

  const second = later<{ id: string }>();
  answers.set("followUp", () => second.promise);
  view.press(/^Send follow-up/);
  view.render(runPage("2"));
  view.type("Follow up", "Stay here");
  second.done({ id: "n2" });
  await settle();
  expect(location.hash).toBe("");
  expect(view.field("Follow up").value).toBe("Stay here");
  view.render(runPage("1"));
  expect(view.field("Follow up").value).toBe("");
});

it("E5-018: zweimal „Retry“ schickt einen Versuch", async () => {
  state = { ...state, agents: snap({ runs: [done("1", { status: "failed", result: "HTTP 500" })] }) };
  const answer = later<unknown>();
  answers.set("retryRun", () => answer.promise);
  mount(runPage("1"));
  const retry = buttons("Retry")[0]!;
  retry.click(); retry.click();
  await settle();
  expect(sent("retryRun")).toHaveLength(1);
  answer.done(undefined);
});

it("E5-020: ein Ladefehler ist nicht „kein Lauf“ und lässt sich wiederholen", async () => {
  let broken = true;
  answers.set("runOfRow", () => { if (broken) throw new Error("offline"); return undefined; });
  connectRunRow(client);
  mount(<RunRow rowID="row" readOnly={false} />);
  await vi.waitFor(() => expect(text()).toContain("Could not load the run of this page"), { timeout: 3000 });
  broken = false;
  view.press("Try again");
  await vi.waitFor(() => expect(text()).not.toContain("Could not load"));
});

// MARK: Pläne

const node = (id: string, title: string, over: object = {}) => ({ id, title, ...over });
const plan = (id: string, nodes: object[], over: object = {}) => ({ ...rec(id, "Plan " + id, { status: "draft", createdAt: id === "A" ? 2 : 1, nodes, ...over }), createdAt: id === "A" ? 2 : 1 });
const plans = (list: object[], runs: object[] = []) => <PlansView client={client} snap={snap({ plans: list, runs })} titles={new Map()} onNavigate={() => {}} onNewPlan={() => {}} />;
const pickPlan = (name: string) => { [...document.querySelectorAll<HTMLElement>("[role=option]")].find((o) => o.textContent?.includes(name))!.click(); return settle(); };
const visibleTitles = () => [...document.querySelectorAll<HTMLInputElement>("[data-testid=team-plan-step] input")].filter((i) => !i.closest("[hidden]") && i.type !== "checkbox").map((i) => i.value);

it("E5-008: ein anderer Plan verdeckt die angefangenen Schritte nur", async () => {
  const list = [plan("A", [node("n", "Step A")]), plan("B", [node("n", "Step B")])];
  mount(plans(list));
  await settle();
  view.press(/^Edit steps/);
  view.type("Title", "Release");
  await pickPlan("Plan B");
  expect(visibleTitles()).toEqual([]);
  await pickPlan("Plan A");
  expect(visibleTitles()).toEqual(["Release"]);
});

it("E5-009: ein woanders ergänzter Schritt bleibt beim Speichern dabei", async () => {
  mount(plans([plan("A", [node("step-1", "One")])]));
  await settle();
  view.press(/^Edit steps/);
  view.render(plans([plan("A", [node("step-1", "One"), node("step-2", "Review", { role: "reviewer" })])]));
  view.type("Title", "Research");
  view.press(/^Save steps/);
  await vi.waitFor(() => expect(sent("updatePlan")).toHaveLength(1));
  expect((sent("updatePlan")[0]!.patch as { nodes: object[] }).nodes).toEqual([{ id: "step-1", title: "Research" }, { id: "step-2", title: "Review", role: "reviewer" }]);
});

it("E5-009: dieselbe Angabe an zwei Stellen, entfernt und geändert, und doppelt vergebene Kennungen", () => {
  const s = (id: string, title: string) => ({ id, title, instructions: "", agentID: "main", dependsOn: [] });
  expect(mergeSteps([s("1", "a")], [s("1", "b")], [s("1", "c")])).toEqual({ steps: [s("1", "c")], clashes: ["Step 1"] });
  expect(mergeSteps([s("1", "a"), s("2", "b")], [s("1", "a")], [s("1", "a"), s("2", "b")]).steps).toEqual([s("1", "a")]);
  expect(mergeSteps([s("1", "a"), s("2", "b")], [s("1", "a"), s("2", "changed")], [s("1", "a")])).toEqual({ steps: [s("1", "a")], clashes: ["changed"] });
  const both = mergeSteps([s("step-1", "a")], [s("step-1", "a"), s("step-2", "theirs")], [s("step-1", "a"), s("step-2", "mine")]).steps;
  expect(both.map((x) => x.title).sort()).toEqual(["a", "mine", "theirs"]);
  expect(new Set(both.map((x) => x.id)).size).toBe(3);
});

it("E5-018, E5-019: ein Start je Druck; „Retry“ versucht jeden Schritt und nennt, was nicht ging", async () => {
  const answer = later<unknown>();
  answers.set("startPlan", () => answer.promise);
  mount(plans([plan("A", [node("n", "Step A")])]));
  await settle();
  for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
  await settle();
  expect(sent("startPlan")).toHaveLength(1);
  view.close();
  const nodes = ["1", "2", "3"].map((n) => node("n" + n, "Step " + n, { runID: "r" + n }));
  const runs = ["1", "2", "3"].map((n) => done("r" + n, { status: "failed", result: "HTTP 500", planID: "A", planNodeID: "n" + n }));
  answers.set("retryRun", (q) => { if (q.id === "r1") throw new Error("Budget used up"); });
  mount(plans([plan("A", nodes, { status: "started" })], runs));
  await settle();
  view.press(/^Retry 3/);
  await vi.waitFor(() => expect(sent("retryRun").map((q) => q.id)).toEqual(["r1", "r2", "r3"]));
  await vi.waitFor(() => expect(text()).toContain("1 of 3 steps could not be retried. Step 1: Budget used up"));
});

it("E5-026: der späte Fokus nimmt niemandem das Feld", async () => {
  mount(plans([plan("A", [node("n", "Step A")])]));
  await settle();
  view.press(/^Edit steps/);
  view.press("Cancel");
  view.press(/^Set budget/);
  const field = view.field("Budget (€)");
  field.focus();
  await new Promise((r) => setTimeout(r, 260));
  expect(document.activeElement).toBe(field);
});

it("E5-027: fällt die letzte Welle weg, gibt es wieder genau eine erreichbare Kachel", async () => {
  mount(plans([plan("A", [node("1", "One"), node("2", "Two", { dependsOn: ["1"] })])]));
  await settle();
  const tiles = () => [...document.querySelectorAll<HTMLElement>(".plan-tile")];
  tiles()[1]!.focus();
  await settle();
  expect(tiles().map((t) => t.tabIndex)).toEqual([-1, 0]);
  view.render(plans([plan("A", [node("1", "One")])]));
  expect(tiles().map((t) => t.tabIndex)).toEqual([0]);
  view.key(document.querySelector("[data-testid=team-plan-list]")!, { key: "Enter" });
  expect(document.activeElement).toBe(tiles()[0]);
});

it("E5-028: die Kennung eines entfernten Schritts wird nicht wieder vergeben", () => {
  const before = [node("step-1", "One"), node("step-2", "Old", { role: "Review", wave: 3 })] as Parameters<typeof stepsFromNodes>[0];
  const left = stepsFromNodes(before).slice(0, 1);
  const id = nextStepID(left, new Set(["step-1", "step-2"]));
  expect(id).toBe("step-3");
  expect(nodesFromSteps([...left, { id, title: "Write", instructions: "", agentID: "main", dependsOn: [] }], before)[1]).toEqual({ id, title: "Write" });
});

// MARK: Agenten und Squads

it("E5-010: Umbenennen schickt nur den Namen, beim Agenten wie beim Squad", async () => {
  answers.set("skills", () => []); answers.set("connections", () => []);
  const agent = (model: string) => snap({ agents: [rec("a", "Ada", { model, role: "Writer" })] });
  mount(<AgentForm client={client} snap={agent("m1")} id="a" onClose={() => {}} />);
  view.render(<AgentForm client={client} snap={agent("m2")} id="a" onClose={() => {}} />);
  view.type("Name", "Ada L");
  view.press(/^Save/);
  expect(sent("updateAgent")).toEqual([{ op: "updateAgent", id: "a", patch: { name: "Ada L" } }]);
  view.close();
  const squad = (leaderID: string) => snap({ agents: [rec("a", "Ada", {}), rec("b", "Ben", {})], squads: [rec("q", "Launch", { leaderID, memberIDs: [] })] });
  mount(<SquadEditor client={client} snap={squad("a")} id="q" onClose={() => {}} onCreated={() => {}} />);
  view.render(<SquadEditor client={client} snap={squad("b")} id="q" onClose={() => {}} onCreated={() => {}} />);
  view.type("Name", "Launch 2");
  view.press(/^Save/);
  expect(undoable.result.mock.calls[0]![1]).toMatchObject({ q: { op: "saveTeam", input: { squads: [{ id: "q", patch: { name: "Launch 2" } }] } } });
  expect(JSON.stringify(undoable.result.mock.calls[0]![1])).not.toContain("leaderID");
});

const board = (s: AgentSnapshot, readOnly = false, approvals: object[] = [], decide = vi.fn(async () => undefined)) =>
  <SquadsBoard client={client} snap={s} now={1} readOnly={readOnly} approvals={approvals as never} decide={decide} onNavigate={() => {}} onAssign={() => {}} onEdit={() => {}} />;
const addAgent = async (name: string) => {
  view.press(/^Add agent/);
  const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].filter((o) => o.textContent?.includes(name));
  await vi.waitFor(() => expect(items().length).toBeGreaterThan(0));
  items()[0]!.click();
  await settle();
};

it("E5-011: der zweite schnelle Zug behält den ersten", async () => {
  const s = snap({ agents: [rec("a", "Ada", {}), rec("b", "Ben", {})], squads: [rec("q", "Launch", { leaderID: MAIN_AGENT_ID, memberIDs: [] })] });
  mount(board(s));
  await addAgent("Ada");
  await addAgent("Ben");
  const inputs = undoable.result.mock.calls.map((c) => (c[1] as { q: { input: { squads: { patch: { memberIDs: string[] } }[] } } }).q.input.squads[0]!.patch.memberIDs);
  expect(inputs).toEqual([["a"], ["a", "b"]]);
});

it("E5-012: Entwürfe je Erinnerung; nach „Save“ Weitergeschriebenes bleibt", async () => {
  const memory = (id: string, title = "Memory " + id) => ({ id, title, kind: "fact", body: "Note", by: MAIN_AGENT_ID, createdAt: 1, updatedAt: 1, pinned: false,
    edit: { id, title, paragraphs: [{ id: "p-" + id, text: "Note" }] } });
  answers.set("memories", () => [memory("a"), memory("b")]);
  mount(<MemoryView client={client} snap={snap()} onShowAll={() => {}} onNavigate={() => {}} />);
  await vi.waitFor(() => expect(buttons("Edit")).toHaveLength(2));
  const row = (i: number) => document.querySelectorAll<HTMLElement>("[data-testid=team-memory-row]")[i]!;
  const input = (i: number) => row(i).querySelector<HTMLInputElement>("input:not([type=checkbox])")!;
  const type = (i: number, value: string) => {
    const el = input(i);
    expect(el.disabled).toBe(false);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return settle();
  };
  const button = (i: number, label: string) => [...row(i).querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label)!;
  button(0, "Edit").click();
  await settle();
  await type(0, "First");
  button(1, "Edit").click();
  await settle();
  await type(1, "Second");
  expect(input(0).value).toBe("First");
  const answer = later<unknown>();
  answers.set("correctMemory", () => answer.promise);
  // Die letzte Eingabe trifft noch ein, bevor das Formular während des Speicherns gesperrt wird.
  button(0, "Save").click();
  expect(sent("correctMemory")).toEqual([{ op: "correctMemory", before: memory("a").edit, next: memory("a", "First").edit }]);
  await type(0, "First and more");
  answers.set("memories", () => [memory("a", "First"), memory("b")]);
  answer.done(undefined);
  await vi.waitFor(() => expect(row(0).getAttribute("aria-label")).toBe("First"));
  expect(input(0).value).toBe("First and more");
  expect(input(1).value).toBe("Second");
});

it("E5-013: „Undo draft“ nimmt nur den unveränderten Vorschlag zurück", () => {
  const before = { name: "Mine", how: "", seats: { leaderID: MAIN_AGENT_ID, memberIDs: [] }, fresh: {} };
  const s = parseSquad(JSON.stringify({ name: "AI", how: "Does it", lead: "Atlas", agents: [{ name: "Atlas", role: "r", instructions: "i" }, { name: "Bolt", role: "r", instructions: "i" }] }), { agents: [] } as never);
  const after = mergeSuggestion(before, s, []);
  const own = { name: "Own", role: "", instructions: "Only check" };
  const bolt = after.seats.memberIDs[0]!;
  const now = { ...after, seats: { ...after.seats, memberIDs: [...after.seats.memberIDs, "new:1"] }, fresh: { ...after.fresh, "new:1": own, [bolt]: { ...after.fresh[bolt]!, role: "changed" } } };
  expect(undoSuggestion(now, before, after)).toEqual({ name: "Mine", how: "", seats: { leaderID: MAIN_AGENT_ID, memberIDs: [bolt, "new:1"] }, fresh: { "new:1": own, [bolt]: { ...after.fresh[bolt]!, role: "changed" } } });
  expect(undoSuggestion(after, before, after)).toEqual(before);
});

it("E5-015: nur lesen zeigt die Anfrage im Squad ohne Entscheidung", () => {
  const s = snap({ agents: [rec("a", "Ada", {})], squads: [rec("q", "Launch", { leaderID: "a", memberIDs: [] })], runs: [rec("r", "Run", { status: "needsYou", kind: "subagent", agentID: "a", squadID: "q", startedAt: 1, title: "Send it" })] });
  const decide = vi.fn(async () => undefined);
  mount(board(s, true, [{ runID: "r", callID: "c", name: "write", input: {} }], decide));
  const request = document.querySelector("[data-squad-approval]")!;
  expect(request.textContent).toContain("Read-only workspace");
  view.key(request, { key: "d" });
  view.key(request, { key: "a" });
  expect(decide).not.toHaveBeenCalled();
});

it("E5-024: Schreibziele, Skills und Verbindungen laden nach einem Fehler nach", async () => {
  databases.mockRejectedValueOnce(new Error("offline"));
  databases.mockResolvedValue([{ id: "db", title: "Tasks" }]);
  mount(<WriteTargets client={client} value={{ pages: [], databases: [] }} change={() => {}} />);
  await vi.waitFor(() => expect(text()).toContain("Could not load databases"));
  view.press("Try again");
  await vi.waitFor(() => expect(text()).toContain("Tasks"));
  view.close();
  let broken = true;
  answers.set("skills", () => { if (broken) throw new Error("offline"); return [{ id: "k", name: "Sources", enabled: true }]; });
  answers.set("connections", () => { if (broken) throw new Error("offline"); return []; });
  mount(<AgentForm client={client} snap={snap({ agents: [rec("a", "Ada", {})] })} id="a" onClose={() => {}} />);
  await vi.waitFor(() => expect(text()).toContain("Could not load the skills"));
  broken = false;
  buttons("Try again")[0]!.click();
  await vi.waitFor(() => expect(text()).toContain("Sources"));
  // Nichts freigegeben: kein leerer Abschnitt
  expect(text()).not.toContain("Could not load");
});

it("E5-029: die Leitung in eine volle Reihe ziehen überschreitet das Limit nicht", () => {
  const members = Array.from({ length: 12 }, (_, i) => "m" + i);
  let s = { leaderID: "lead", memberIDs: [] as readonly string[] } as Parameters<typeof moveSeat>[0];
  for (const m of members) s = moveSeat(s, m, { at: "member" });
  expect(moveSeat(s, "lead", { at: "member" })).toBe(s);
  const withMain = { leaderID: "lead", memberIDs: [MAIN_AGENT_ID, ...s.memberIDs.slice(1)] };
  expect(moveSeat(withMain, "lead", { at: "member" }).memberIDs).toHaveLength(withMain.memberIDs.length);
});

it("E5-030: ein unvollständiger Eintrag nimmt dem vollständigen nicht den Namen", () => {
  const s = parseSquad(JSON.stringify({ agents: [{ name: "Atlas" }, { name: "Atlas", role: "Plans", instructions: "Plan it" }] }), { agents: [] } as never);
  expect(s.agents.map((a) => a.draft)).toEqual([{ name: "Atlas", role: "Plans", instructions: "Plan it" }]);
});

it("E5-031: nach einer gescheiterten Abfrage bleibt der letzte Stand, als alt gekennzeichnet", async () => {
  const usage = (usedPercent: number) => new Response(JSON.stringify({ usage: [{ id: "claude", name: "Claude plan", state: "ok", windows: [{ label: "Week", usedPercent }] }] }));
  const replies = [usage(90), new Response("", { status: 500 }), usage(30)];
  let token = "t";
  const store = planUsageStore({ server: () => ({ url: "https://srv", token }), fetch: (async () => { const r = replies.shift(); if (!r) throw new Error("offline"); return r; }) as typeof fetch });
  await store.refresh();
  await store.refresh();
  expect(warningText(usageWarnings(store.get())[0]!, 0)).toContain("90 % of the weekly limit used · last known");
  await store.refresh();
  expect(usageWarnings(store.get())).toEqual([]);
  expect(store.get()[0]!.stale).toBeUndefined();
  token = "other";
  await store.refresh();
  expect(store.get()).toEqual([]);
});

it("E5-032: „Share“ ist der Anteil an der Summe", () => {
  const row = (key: string, runs: number) => ({ key, name: key, runs, done: runs, failed: 0, costEUR: 0, tokens: 0, runMs: 0 });
  const widths = () => [...document.querySelectorAll<HTMLElement>(".team-rank-bar")].map((b) => b.style.width);
  mount(<AnalyticsTable title="By agent" rows={[row("a", 5), row("b", 5)]} testID="t" metric="runs" />);
  expect(widths()).toEqual(["50%", "50%"]);
  view.render(<AnalyticsTable title="By agent" rows={[row("a", 3), row("b", 1)]} testID="t" metric="runs" />);
  expect(widths()).toEqual(["75%", "25%"]);
});

// MARK: Bereich

const area = (over: object, props: object = {}) => { state = { ...state, ...over }; return <TeamScreen client={client} state={state as never} onNavigate={() => {}} {...props} />; };

it("E5-016: ein Auftrag unter Squads öffnet unter Agents kein Formular", async () => {
  const s = snap({ agents: [rec("a", "Ada", {})], squads: [rec("q", "Launch", { leaderID: "a", memberIDs: [] })], runs: [done("1")] });
  mount(area({ agents: s }, { tabID: "squads" }));
  await settle();
  document.querySelector<HTMLElement>('button[aria-label="Assign a task to Launch"]')!.click();
  await settle();
  expect(document.querySelector("[data-testid=team-assignment]")!.closest("[hidden]")).toBeNull();
  view.render(area({ agents: s }));
  // Der Bereich wechselt erst in einem Effekt: auf das Formular unter Agents warten, dann gleich prüfen, dass es verborgen ist.
  const form = await vi.waitFor(() => { const el = document.querySelector("[data-testid=agents-preview] [data-testid=team-assignment]"); expect(el).not.toBeNull(); return el!; });
  expect(form.closest("[hidden]")).not.toBeNull();
});

it("E5-021: ohne Daten steht ein Ladefehler da, kein leerer Bereich", async () => {
  state = { ...state, agents: undefined };
  const broken = { ...client, agentSnapshot: async () => { throw new Error("offline"); } } as unknown as StoreClient;
  for (const tabID of ["plans", "routines", "squads"]) {
    mount(<TeamScreen client={broken} state={state as never} onNavigate={() => {}} tabID={tabID} />);
    await vi.waitFor(() => expect(text()).toContain("Could not load agent requests"));
    expect(text()).not.toContain("No squads yet");
    view.close();
  }
  mount(<div />);
});

it("E5-025: ein Link holt den Fokus einmal, nicht bei jedem neuen Stand", async () => {
  const s = () => snap({ agents: [rec("a", "Ada", {})], runs: [done("1", { agentID: "a" })] });
  mount(area({ agents: s() }, { itemID: "a" }));
  await vi.waitFor(() => expect((document.activeElement as HTMLElement).dataset.item).toBe("a"));
  buttons("Follow up")[0]!.click();
  await settle();
  const field = view.field("Next step");
  field.focus();
  view.render(area({ agents: s() }, { itemID: "a" }));
  await settle();
  expect(document.activeElement).toBe(field);
});
