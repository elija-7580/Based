// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANSWER_LIMIT_MS } from "../components/answering.js";
import type { NativeParts } from "../mobile/nativeScreens.js";
import type { StoreClient } from "../worker/client.js";

const runner = vi.hoisted(() => ({ confirm: vi.fn(async (_: string) => {}), dismiss: vi.fn(), undo: vi.fn(), retry: vi.fn(), answer: vi.fn() }));
const submit = vi.hoisted(() => vi.fn(async (_: string, _opts?: object) => ({ id: "t" })));
const ui = vi.hoisted(() => ({ ready: true }));
const known = vi.hoisted(() => ({ skills: [] as object[], paid: true }));
const config = vi.hoisted(() => {
  const plan = { ref: "claude/auto", kind: "claude", model: "auto", source: "server", usable: true }, api = { ref: "anthropic/opus", kind: "anthropic", model: "opus", source: "device", usable: true };
  const state = { loaded: true, settings: { favorites: [] } };
  return {
    getState: () => state, subscribe: () => () => {}, load: async () => {}, loadPlanModels: async () => {}, serverModel: () => undefined, codingClient: () => undefined,
    models: () => [plan, api], catalogModels: () => [], unconnected: () => [], planModels: () => undefined, planModel: () => undefined, isLocal: () => false, executionLocation: () => "Server",
    rowRef: (ref: string) => ref, keepThinking: (ref: string) => ref, taskModel: (ref?: string) => ref === "anthropic/opus" ? api : plan,
  };
});
const askUser = vi.hoisted(() => vi.fn(async () => known.paid));
vi.mock("../shell/prompts.js", async (original) => ({ ...await original<object>(), askUser }));
vi.mock("../tasks/runtime.js", () => ({ tasksRuntime: () => ({ runner, submit, subscribe: () => () => {}, getState: () => ui }) }));
vi.mock("../chat/aiConfig.js", async (original) => ({ ...await original<object>(), aiConfig: () => config }));
vi.mock("../ai/model.js", () => ({ useModel: () => ({ checking: false, ready: true }) }));
vi.mock("../brain/client.js", () => ({ BrainClient: class { skills = async () => known.skills; } }));
vi.mock("../components/ObjectPicker.js", async (original) => ({ ...await original<object>(), useObjectHits: () => ({ hits: [] }) }));
const chatTool = vi.hoisted(() => vi.fn());
const agents = vi.hoisted(() => vi.fn(async (_: object) => ({})));
const { NativeAsk } = await import("./PhoneAsk.js");

type Ask = NativeParts["ask"];
const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens: { act(part: string, name: string, ...values: unknown[]): unknown } };
const say = (name: string, ...values: unknown[]) => shell.basedScreens.act("ask", name, ...values);
const task = (id: string, text: string) => ({ id, data: { input: "Plan " + id, state: "proposal", source: "composer", plan: { actions: [{ type: "create_task", id: "a1", title: text, reason: "", confidence: 1 }] }, decisions: { a1: "propose" } } });
let root: Root, sent: Ask | undefined, state: object, tell: () => void;
const client = { subscribe: (l: () => void) => { tell = l; return () => {}; }, getState: () => state, chatTool, agents } as unknown as StoreClient;
const put = (...tasks: object[]) => { state = { ready: true, status: { state: "ready" }, agents: { tasks, runs: [], projects: [] } }; };
const onClose = vi.fn(), onNavigate = vi.fn();
const show = (taskID?: string) => { flushSync(() => root.render(<NativeAsk client={client} taskID={taskID} onClose={onClose} onNavigate={onNavigate} />)); };
const answered = (id: string, answer: string) => ({ id, data: { input: "Ask " + id, state: "done", source: "composer", answer } });
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  known.skills = [];
  known.paid = true;
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: (m: { part?: string; model?: Ask }) => { if (m.part === "ask") sent = m.model; return Promise.resolve(); } } } };
  root = createRoot(document.createElement("div"));
});
afterEach(() => { flushSync(() => root.unmount()); });

