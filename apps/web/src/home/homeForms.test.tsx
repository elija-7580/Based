// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Astras Durchsicht von Home und Projekten (E1): Getipptes bleibt, späte Antworten treffen nur ihr eigenes Formular.
import type { AgentSnapshot, StoredChatEvent } from "@based/brain";
import type { RunLanes } from "@based/brain/home";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShellState, StoreClient } from "../worker/client.js";
import { AgentDetailScreen } from "./AgentDetail.js";
import { useDeleteProject, type DeleteProject } from "./deleteProject.js";
import { useRunEvents } from "./hooks.js";
import { Projects } from "./Projects.js";
import { ProjectRoadmap } from "./ProjectRoadmap.js";
import { RunLanesView } from "./RunLanes.js";
import { WorkStage } from "./WorkStage.js";

vi.mock("../tasks/runtime.js", () => {
  const ui = { ready: true, approvals: [], active: [] };
  return { runsHere: () => true, tasksRuntime: () => ({ getState: () => ui, subscribe: () => () => undefined, agents: {} }) };
});
const chat = vi.hoisted(() => ({ open: vi.fn(async () => {}) }));
vi.mock("../components/Connected.js", () => ({ Connected: () => null }));
vi.mock("./RunResultPage.js", () => ({ RunResultPage: () => null }));
vi.mock("../chat/runtime.js", () => ({ chatController: () => chat, openChatPanel: () => {} }));

let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  host = document.createElement("main");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const show = (node: ReactNode) => act(async () => root.render(node));
const later = <T,>() => { let done!: (v: T) => void, fail!: (e: unknown) => void; const p = new Promise<T>((a, b) => { done = a; fail = b; }); return { p, done, fail }; };
const field = (label: string) => [...host.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))!.control as HTMLInputElement;
const type = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(name))!;
const click = (name: string) => act(async () => { button(name).click(); });

it("E1-003: „New project“ behält Name und Ziel, wenn das erste Projekt per Abgleich dazukommt", async () => {
  const snap = (projects: unknown[]) => ({ projects, runs: [], tasks: [], agents: [], main: {} }) as unknown as AgentSnapshot;
  const at = Date.now();
  const stage = (s: AgentSnapshot) => <WorkStage client={{} as StoreClient} snap={s} now={at} writable view="overview" focus="" onFocus={() => {}} onNavigate={() => {}} onStep={() => {}} />;
  await show(stage(snap([])));
  await click("New project");
  await type(field("Name"), "Pilot");
  await type(field("Goal"), "Testfahrt");
  await show(stage(snap([{ id: "p", name: "Launch", updatedAt: 1, data: { status: "active" } }])));
  expect([field("Name").value, field("Goal").value]).toEqual(["Pilot", "Testfahrt"]);
  await show(stage(snap([])));
  expect(field("Name").value).toBe("Pilot");
});

it("E1-009: nur die Vorschau zur letzten Wahl öffnet die Rückfrage", async () => {
  const a = later<unknown>(), b = later<unknown>();
  const client = { agents: (q: { id: string }) => (q.id === "a" ? a.p : b.p), showNotice: vi.fn() } as unknown as StoreClient;
  let del!: DeleteProject;
  const Probe = () => { del = useDeleteProject(client); return <>{del.confirm}</>; };
  await show(<Probe />);
  await act(async () => { del.ask({ id: "a", name: "Alpha" }); del.ask({ id: "b", name: "Beta" }); });
  await act(async () => b.done({ name: "Beta", lines: [] }));
  expect(document.body.textContent).toContain("“Beta”");
  await click("Cancel");
  await act(async () => a.done({ name: "Alpha", lines: [] }));
  expect(document.body.textContent).not.toContain("“Alpha”");
});

it("E1-034: ein Balken zeigt auch einen ausgefilterten Schritt", async () => {
  const step = (id: string) => ({ id, label: id, detail: "", kind: "tool" });
  const lanes = { timed: true, startMs: 0, endMs: 10, totals: { modelMs: 0, toolMs: 5, calls: 5, failed: 0 }, bars: [{ lane: "tool", label: "Schreiben", startMs: 1, endMs: 2, stepID: "Schreiben" }], steps: ["Lesen", "Suchen", "Schreiben", "Ordnen", "Fertig"].map(step) } as unknown as RunLanes;
  await show(<RunLanesView lanes={lanes} />);
  await type(field("Filter steps"), "Lesen");
  expect(document.getElementById("step-Schreiben")).toBeNull();
  await act(async () => host.querySelector<HTMLElement>(".run-lane-bar")!.click());
  expect(document.activeElement?.id).toBe("step-Schreiben");
});

it("E1-038: ein anderer Lauf zeigt nie die Schritte des vorigen", async () => {
  const events = [{ type: "text", text: "A" }] as StoredChatEvent[];
  const client = { chatLoad: async (id: string) => { if (id !== "a") throw new Error("offline"); return { events }; } } as unknown as StoreClient;
  const seen: number[] = [];
  const Probe = ({ id }: { id?: string }) => { seen.push(useRunEvents(client, id, true).length); return null; };
  await show(<Probe id="a" />);
  expect(seen.at(-1)).toBe(1);
  seen.length = 0;
  await show(<Probe id="b" />);
  await show(<Probe />);
  expect(new Set(seen)).toEqual(new Set([0]));
});

