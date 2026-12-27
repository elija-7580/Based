// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Rückfragen, Entwürfe und Ziele gelten dem, wofür sie gestellt wurden: Pläne (abbrechen, löschen), Aufgaben zuweisen
// (Text je Empfänger) und die Zielseite einer Mail-Routine.
import { useLayoutEffect, type ReactElement } from "react";
import { MAIL_EVENT, type AgentSnapshot } from "@based/brain";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoreClient } from "../worker/client.js";

const stopped = vi.hoisted(() => vi.fn());
const undoable = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../tasks/runtime.js", () => ({ tasksRuntime: () => ({ agents: { cancel: stopped }, stopRun: async (id: string) => { stopped(id); } }) }));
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
  sessionStorage.clear(); // Angefangenes bleibt im Tab liegen, auch von Test zu Test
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

const twoAgents = { ...snapshot([]), agents: [{ id: "a", name: "Ada", data: { role: "Writer" } }, { id: "b", name: "Ben", data: { role: "Editor" } }] } as unknown as AgentSnapshot;
const options = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio], [role=option]")];
const chooseRecipient = async (name: string) => {
  flushSync(() => host.querySelector<HTMLElement>("[data-testid=team-assign-to] button, button[data-testid=team-assign-to]")!.click());
  await vi.waitFor(() => expect(options().length).toBeGreaterThan(1));
  flushSync(() => options().find((o) => o.textContent?.includes(name))!.click());
};
const write = (el: HTMLTextAreaElement, value: string) => flushSync(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});

it("Aufgabe zuweisen: Umstellen von Hand und Abschicken löschen keinen anderen angefangenen Text", async () => {
  const show = (to: "auto" | { agentID: string }) => render(<TaskAssignment client={client} snap={twoAgents} requested={{ to }} onAssigned={() => {}} ready readOnly={false} onNavigate={() => {}} />);
  const area = () => host.querySelector("textarea")!;
  show("auto");
  write(area(), "For anyone");
  show({ agentID: "a" });
  await vi.waitFor(() => expect(area().value).toBe(""));
  write(area(), "Older, for Ada");
  show({ agentID: "b" });
  await vi.waitFor(() => expect(area().value).toBe(""));
  write(area(), "Newer");
  await chooseRecipient("Ada");
  expect(area().value).toBe("Newer");
  show({ agentID: "b" });
  await vi.waitFor(() => expect(area().value).toBe(""));
  show({ agentID: "a" });
  await vi.waitFor(() => expect(area().value).toBe("Newer"));
  agentsOp.mockResolvedValueOnce({ status: "created", rowID: "row", run: { ...run("x"), data: { ...run("x").data, title: "Newer" } } });
  press("Assign task");
  await vi.waitFor(() => expect(agentsOp).toHaveBeenCalledWith(expect.objectContaining({ op: "delegate", text: "Newer" })));
  await settle();
  show({ agentID: "a" });
  await vi.waitFor(() => expect(area().value).toBe("Older, for Ada"));
  show("auto");
  await vi.waitFor(() => expect(area().value).toBe("For anyone"));
});

it("Aufgabe zuweisen: wechselt der Empfänger, während abgeschickt wird, bleibt dessen Text stehen", async () => {
  const show = (id: string) => render(<TaskAssignment client={client} snap={twoAgents} requested={{ to: { agentID: id } }} onAssigned={() => {}} ready readOnly={false} onNavigate={() => {}} />);
  const area = () => host.querySelector("textarea")!;
  show("b");
  write(area(), "For Ben");
  show("a");
  await vi.waitFor(() => expect(area().value).toBe(""));
  write(area(), "For Ada");
  let done: (r: unknown) => void = () => undefined;
  agentsOp.mockReturnValueOnce(new Promise((r) => { done = r; }));
  press("Assign task");
  show("b");
  await vi.waitFor(() => expect(area().value).toBe("For Ben"));
  done({ status: "created", rowID: "row", run: { ...run("x"), data: { ...run("x").data, title: "For Ada" } } });
  await settle();
  expect(area().value).toBe("For Ben");
  show("a");
  await vi.waitFor(() => expect(area().value).toBe(""));
});

it("Aufgabe zuweisen: nach Wahl von Hand gehört der Text dem neuen Empfänger", async () => {
  const snap = twoAgents;
  const show = (requested: { to: { agentID: string } }) => render(<TaskAssignment client={client} snap={snap} requested={requested} onAssigned={() => {}} ready readOnly={false} onNavigate={() => {}} />);
  const area = () => host.querySelector("textarea")!;
  show({ to: { agentID: "a" } });
  await settle();
  await chooseRecipient("Ben");
  write(area(), "Only for Ben");
  show({ to: { agentID: "a" } });
  await vi.waitFor(() => expect(area().value).toBe(""));
  show({ to: { agentID: "b" } });
  await vi.waitFor(() => expect(area().value).toBe("Only for Ben"));
});

// CI, WebKit unter Last (26.12.2026): Das Feld stand schon da, dann leerte der nachlaufende Schritt das eben Getippte.
it("Aufgabe zuweisen: was gleich nach dem Öffnen getippt wird, bleibt stehen", async () => {
  const Opened = ({ requested }: { requested?: { to: "auto" } }) => {
    useLayoutEffect(() => {
      if (!requested) return;
      const area = host.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Typed at once");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    }, [requested]);
    return <TaskAssignment client={client} snap={twoAgents} requested={requested} onAssigned={() => {}} ready readOnly={false} onNavigate={() => {}} />;
  };
  render(<Opened />);
  await settle();
  root.render(<Opened requested={{ to: "auto" }} />);
  await settle();
  expect(host.querySelector("textarea")!.value).toBe("Typed at once");
});

it("Mail-Triage: eine schon gewählte Zielseite bleibt zu sehen und lässt sich abwählen", () => {
  const schedule = (targetPageID?: string) => ({ id: "s", name: "Triage", createdAt: 0, updatedAt: 0, data: { v: 1, when: "", enabled: true, prompt: "[mail:triage] Sort it.", trigger: { kind: "event", event: MAIL_EVENT }, ...(targetPageID ? { targetPageID } : {}) } });
  const show = (target?: string) => render(<RoutineEditor key={target ?? "none"} client={client} snap={{ ...snapshot([]), schedules: [schedule(target)] } as unknown as AgentSnapshot} id="s" onClose={() => {}} onNavigate={() => {}} />);
  show("page");
  expect(host.querySelector("[data-testid=routine-result-page]")?.textContent).toContain("Private results");
  show();
  expect(host.querySelector("[data-testid=routine-result-page]")).toBeNull();
});