it("„Go ahead“ gilt nur dem Stand, der dastand, und nur einmal", async () => {
  put(task("t1", "Call Anna"));
  show("t1");
  await vi.waitFor(() => expect(sent?.buttons.map((b) => b.id)).toContain("confirm"));
  const first = sent!.key;
  // Der Plan ändert sich, der Knopf heißt gleich: Der Tipp auf den alten Stand zählt nicht.
  put(task("t1", "Pay Anna"));
  flushSync(() => tell());
  await vi.waitFor(() => expect(sent!.key).not.toBe(first));
  await say("press", "confirm", first);
  await say("press", "confirm");
  expect(runner.confirm).not.toHaveBeenCalled();
  const next = sent!.key;
  void say("press", "confirm", next);
  void say("press", "confirm", next);
  await settle();
  expect(runner.confirm).toHaveBeenCalledExactlyOnceWith("t1");
});

it("scheitert ein Tipp, zählt der nächste wieder", async () => {
  put(task("t1", "Call Anna"));
  show("t1");
  await vi.waitFor(() => expect(sent?.buttons.map((b) => b.id)).toContain("confirm"));
  runner.confirm.mockRejectedValueOnce(new Error("Offline"));
  await say("press", "confirm", sent!.key);
  await vi.waitFor(() => expect(sent?.error).toBe("Offline"));
  await say("press", "confirm", sent!.key);
  expect(runner.confirm).toHaveBeenCalledTimes(2);
});

it("doppelt getippt geht eine Frage einmal hinaus", async () => {
  put();
  show();
  await vi.waitFor(() => expect(sent?.key).toBe(""));
  void say("send", "Call Anna", sent!.draft.rev);
  void say("send", "Call Anna", sent!.draft.rev);
  await vi.waitFor(() => expect(sent!.draft).toMatchObject({ text: "", rev: 1, over: ["Call Anna"] }));
  await vi.waitFor(() => expect(sent!.sending).toBe(false));
  // Auch danach noch: Das Feld der Hülle zeigte beim Tippen noch den gesendeten Text.
  void say("send", "Call Anna", 0);
  await settle();
  expect(submit).toHaveBeenCalledTimes(1);
});

it("wird eine Seite erst fertig, wenn das Blatt zu ist, führt sie nicht mehr weg", async () => {
  put(answered("t1", "Yes."));
  show("t1");
  await vi.waitFor(() => expect(sent?.buttons.map((b) => b.id)).toContain("save"));
  let done = (_: object) => {};
  chatTool.mockReturnValueOnce(new Promise((r) => { done = r; }));
  void say("press", "save", sent!.key);
  await vi.waitFor(() => expect(chatTool).toHaveBeenCalled());
  flushSync(() => root.render(null));
  done({ text: "Created (id: p1)" });
  await settle();
  expect(onClose).not.toHaveBeenCalled();
  expect(onNavigate).not.toHaveBeenCalled();
});

it("nach einer gescheiterten Frage steht der Fehler da, der zuletzt geschah", async () => {
  put(answered("t1", "Yes."));
  show("t1");
  await vi.waitFor(() => expect(sent?.buttons.map((b) => b.id)).toContain("save"));
  submit.mockRejectedValueOnce(new Error("A"));
  void say("send", "More", sent!.draft.rev);
  await vi.waitFor(() => expect(sent?.error).toBe("Not sent. A"));
  chatTool.mockRejectedValueOnce(new Error("B"));
  void say("press", "save", sent!.key);
  await vi.waitFor(() => expect(sent?.error).toBe("B"));
});

it("eine Antwort, von der nichts zu zeichnen bleibt, behält Frage und Knöpfe", async () => {
  put(answered("t1", "---"));
  show("t1");
  await vi.waitFor(() => expect(sent?.answer).toEqual([{ kind: "text", text: "This answer is empty." }]));
  expect(sent!.key).not.toBe("");
  expect(sent!.buttons.map((b) => b.id)).toEqual(["save", "chat", "dismiss"]);
});

it("Schritte eines Plans sind Text, keine Tasten", async () => {
  put(task("t1", "Call Anna"));
  show("t1");
  await vi.waitFor(() => expect(sent?.steps).toMatchObject([{ id: "plan:a1", plain: true }]));
});

it("wer nur lesen darf, bekommt keine Tasten, die etwas ändern (R4-009)", async () => {
  put(task("t1", "Call Anna"));
  show("t1");
  await vi.waitFor(() => expect(sent?.buttons.map((b) => b.id)).toContain("confirm"));
  const { key } = sent!;
  state = { ...state, status: { state: "readonly" } };
  flushSync(() => tell());
  await vi.waitFor(() => expect(sent!.buttons).toEqual([]));
  expect(sent!.key).toBe(key);
  await say("press", "confirm", key);
  expect(runner.confirm).not.toHaveBeenCalled();
});

