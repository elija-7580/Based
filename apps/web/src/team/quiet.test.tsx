// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Ruhige Agenten-Ansichten: Der Normalzustand schweigt, eine Abweichung steht weiter da (elements.md, Punkt 15).
import type { ReactNode } from "react";
import type { AgentSnapshot } from "@based/brain";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import type { RuntimeRow } from "./runtimes.js";

const phone = vi.hoisted(() => ({ on: false }));
vi.mock("../phone/usePhoneLayout.js", async (load) => ({ ...(await load<object>()), useIsPhone: () => phone.on }));
vi.mock("../tasks/runtime.js", () => ({ runsHere: () => true, tasksRuntime: () => ({ agents: { cancel: () => {} } }) }));
vi.mock("../coding/HostAgents.js", () => ({ HostRuntimes: () => null }));
vi.mock("../coding/Accounts.js", () => ({ AccountList: () => null }));
const { PlansView } = await import("./PlansView.js");
const { NewPlanForm } = await import("./PlanForms.js");
const { RoutinesView } = await import("./RoutinesView.js");
const { analyticsMetrics } = await import("./analytics.js");
const { RuntimesView } = await import("./RuntimesView.js");

const client = { subscribe: () => () => {}, getState: () => ({ outline: { nodes: {} }, titles: new Map() }), agents: async () => undefined } as unknown as StoreClient;
const rec = (id: string, name: string, data: object) => ({ id, name, createdAt: 1, updatedAt: 1, data: { v: 1, ...data } });
const snap = (over: object = {}) => ({ plans: [], runs: [], agents: [], squads: [], projects: [], schedules: [], tasks: [], devices: [], main: {}, ...over }) as unknown as AgentSnapshot;
const text = () => document.body.textContent ?? "";

let view: ReturnType<typeof mountView>;
const mount = (node: ReactNode) => { view = mountView(node); return view; };
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = () => {};
});
afterEach(() => { phone.on = false; view?.close(); vi.unstubAllGlobals(); });

it("Routinen: kein einleitender Satz; der letzte Lauf steht kurz da, ein Fehler beim Namen", () => {
  const routine = rec("s", "Morning", { enabled: true, when: "daily 07:00", prompt: "Do it", by: "user" });
  const run = (status: string) => rec("r", "Morning", { kind: "schedule", scheduleID: "s", status, title: "Morning", startedAt: Date.now() / 1000 - 978_307_200, usage: { inputTokens: 0, outputTokens: 0 } });
  mount(<RoutinesView client={client} snap={snap({ schedules: [routine], runs: [run("done")] })} onEdit={() => {}} readOnly={false} />);
  expect(text()).not.toMatch(/on a schedule, or when something happens|Last run:|· next /);
  expect(document.querySelector(".routine-last")?.getAttribute("title")).toMatch(/^Last run: done/);
  view.render(<RoutinesView client={client} snap={snap({ schedules: [routine], runs: [run("failed")] })} onEdit={() => {}} readOnly={false} />);
  expect(document.querySelector(".routine-last")?.textContent).toMatch(/^Failed/);
});

it.each([false, true])("Routinen: Auslöser stehen überall als Satz, am Telefon in jeder Zeile unter dem Namen (%s)", (onPhone) => {
  phone.on = onPhone;
  const routine = (id: string, when: string) => rec(id, "Routine " + id, { enabled: true, when, prompt: "Do it", by: "user" });
  const onEdit = vi.fn();
  mount(<RoutinesView client={client} snap={snap({ schedules: [routine("a", "weekly fri 16:00"), routine("b", "every 2d 08:00"), routine("c", "weekdays 08:00")] })} onEdit={onEdit} readOnly={false} />);
  expect(text()).not.toMatch(/\b(daily|weekdays|weekly|monthly|every \d+d) /);
  for (const phrase of ["Fridays at 16:00", "Every 2 days at 08:00", "Weekdays at 08:00", "Daily at 07:00"]) expect(text()).toContain(phrase);
  const rows = [...document.querySelectorAll(".based-row")];
  expect(rows.length).toBeGreaterThan(3);
  expect(rows.every((r) => (r.getAttribute("data-lines") === "2") === onPhone)).toBe(true);
  // Jede Aktion bleibt: am Telefon im Menü der Zeile
  const names = [...document.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
  expect(names.filter((n) => onPhone ? n.startsWith("Actions for Routine") : /^Run Routine . now$/.test(n))).toHaveLength(3);
});

it("Analytics bietet nur Größen mit Werten an, die gewählte bleibt", () => {
  const ids = (a: Parameters<typeof analyticsMetrics>[0], chosen: Parameters<typeof analyticsMetrics>[1]) => analyticsMetrics(a, chosen).map((m) => m.id);
  expect(ids({ costEUR: 0, tokens: 0, runMs: 5 }, "runs")).toEqual(["runs", "time"]);
  expect(ids({ costEUR: 0, tokens: 0, runMs: 0 }, "cost")).toEqual(["runs", "cost"]);
  expect(ids({ costEUR: 1, tokens: 1, runMs: 1 }, "runs")).toEqual(["runs", "cost", "tokens", "time"]);
});

it("Runtimes: „Ready“ und „No agent uses it“ bleiben weg, was fehlt, hat seinen Knopf", () => {
  const row = (over: Partial<RuntimeRow>): RuntimeRow => ({ kind: "anthropic", name: "Claude", hint: "", where: "Your API key", state: "ready", models: [], agents: [], runs: 0, failed: 0, ...over });
  const onSetup = vi.fn();
  mount(<RuntimesView rows={[row({})]} now={1} onSetup={onSetup} />);
  expect(text()).not.toMatch(/Ready|No agent uses it|0 runs/);
  view.render(<RuntimesView rows={[row({ state: "setup" as RuntimeRow["state"], agents: ["Ada"], runs: 2, failed: 1 })]} now={1} onSetup={onSetup} />);
  expect(text()).toContain("Ada · 2 runs in 7 days, 1 failed");
  view.press("Set up");
  view.render(<RuntimesView rows={[]} now={1} onSetup={onSetup} />);
  view.press("Set up a model");
  expect(onSetup).toHaveBeenCalledTimes(2);
});

it("Pläne: leer ein Satz und ein Knopf; das Formular nennt die Budgetregel erst bei einem Betrag", () => {
  mount(<PlansView client={client} snap={snap()} titles={new Map()} onNavigate={() => {}} onNewPlan={() => {}} />);
  expect(text()).not.toMatch(/create_plan|Ask the main agent/);
  expect(view.maybeButton(/^New plan/)).toBeTruthy();
  view.render(<NewPlanForm client={client} snap={snap()} onClose={() => {}} onCreated={() => {}} />);
  expect(text()).not.toMatch(/A draft from a template|low model/);
  view.type("Budget", "5");
  expect(text()).toContain("stop at 100 %");
});
