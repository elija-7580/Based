// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Die erste Aufgabe an einen Agenten geben (#1048), mit echtem Store und ohne Modell: geprüft ist der Ablauf, nicht die
// Antwort eines Agenten.
import { AgentStore, delegateTask, MAIN_AGENT_ID, NO_MODEL_RESULT } from "@based/brain";
import { ensureWorkspaceTasks, MemoryPersistence, rowsOf, trashPages, WorkspaceStore } from "@based/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import { goalOrder, startGoal } from "../worker/firstGoals.js";
import { GoalAgentBody } from "./GoalAgentBody.js";

const model = vi.hoisted(() => ({ missing: false, ready: true }));
vi.mock("./runtime.js", () => {
  const rt = { subscribe: () => () => undefined, getState: () => model, stopRun: async () => undefined };
  return { tasksRuntime: () => rt, runsHere: () => model.ready };
});
vi.mock("../components/ModelState.js", () => ({
  useModelMissing: () => model.missing,
  useStillNoModel: (failed: boolean) => failed && model.missing,
  ModelSetupButton: ({ onSetup }: { onSetup: () => void }) => <button onClick={onSetup}>Set up a model</button>,
  ModelState: () => (model.missing ? <p>No model is set up yet.</p> : null),
}));
vi.mock("../shell/pageUndo.js", () => ({ offerUndo: vi.fn() }));

type Query = { op: string; id: string; rowID: string; to: { agentID: string }; text: string; attempt?: number };

/** Ein Arbeitsbereich mit der ersten Aufgabe; `refuse` lässt das Zuweisen scheitern. */
function open() {
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const answer = startGoal(store, "day");
  if (!("page" in answer)) throw new Error("asked about the Trash");
  const rowID = rowsOf(store, ensureWorkspaceTasks(store)!.databaseID)[0]!.id;
  const listeners = new Set<() => void>();
  let state = { ready: true, agents: agents.snapshot() };
  const refresh = () => { state = { ...state, agents: agents.snapshot() }; listeners.forEach((fn) => fn()); };
  const control = { refuse: "" };
  const client = {
    getState: () => state,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); },
    agents: async (q: Query) => {
      if (control.refuse) throw new Error(control.refuse);
      const result = q.op === "delegate" ? delegateTask(store, agents, { to: q.to, text: q.text, rowID: q.rowID })
        : q.op === "retryRun" ? agents.restartRun(q.id, q.attempt) : undefined;
      refresh();
      return result;
    },
  } as unknown as StoreClient;
  const runs = () => agents.runs().filter((r) => r.data.taskRowID === rowID);
  const update = (patch: Parameters<AgentStore["updateRun"]>[1]) => { agents.updateRun(runs()[0]!.id, patch); refresh(); };
  return { store, client, control, rowID, pageID: answer.page, runs, update };
}

let ui: ReturnType<typeof mount> | undefined;
const show = (t: ReturnType<typeof open>) => {
  ui = mount(<GoalAgentBody client={t.client} rowID={t.rowID} order={goalOrder(t.store, t.rowID)!} readOrder={async () => goalOrder(t.store, t.rowID)} />);
  return ui;
};
const brief = () => document.querySelector("[data-testid=goal-agent-brief]")?.textContent;
const review = async () => { ui!.press("Review the text…"); await settle(); };
const assign = async () => { await review(); ui!.press("Assign"); await settle(); };