it("weggezogen schließt das Blatt nur für die Frage, die dastand (R1-001)", async () => {
  put(task("t1", "Call Anna"), task("t2", "Pay Anna"));
  show("t2");
  await vi.waitFor(() => expect(sent?.key).toMatch(/^t2:/));
  await say("close", "t1:4");
  expect(onClose).not.toHaveBeenCalled();
  await say("close", sent!.key);
  expect(onClose).toHaveBeenCalledOnce();
});

it("solange eine Seite entsteht, sind die Knöpfe sichtbar gesperrt, nach einem Fehler wieder frei (Astra R4-013)", async () => {
  put(answered("t1", "Yes."));
  show("t1");
  await vi.waitFor(() => expect(sent?.buttons.map((b) => b.id)).toContain("save"));
  let fail = (_: Error) => {};
  chatTool.mockReturnValueOnce(new Promise((_, no) => { fail = no; }));
  void say("press", "save", sent!.key);
  await vi.waitFor(() => expect(sent!.buttons.every((b) => b.disabled)).toBe(true));
  fail(new Error("Offline"));
  await vi.waitFor(() => expect(sent!.buttons.some((b) => b.disabled)).toBe(false));
  expect(sent!.error).toBe("Offline");
});

it("ein zweiter Tipp nimmt kein Ergebnis ab, das erst während der laufenden Antwort kam", async () => {
  const asked = (resultKey: string) => ({ id: "t9", data: { input: "Website", state: "question", source: "composer", delegatedRunIDs: ["lauf"], updatedAt: 1, question: { text: `${resultKey} draft`, options: ["Mark complete", "File as note"], resultKey } } });
  let fail = (_: Error) => {};
  runner.answer.mockImplementationOnce(() => new Promise<void>((_, no) => { fail = no; }));
  put(asked("first"));
  show("t9");
  await vi.waitFor(() => expect(sent?.buttons.map((b) => b.id)).toContain("option:Mark complete"));
  const first = sent!.key;
  void say("press", "option:Mark complete", first);
  await settle();
  put(asked("second"));
  flushSync(() => tell());
  await vi.waitFor(() => expect(sent!.key).not.toBe(first));
  expect(sent!.buttons.every((b) => b.disabled)).toBe(true);
  await say("press", "option:Mark complete", sent!.key);
  expect(runner.answer).toHaveBeenCalledOnce();
  fail(new Error("The result changed. Review the updated request."));
  await vi.waitFor(() => expect(sent!.buttons.some((b) => b.disabled)).toBe(false), 3_000);
  // Jetzt ist das neue Ergebnis zu lesen, und ein Tipp darauf gilt.
  await say("press", "option:Mark complete", sent!.key);
  expect(runner.answer).toHaveBeenLastCalledWith("t9", "Mark complete", expect.objectContaining({ resultKey: "second" }));
});

it("bleibt eine Antwort ganz aus, lässt sich dieselbe Frage wieder beantworten, und ihr später Fehler steht nirgends mehr", async () => {
  let fail = (_: Error) => {};
  runner.answer.mockImplementationOnce(() => new Promise<void>((_, no) => { fail = no; }));
  put({ id: "t10", data: { input: "Website", state: "question", source: "composer", delegatedRunIDs: ["lauf"], updatedAt: 1, question: { text: "First draft", options: ["Mark complete", "File as note"], resultKey: "first" } } });
  show("t10");
  await vi.waitFor(() => expect(sent?.buttons.map((b) => b.id)).toContain("option:Mark complete"));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  void say("press", "option:Mark complete", sent!.key);
  vi.advanceTimersByTime(ANSWER_LIMIT_MS);
  vi.useRealTimers();
  await vi.waitFor(() => expect(sent!.buttons.some((b) => b.disabled)).toBe(false));
  await say("press", "option:Mark complete", sent!.key);
  expect(runner.answer).toHaveBeenCalledTimes(2);
  fail(new Error("The result changed. Review the updated request."));
  await settle();
  expect(sent!.error).toBeUndefined();
});

