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
import { FIRST_GOALS } from "../worker/firstGoalList.js";
import { Welcome } from "./Welcome.js";
import { goalOf, GOALS_WAY, nativeGoals } from "./WelcomeGoals.js";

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

interface Started { ops: { op: string; goal?: string }[]; opened: ReturnType<typeof vi.fn>; notice: ReturnType<typeof vi.fn>; done: ReturnType<typeof vi.fn> }

function start(answer: () => Promise<string>): Started {
  const ops: Started["ops"] = [], opened = vi.fn(), notice = vi.fn(), done = vi.fn();
  vi.spyOn(firstRun, "done").mockImplementation(done);
  vi.spyOn(firstDays, "start").mockReturnValue(true);
  const client = { showNotice: notice, command: async (c: { op: string; goal?: string }) => { ops.push(c); return c.op === "startGoal" ? answer() : []; } } as unknown as StoreClient;
  ui = mount(<Welcome client={client} pending={{ page: "w", step: "start" }} onOpenPage={opened} onNavigate={() => undefined} onImport={() => undefined} />);
  return { ops, opened, notice, done };
}

it("führt in die gewählte Seite und beendet den Einstieg erst dann", async () => {
  const s = start(async () => "page");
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
  const s = start(async () => "page");
  click(row(GOALS_WAY.title));
  click(back());
  expect(step()).toBe("start");
  expect(document.activeElement).toBe(row(GOALS_WAY.title));
  expect(s.ops).toEqual([]);
  expect(s.done).not.toHaveBeenCalled();
});

it("ein zweiter Klick während des Anlegens tut nichts, und „Back“ wartet", async () => {
  const made = later<string>(), s = start(() => made.promise);
  click(row(GOALS_WAY.title));
  const day = row("Plan my day");
  click(day);
  click(day);
  click(back());
  expect(step()).toBe("goal");
  made.resolve("page");
  await settle();
  expect(s.ops.filter((o) => o.op === "startGoal")).toHaveLength(1);
  expect(s.opened).toHaveBeenCalledOnce();
});

it("scheitert es, sagt ein Satz warum, und die Ziele bleiben für den nächsten Versuch stehen", async () => {
  let works = false;
  const s = start(async () => { if (!works) throw new Error("Restore or unlock the Tasks database first."); return "page"; });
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
  start(async () => "page");
  expect(row(GOALS_WAY.title)).toBeUndefined();
  expect(row("Start empty")).toBeDefined();
});

it("die App zeichnet dieselben Ziele und meldet sie eindeutig zurück", () => {
  const native = nativeGoals(false);
  expect([native.id, native.back, native.busy]).toEqual(["goal", "start", undefined]);
  expect(native.ways?.map((w) => goalOf(w.id))).toEqual(FIRST_GOALS.map((g) => g.id));
  expect(native.ways?.map((w) => w.title)).toEqual(FIRST_GOALS.map((g) => g.title));
  // „notes“ allein ist die Vorlage Notes, nicht das Ziel.
  expect(goalOf("notes")).toBeUndefined();
  expect(nativeGoals(true).busy).toBe(true);
});