const mile = (id: string, name: string, day: string) => ({ id, name, day, state: "onTrack", total: 0, done: 0, tasks: [] });
const road = { milestones: [mile("a", "Alpha", "2027-01-10"), mile("b", "Beta", "2027-02-10")], later: { total: 0, tasks: [] }, undated: { total: 0, tasks: [] } };
const roadmap = (client: StoreClient) => <ProjectRoadmap client={client} projectID="p" projectName="P" writable refresh={0} hasTasks={false} onOpenTask={() => {}} />;

it("E1-010, E1-002: „Rename“ sendet nur den Namen, und die späte Antwort schließt nur das eigene Formular", async () => {
  const save = later<unknown>();
  const agents = vi.fn((q: { op: string }) => (q.op === "projectRoadmap" ? Promise.resolve(road) : save.p));
  await show(roadmap({ agents } as unknown as StoreClient));
  await click("More for Alpha");
  await click("Rename…");
  await type(field("Name"), "Start");
  await click("Save");
  expect(agents).toHaveBeenLastCalledWith(expect.objectContaining({ op: "updateMilestone", milestoneID: "a", patch: { name: "Start" } }));
  // Während A noch speichert, wartet B; danach steht B offen und A hat es nicht geschlossen.
  await click("Add milestone");
  expect(host.querySelectorAll("[data-testid=milestone-form]")).toHaveLength(1);
  expect(field("Name").value).toBe("Start");
  await act(async () => save.done(true));
  expect(host.querySelector("[data-testid=milestone-form]")?.textContent).toContain("Add milestone");
  expect(field("Name").value).toBe("");
});

it("E1-029: lassen sich die Meilensteine nicht lesen, steht das da, mit „Try again“", async () => {
  let ok = false;
  await show(roadmap({ agents: async () => { if (!ok) throw new Error("busy"); return road; } } as unknown as StoreClient));
  expect(host.textContent).toContain("Could not load the milestones");
  ok = true;
  await click("Try again");
  expect(host.textContent).toContain("Alpha");
});

const shell = (agents: object, status = "local") => ({ ready: true, titles: new Map(), outline: undefined, status: { state: status }, agents: { projects: [], runs: [], tasks: [], agents: [], schedules: [], squads: [], plans: [], main: { permissions: { rules: "" } }, ...agents } }) as unknown as ShellState;
const store = (agents: (q: { op: string }) => Promise<unknown>, more = {}) => ({ agents, subscribe: () => () => undefined, getState: () => shell({}), showNotice() {}, ...more }) as unknown as StoreClient;

it("E1-001: „Edit project“ behält Getipptes, wenn das Schreiben kurz gesperrt ist", async () => {
  const project = { id: "p", name: "Launch", updatedAt: 1, createdAt: 1, data: { status: "active", goal: "Ship" } };
  const client = store(async () => ({}));
  const view = (status: string) => <Projects client={client} state={shell({ projects: [project] }, status)} onNavigate={() => {}} />;
  await show(view("local"));
  await click("More for Launch");
  await click("Edit project…");
  await type(field("Goal"), "Alpha");
  await show(view("readonly"));
  await show(view("local"));
  expect(field("Goal").value).toBe("Alpha");
});

const at = Date.now() / 1000 - 978_307_200;
const run = { id: "r", name: "Run", createdAt: at, updatedAt: at, data: { v: 1, kind: "subagent", status: "done", agentID: "a", title: "Run", taskID: "t", startedAt: at - 60, endedAt: at, costEUR: 0, usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, result: "Fine" } };
const task = { id: "t", title: "Ask", createdAt: at, updatedAt: at, data: { v: 1, state: "done", input: "Ask", source: "composer", createdAt: at, updatedAt: at, runID: "r" } };

it("E1-004: die Antwort auf die Nachfrage lässt stehen, was seither getippt wurde", async () => {
  const sent = later<unknown>(), go = vi.fn();
  await show(<AgentDetailScreen client={store((q) => (q.op === "followUp" ? sent.p : Promise.resolve([])))} state={shell({ runs: [run] })} runID="r" onNavigate={go} onOpenPage={() => {}} />);
  await type(field("Next step"), "A");
  await click("Send follow-up");
  await type(field("Next step"), "B");
  await act(async () => sent.done({ id: "r2" }));
  expect(field("Next step").value).toBe("B");
  expect(go).not.toHaveBeenCalled();
  await click("Open follow-up");
  expect(go).toHaveBeenCalledWith({ name: "agent", id: "r2" });
});

it("E1-021: zweimal „Continue in chat“ legt eine Unterhaltung an", async () => {
  const made = later<{ id: string }>(), chatCreate = vi.fn(() => made.p), chatSave = vi.fn(async () => {});
  await show(<AgentDetailScreen client={store(async () => [], { chatCreate, chatSave })} state={shell({ runs: [run], tasks: [task] })} runID="r" onNavigate={() => {}} onOpenPage={() => {}} />);
  await click("Continue in chat");
  await click("Continue in chat");
  await act(async () => made.done({ id: "c" }));
  expect([chatCreate, chatSave, chat.open].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
});