it("ein Fehler der vorigen Frage steht nicht unter der nächsten", async () => {
  let fail = (_: Error) => {};
  runner.confirm.mockImplementationOnce(() => new Promise<void>((_, no) => { fail = no; }));
  put(task("t1", "Call Anna"), task("t2", "Pay Anna"));
  show("t1");
  await vi.waitFor(() => expect(sent?.buttons.map((b) => b.id)).toContain("confirm"));
  const first = sent!.key;
  void say("press", "confirm", first);
  await settle();
  await say("type", "And Bob?", 8);
  submit.mockResolvedValueOnce({ id: "t2" });
  await say("send", "And Bob?", sent!.draft.rev);
  await vi.waitFor(() => expect(sent!.key).not.toBe(first));
  fail(new Error("Offline"));
  await settle();
  await settle();
  expect(sent!.error).toBeFalsy();
});

const review = { id: "k1", name: "Weekly review", description: "", enabled: true, body: "" };
const entry = (id: string) => sent!.menu!.find((m) => m.id === id);
/** Leeres Blatt mit einem Skill, einem Projekt und dem Hauptagenten. */
const fresh = async () => {
  known.skills = [review, { ...review, id: "k2", name: "Off", enabled: false }];
  put();
  state = { ...state, agents: { tasks: [], runs: [], main: {}, projects: [{ id: "p1", name: "Launch", data: { status: "active" } }, { id: "p2", name: "Old", data: { status: "done" } }] } };
  show();
  await vi.waitFor(() => expect(entry("skill")).toBeDefined());
};

it("„+“ bietet Skill, Projekt und Modell an, und die Wahl geht mit der Frage hinaus", async () => {
  await fresh();
  expect(entry("skill")!.choices!.map((c) => c.label)).toEqual(["None", "Weekly review"]);
  expect(entry("project")!.choices!.map((c) => c.label)).toEqual(["None", "Launch"]);
  await say("menu", "skill", "k1");
  await say("menu", "project", "p1");
  await vi.waitFor(() => expect(sent!.chips?.map((c) => c.label)).toEqual(["Weekly review", "Launch"]));
  await say("send", "How was my week?", sent!.draft.rev);
  expect(submit).toHaveBeenCalledExactlyOnceWith("Use the skill “Weekly review”: How was my week?", { projectID: "p1" });
  // Der Skill galt dieser einen Frage, das Projekt bleibt, bis man es abwählt.
  await vi.waitFor(() => expect(sent!.chips?.map((c) => c.id)).toEqual(["project"]));
  await say("chip", "project");
  await vi.waitFor(() => expect(sent!.chips).toBeUndefined());
});

it("geht die Frage nicht hinaus, bleiben Skill und Text stehen", async () => {
  await fresh();
  await say("menu", "skill", "k1");
  await vi.waitFor(() => expect(sent!.chips).toHaveLength(1));
  submit.mockRejectedValueOnce(new Error("Offline"));
  await say("send", "How was my week?", sent!.draft.rev);
  await vi.waitFor(() => expect(sent!.error).toBe("Not sent. Offline"));
  expect(sent!.chips?.map((c) => c.id)).toEqual(["skill"]);
});

it("ein Modell, das extra kostet, fragt zuerst", async () => {
  await fresh();
  const paid = entry("model")!.choices!.find((c) => c.id === "anthropic/opus")!;
  expect(paid.label).toBe("opus · Anthropic API");
  known.paid = false;
  await say("menu", "model", paid.id);
  await settle();
  expect(askUser).toHaveBeenCalledOnce();
  expect(agents).not.toHaveBeenCalled();
  known.paid = true;
  await say("menu", "model", paid.id);
  await vi.waitFor(() => expect(agents).toHaveBeenCalledExactlyOnceWith({ op: "saveMain", patch: { model: "anthropic/opus" }, clear: ["account"] }));
});

it("ohne Skill führt „+“ dorthin, wo man einen anlegt; wer nur lesen darf, bekommt kein „+“", async () => {
  put();
  show();
  await vi.waitFor(() => expect(entry("skills")?.label).toBe("Create a skill…"));
  await say("menu", "skills");
  expect(onNavigate).toHaveBeenCalledWith({ name: "team", tab: "skills" });
  state = { ...state, status: { state: "readonly" } };
  flushSync(() => tell());
  await vi.waitFor(() => expect(sent!.menu).toBeUndefined());
});
