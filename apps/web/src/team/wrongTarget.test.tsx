// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Rückfragen, Entwürfe und Ziele gelten dem, wofür sie gestellt wurden: Pläne (abbrechen, löschen), Aufgaben zuweisen
// (Text je Empfänger) und die Zielseite einer Mail-Routine.
import type { ReactElement } from "react";
import { MAIL_EVENT, type AgentSnapshot } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";

const stopped = vi.hoisted(() => vi.fn());
const undoable = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../tasks/runtime.js", () => ({ tasksRuntime: () => ({ agents: { cancel: stopped } }) }));
vi.mock("../shell/pageUndo.js", () => ({ runUndoable: undoable }));
vi.mock("../components/ModelState.js", () => ({ ModelState: () => null }));
vi.mock("../chat/AiSettingsSection.js", () => ({ AiSettingsSection: () => null }));
vi.mock("./DevicePicker.js", () => ({ DevicePicker: () => null }));
const { PlansView } = await import("./PlansView.js");
const { TaskAssignment } = await import("./TaskAssignment.js");
const { RoutineEditor } = await import("./RoutineEditor.js");

const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
const scroll = HTMLElement.prototype.scrollIntoView;
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  HTMLElement.prototype.scrollIntoView = () => {};
  stopped.mockClear();
  undoable.mockClear();
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
  Object.assign(proto, { showModal, close });
  HTMLElement.prototype.scrollIntoView = scroll;
  vi.unstubAllGlobals();
});
const render = (el: ReactElement) => flushSync(() => root.render(el));
const settle = () => new Promise((r) => setTimeout(r, 10));
const asked = (text: string) => [...document.querySelectorAll("dialog")].find((d) => d.open && d.textContent?.includes(text));
const press = (label: string, inside: ParentNode = host) => flushSync(() => [...inside.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(label))!.click());
const state = { outline: { nodes: { page: { kind: "page" } } }, titles: new Map([["page", "Private results"]]), agents: undefined };
const agentsOp = vi.fn(async (_: { op: string }) => undefined as unknown);
const client = { subscribe: () => () => {}, getState: () => state, agents: agentsOp } as unknown as StoreClient;

const plan = (id: string, status: "draft" | "started", createdAt: number) => ({ id, name: "Plan " + id, createdAt, updatedAt: createdAt,
  data: { v: 1, status, createdAt, nodes: [{ id: "n", title: "Step", ...(status === "started" ? { runID: "run-" + id } : {}) }] } });
const run = (id: string) => ({ id: "run-" + id, name: "Step", createdAt: 0, updatedAt: 0, data: { v: 1, status: "running", planID: id } });
const snapshot = (plans: object[], runs: object[] = []) => ({ plans, runs, agents: [], squads: [], projects: [], schedules: [], tasks: [] }) as unknown as AgentSnapshot;
const plans = (snap: AgentSnapshot) => render(<PlansView client={client} snap={snap} titles={new Map()} onNavigate={() => {}} onNewPlan={() => {}} />);

it("Plan löschen: verschwindet er vor der Bestätigung, trifft es nicht den nächsten", async () => {
  plans(snapshot([plan("A", "draft", 2), plan("B", "draft", 1)]));
  await settle();
  press("Delete plan");
  await vi.waitFor(() => expect(asked("Delete Plan A?")).toBeTruthy());
  const button = [...asked("Delete Plan A?")!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Delete plan")!;
  plans(snapshot([plan("B", "draft", 1)]));
  flushSync(() => button.click());
  await settle();
  expect(undoable).not.toHaveBeenCalled();
  expect(asked("Delete Plan B?")).toBeUndefined();
});

it("Plan löschen: rutscht ein neuer darüber, gilt die Bestätigung weiter dem gefragten", async () => {
  plans(snapshot([plan("A", "draft", 2), plan("B", "draft", 1)]));
  await settle();
  press("Delete plan");
  await vi.waitFor(() => expect(asked("Delete Plan A?")).toBeTruthy());
  plans(snapshot([plan("C", "draft", 3), plan("A", "draft", 2), plan("B", "draft", 1)]));
  press("Delete plan", asked("Delete Plan A?")!);
  await vi.waitFor(() => expect(undoable).toHaveBeenCalledWith(client, { op: "agents", q: { op: "deletePlan", id: "A" } }, "Deleted Plan A"));
});

it("Plan abbrechen: ist der gefragte weg, läuft der andere weiter", async () => {
  agentsOp.mockClear();
  plans(snapshot([plan("A", "started", 2), plan("B", "started", 1)], [run("A"), run("B")]));
  await settle();
  press("Cancel plan");
  await vi.waitFor(() => expect(asked("Cancel Plan A?")).toBeTruthy());
  const button = [...asked("Cancel Plan A?")!.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancel plan")!;
  plans(snapshot([plan("B", "started", 1)], [run("B")]));
  flushSync(() => button.click());
  await settle();
  expect(stopped).not.toHaveBeenCalled();
  expect(agentsOp).not.toHaveBeenCalledWith(expect.objectContaining({ op: "cancelPlan" }));
});

it("Aufgabe zuweisen: nach Wahl von Hand gehört der Text dem neuen Empfänger", async () => {
  const snap = { ...snapshot([]), agents: [{ id: "a", name: "Ada", data: { role: "Writer" } }, { id: "b", name: "Ben", data: { role: "Editor" } }] } as unknown as AgentSnapshot;
  const show = (requested: { to: { agentID: string } }) => render(<TaskAssignment client={client} snap={snap} requested={requested} onAssigned={() => {}} ready readOnly={false} onNavigate={() => {}} />);
  const area = () => host.querySelector("textarea")!;
  show({ to: { agentID: "a" } });
  await settle();
  flushSync(() => host.querySelector<HTMLElement>("[data-testid=team-assign-to] button, button[data-testid=team-assign-to]")!.click());
  await vi.waitFor(() => expect(document.querySelectorAll("[role=menuitem], [role=menuitemradio], [role=option]").length).toBeGreaterThan(1));
  flushSync(() => [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=option]")].find((o) => o.textContent?.includes("Ben"))!.click());
  flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area(), "Only for Ben");
    area().dispatchEvent(new Event("input", { bubbles: true }));
  });
  show({ to: { agentID: "a" } });
  await vi.waitFor(() => expect(area().value).toBe(""));
  show({ to: { agentID: "b" } });
  await vi.waitFor(() => expect(area().value).toBe("Only for Ben"));
});

it("Mail-Triage: eine schon gewählte Zielseite bleibt zu sehen und lässt sich abwählen", () => {
  const schedule = (targetPageID?: string) => ({ id: "s", name: "Triage", createdAt: 0, updatedAt: 0, data: { v: 1, when: "", enabled: true, prompt: "[mail:triage] Sort it.", trigger: { kind: "event", event: MAIL_EVENT }, ...(targetPageID ? { targetPageID } : {}) } });
  const show = (target?: string) => render(<RoutineEditor key={target ?? "none"} client={client} snap={{ ...snapshot([]), schedules: [schedule(target)] } as unknown as AgentSnapshot} id="s" onClose={() => {}} onNavigate={() => {}} />);
  show("page");
  expect(host.querySelector("[data-testid=routine-result-page]")?.textContent).toContain("Private results");
  show();
  expect(host.querySelector("[data-testid=routine-result-page]")).toBeNull();
});