beforeEach(() => {
  Object.assign(model, { missing: false, ready: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
});
afterEach(() => { ui?.unmount(); ui = undefined; vi.unstubAllGlobals(); });

it("zeigt erst den ganzen Text; ansehen und „Not now“ senden nichts", async () => {
  const t = open();
  show(t);
  await review();
  expect(brief()).toBe(goalOrder(t.store, t.rowID)!.brief);
  expect(ui!.text()).toContain("Nothing has been sent yet.");
  ui!.press("Not now");
  await settle();
  expect(t.runs()).toHaveLength(0);
  expect(brief()).toBeUndefined();
});

it("„Assign“ startet genau einen Lauf, auch bei doppeltem Klick, mit der gezeigten Anweisung", async () => {
  const t = open(), { note } = goalOrder(t.store, t.rowID)!;
  show(t);
  await review();
  const button = ui!.button("Assign")!;
  button.click();
  button.click();
  await settle();
  expect(t.runs()).toHaveLength(1);
  expect(t.runs()[0]!.data.instructions).toContain(note);
  expect(ui!.text()).toContain("Assigned. Waiting to start.");
  expect(ui!.button("Review the text…")).toBeUndefined();
});

it("hat ein zweites Fenster schon zugewiesen, bleibt es bei dessen Lauf", async () => {
  const t = open();
  show(t);
  await review();
  const other = delegateTask(t.store, new AgentStore(t.store), { to: { agentID: MAIN_AGENT_ID }, text: goalOrder(t.store, t.rowID)!.note, rowID: t.rowID });
  expect(other.status).toBe("assigned");
  // Der Text nennt jetzt, wer zuständig ist: erst noch einmal zeigen, dann entscheidet der Store.
  ui!.press("Assign");
  await settle();
  if (ui!.button("Assign")) { ui!.press("Assign"); await settle(); }
  expect(t.runs()).toHaveLength(1);
  // Kein Warten auf einen Lauf, der nie kommt: es gilt der Stand des vorhandenen.
  t.update({ status: "running" });
  await settle();
  expect(ui!.text()).toContain("is working on this task.");
});

it("geänderter Text wird erst gezeigt, nicht gesendet", async () => {
  const t = open();
  show(t);
  await review();
  const before = brief();
  t.store.transact("Rename", (tx) => tx.update(t.rowID, (b) => { b.text = "Call the printer"; }));
  ui!.press("Assign");
  await settle();
  expect(t.runs()).toHaveLength(0);
  expect(ui!.text()).toContain("This is the new text.");
  expect(brief()).not.toBe(before);
  expect(brief()).toContain("Call the printer");
  ui!.press("Assign");
  await settle();
  expect(t.runs()).toHaveLength(1);
});

it("liegt die Beispielseite im Papierkorb, geht nichts los, und der Grund steht da", async () => {
  const t = open();
  show(t);
  await review();
  trashPages(t.store, [t.pageID]);
  ui!.press("Assign");
  await settle();
  expect(t.runs()).toHaveLength(0);
  expect(document.querySelector("[role=alert]")?.textContent).toBe("The example page is in the Trash. Restore it first.");
});

it("scheitert das Zuweisen, bleiben Dialog und Text stehen, und es geht noch einmal", async () => {
  const t = open();
  show(t);
  t.control.refuse = "offline";
  await assign();
  expect(document.querySelector("[role=alert]")?.textContent).toBe("offline");
  expect(brief()).toBeDefined();
  t.control.refuse = "";
  ui!.press("Assign");
  await settle();
  expect(t.runs()).toHaveLength(1);
});

it("ohne Modell lässt sich der Text lesen, aber nicht zuweisen", async () => {
  Object.assign(model, { missing: true, ready: false });
  const t = open();
  show(t);
  await review();
  expect(ui!.text()).toContain("No model is set up yet.");
  expect(ui!.button("Assign")?.disabled || ui!.button("Assign")?.getAttribute("aria-disabled") === "true").toBe(true);
  ui!.button("Assign")!.click();
  await settle();
  expect(t.runs()).toHaveLength(0);
});

it("nach einem Fehler versucht „Try again“ denselben Lauf, kein zweiter entsteht", async () => {
  const t = open();
  show(t);
  await assign();
  t.update({ status: "failed", result: "The model did not answer." });
  await settle();
  expect(ui!.text()).toContain("could not finish. The task is still open.");
  ui!.press("Try again");
  await settle();
  expect(t.runs()).toHaveLength(1);
  expect(t.runs()[0]!.data.status).toBe("queued");
});

it("fehlte nur das Modell, kommt zuerst die Einrichtung", async () => {
  const t = open();
  show(t);
  await assign();
  model.missing = true;
  t.update({ status: "failed", result: NO_MODEL_RESULT });
  await settle();
  expect(ui!.button("Try again")).toBeUndefined();
  expect(ui!.button("Set up a model")).toBeDefined();
});

it("nach dem Abbrechen steht das Angebot wieder da, mit Vorschau", async () => {
  const t = open();
  show(t);
  await assign();
  t.update({ status: "cancelled" });
  await settle();
  expect(ui!.text()).toContain("The last run was stopped.");
  await assign();
  expect(t.runs().filter((r) => r.data.status === "queued")).toHaveLength(1);
});

it("eine fertige Antwort wird an der Aufgabe geprüft; abgehakt wird nichts", async () => {
  const t = open();
  show(t);
  await assign();
  t.update({ status: "done", result: "Source: Plan\nNo access: mail\nNext step: call" });
  await settle();
  expect(ui!.text()).toContain("then mark the task done yourself.");
  t.update({ status: "done", result: "Done!" });
  await settle();
  expect(ui!.text()).toContain("left out its source");
  expect(ui!.button("Open run")).toBeDefined();
});
