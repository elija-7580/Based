// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
// Der Weg zur ersten Aufgabe in der Wahl des Einstiegs (#1048): freiwillig, mit Rückweg, ohne doppelte Aktion.
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { firstDays } from "../home/firstDays.js";
import { firstRun } from "../shell/firstRun.js";
import { later, mount, settle } from "../shell/testDom.js";
import type { StoreClient } from "../worker/client.js";
import { FIRST_GOALS, type GoalAnswer } from "../worker/firstGoalList.js";
import { TRASHED_TITLE, TRASHED_WAYS } from "./trashedGoal.js";
import { Welcome } from "./Welcome.js";
import { goalOf, GOALS_WAY, goalsStep, trashedOf, trashedStep } from "./WelcomeGoals.js";

const beta = vi.hoisted(() => ({ tasks: true }));
vi.mock("../shell/beta.js", async (load) => {
  const real = await load<typeof import("../shell/beta.js")>();
  return { ...real, featureVisible: (f: Parameters<typeof real.featureVisible>[0]) => (f === "tasks" ? beta.tasks : real.featureVisible(f)) };
});

let ui: ReturnType<typeof mount> | undefined;
beforeEach(() => {
  beta.tasks = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
afterEach(() => { ui?.unmount(); ui = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const row = (title: string): HTMLButtonElement | undefined => [...document.querySelectorAll<HTMLButtonElement>(".welcome-choice")].find((b) => b.querySelector("strong")?.textContent === title);
const click = (el: HTMLElement | undefined): void => flushSync(() => el!.click());
const back = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === "Back");
const step = (): string | undefined => document.querySelector<HTMLElement>("[data-testid=tour-step]")?.dataset.step;

interface Started { ops: { op: string; goal?: string; trashed?: string }[]; opened: ReturnType<typeof vi.fn>; notice: ReturnType<typeof vi.fn>; done: ReturnType<typeof vi.fn> }

function start(answer: (trashed?: string) => Promise<GoalAnswer>): Started {
  const ops: Started["ops"] = [], opened = vi.fn(), notice = vi.fn(), done = vi.fn();
  vi.spyOn(firstRun, "done").mockImplementation(done);
  vi.spyOn(firstDays, "start").mockReturnValue(true);
  const client = { showNotice: notice, command: async (c: Started["ops"][number]) => { ops.push(c); return c.op === "startGoal" ? answer(c.trashed) : []; } } as unknown as StoreClient;
  ui = mount(<Welcome client={client} pending={{ page: "w", step: "start" }} onOpenPage={opened} onNavigate={() => undefined} onImport={() => undefined} />);
  return { ops, opened, notice, done };
}

it("führt in die gewählte Seite und beendet den Einstieg erst dann", async () => {
  const s = start(async () => ({ page: "page" }));
  expect(document.activeElement).toBe(row("Import from Notion"));
  click(row(GOALS_WAY.title));
  expect(step()).toBe("goal");
  expect(document.querySelectorAll(".welcome-choice")).toHaveLength(FIRST_GOALS.length);
  expect(document.activeElement).toBe(row(FIRST_GOALS[0]!.title));
  expect(s.ops).toEqual([]);
  click(row("Turn a note into tasks"));
  await settle();
  expect(s.ops.map((o) => o.op)).toEqual(["startGoal", "addWelcomeGuides"]);
  expect(s.ops[0]!.goal).toBe("notes");
  expect(s.done).toHaveBeenCalledOnce();
  expect(s.opened.mock.calls).toEqual([["page"]]);
});

it("„Back“ führt zur Wahl zurück, der Fokus liegt wieder auf dem Weg, und nichts ist angelegt", () => {
  const s = start(async () => ({ page: "page" }));
  click(row(GOALS_WAY.title));
  click(back());
  expect(step()).toBe("start");
  expect(document.activeElement).toBe(row(GOALS_WAY.title));
  expect(s.ops).toEqual([]);
  expect(s.done).not.toHaveBeenCalled();
});

it("ein zweiter Klick während des Anlegens tut nichts, und „Back“ wartet", async () => {
  const made = later<GoalAnswer>(), s = start(() => made.promise);
  click(row(GOALS_WAY.title));
  const day = row("Plan my day");
  click(day);
  click(day);
  click(back());
  expect(step()).toBe("goal");
  made.resolve({ page: "page" });
  await settle();
  expect(s.ops.filter((o) => o.op === "startGoal")).toHaveLength(1);
  expect(s.opened).toHaveBeenCalledOnce();
});

it("scheitert es, sagt ein Satz warum, und die Ziele bleiben für den nächsten Versuch stehen", async () => {
  let works = false;
  const s = start(async () => { if (!works) throw new Error("Restore or unlock the Tasks database first."); return { page: "page" }; });
  click(row(GOALS_WAY.title));
  click(row("Plan my day"));
  await settle();
  expect(s.notice.mock.calls).toEqual([["Restore or unlock the Tasks database first."]]);
  expect([s.opened.mock.calls.length, s.done.mock.calls.length, step()]).toEqual([0, 0, "goal"]);
  works = true;
  click(row("Plan my day"));
  await settle();
  expect(s.opened.mock.calls).toEqual([["page"]]);
});

it("ohne den Bereich Tasks (Beta) gibt es den Weg nicht", () => {
  beta.tasks = false;
  start(async () => ({ page: "page" }));
  expect(row(GOALS_WAY.title)).toBeUndefined();
  expect(row("Start empty")).toBeDefined();
});

it("die App zeichnet dieselben Ziele und meldet sie eindeutig zurück", () => {
  const native = goalsStep(false);
  expect([native.id, native.back, native.busy]).toEqual(["goal", "start", undefined]);
  expect(native.ways?.map((w) => goalOf(w.id))).toEqual(FIRST_GOALS.map((g) => g.id));
  expect(native.ways?.map((w) => w.title)).toEqual(FIRST_GOALS.map((g) => g.title));
  // „notes“ allein ist die Vorlage Notes, nicht das Ziel.
  expect(goalOf("notes")).toBeUndefined();
  expect(goalsStep(true).busy).toBe(true);
});

// Eine Seite, die jemand weggeworfen hat, kommt nicht ungefragt zurück (#1048).
const inTrash = async (trashed?: string): Promise<GoalAnswer> => (trashed ? { page: trashed === "fresh" ? "new" : "old" } : { trashed: "Plan my day" });

it("liegt die Seite im Papierkorb, kommt erst die Frage; der Einstieg läuft weiter", async () => {
  const s = start(inTrash);
  click(row(GOALS_WAY.title));
  click(row("Plan my day"));
  await settle();
  expect(step()).toBe("goal-trash");
  expect(document.body.textContent).toContain(TRASHED_TITLE);
  expect(document.body.textContent).toContain("“Plan my day” is still there. Nothing has changed yet.");
  expect(document.activeElement).toBe(row("Restore it"));
  expect([s.opened.mock.calls.length, s.done.mock.calls.length]).toEqual([0, 0]);
  expect(s.ops).toEqual([{ op: "startGoal", goal: "day" }]);
});

it.each([["Restore it", "restore", "old"], ["Start a new one", "fresh", "new"]])("„%s“ geht mit dem Ziel zurück und öffnet die Seite", async (label, trashed, page) => {
  const s = start(inTrash);
  click(row(GOALS_WAY.title));
  click(row("Plan my day"));
  await settle();
  const way = row(label);
  click(way);
  click(way);
  await settle();
  expect(s.ops.filter((o) => o.op === "startGoal").slice(1)).toEqual([{ op: "startGoal", goal: "day", trashed }]);
  expect(s.opened.mock.calls).toEqual([[page]]);
  expect(s.done).toHaveBeenCalledOnce();
});

it("„Back“ aus der Frage führt zu den Zielen, auf das gefragte Ziel, und von dort zur Wahl", async () => {
  const s = start(inTrash);
  click(row(GOALS_WAY.title));
  click(row("Prepare a decision"));
  await settle();
  click(back());
  expect(step()).toBe("goal");
  expect(document.activeElement).toBe(row("Prepare a decision"));
  click(back());
  expect(step()).toBe("start");
  expect(s.ops.filter((o) => o.trashed)).toEqual([]);
  expect(s.done).not.toHaveBeenCalled();
});

it("ist die Seite inzwischen endgültig gelöscht, bleibt die Frage mit dem Grund stehen", async () => {
  const s = start(async (trashed) => { if (trashed === "restore") throw new Error("That page is no longer in the Trash. Start a new one instead."); return inTrash(trashed); });
  click(row(GOALS_WAY.title));
  click(row("Plan my day"));
  await settle();
  click(row("Restore it"));
  await settle();
  expect(s.notice.mock.calls).toEqual([["That page is no longer in the Trash. Start a new one instead."]]);
  expect(step()).toBe("goal-trash");
  click(row("Start a new one"));
  await settle();
  expect(s.opened.mock.calls).toEqual([["new"]]);
});

it("die App stellt dieselbe Frage, mit Rückweg zu den Zielen", () => {
  const native = trashedStep("A".repeat(90), false);
  expect([native.id, native.back, native.title]).toEqual(["goal-trash", "goal", TRASHED_TITLE]);
  expect(native.ways?.map((w) => trashedOf(w.id))).toEqual(TRASHED_WAYS.map((w) => w.id));
  expect(native.ways?.map((w) => goalOf(w.id))).toEqual([undefined, undefined]);
  expect(JSON.stringify(native)).toContain("A".repeat(60) + "…”");
  expect(trashedOf("restore")).toBeUndefined();
});
