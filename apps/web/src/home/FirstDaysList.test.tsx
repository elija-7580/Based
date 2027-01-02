// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { dayStart, type DueState } from "@based/brain/home";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { firstDays } from "./firstDays.js";
import { FirstDays } from "./FirstDaysList.js";

const guest = vi.hoisted(() => ({ on: false }));
vi.mock("../shell/guest.js", async (load) => ({ ...await load<object>(), isGuest: () => guest.on }));

const offers = vi.hoisted(() => [] as (() => Promise<unknown>)[]);
vi.mock("../shell/pageUndo.js", async (load) => ({ ...await load<object>(), offerUndo: (_text: string, undo: () => Promise<unknown>) => { offers.push(undo); } }));

const shown = (status = "idle", ready = true): boolean => {
  const view = mount(<FirstDays client={{} as StoreClient} state={{ ready, status: { state: status } } as ShellState} ai={false} onOpenPage={vi.fn()} onNavigate={vi.fn()} />);
  try {
    return !!view.host.querySelector("[data-testid=first-days]");
  } finally { view.unmount(); }
};

beforeEach(() => { guest.on = false; firstDays.set(undefined); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); firstDays.set(undefined); });

it("steht nach dem Einstieg da, ohne dass der Build etwas einschaltet", () => {
  firstDays.start();
  expect(shown()).toBe(true);
});

it("fehlt ohne Merker: bestehende Workspaces und gekoppelte Geräte", () => {
  expect(shown()).toBe(false);
  expect(firstDays.get()).toBeUndefined();
});

it("fehlt für Gäste, bei nur lesbarem Workspace, vor dem Laden und ausgeschaltet", () => {
  firstDays.start();
  guest.on = true;
  expect(shown()).toBe(false);
  guest.on = false;
  expect(shown("readonly")).toBe(false);
  expect(shown("idle", false)).toBe(false);
  vi.stubGlobal("__basedFirstDays", false);
  expect(shown()).toBe(false);
});

const idle = { ready: true, status: { state: "idle" } } as unknown as ShellState;
/** Die Liste am Tag nach dem Planen; `task` ist der Stand, den der Store nennt. */
function nextDay(task: DueState, { ai = false, onDone }: { ai?: boolean; onDone?: () => Promise<unknown> } = {}) {
  const now = Date.now(), before = dayStart(now, -1) + 12 * 3_600_000;
  firstDays.set({ startedAt: before, task: { id: "T", at: before } });
  const client = { agents: async () => ({ ...task }) } as unknown as StoreClient;
  const node = () => <FirstDays client={client} ai={ai} ready state={idle} onOpenPage={vi.fn()} onNavigate={vi.fn()} {...(onDone ? { onDone } : {})} />;
  return { before, open: () => mount(node()), node };
}
const title = (view: ReturnType<typeof mount>) => view.host.querySelector("h2")?.textContent;

it("gescheitertes Abhaken bleibt offen und sagt es, auch nach dem Neuladen", async () => {
  const day = nextDay({ title: "Agenda", done: false, changedMs: 1 }, { onDone: async () => undefined }); // Home hat den Fehler schon abgefangen
  let view = day.open();
  await settle();
  view.press("Mark done");
  await settle();
  expect(title(view)).toBe("Your first two days");
  expect(view.host.querySelector("[data-step=finish] [role=alert]")?.textContent).toBe("Couldn’t mark the task as done. Open it and set its status.");
  expect(firstDays.get()?.finishedAt).toBeUndefined();
  view.unmount();
  firstDays._reset();
  view = day.open();
  await settle();
  expect(title(view)).toBe("Your first two days");
  expect(view.button("Mark done")).toBeDefined();
  view.unmount();
});

it("bestätigtes Abhaken schließt die Liste ab", async () => {
  const task = { title: "Agenda", done: false, changedMs: 1 };
  const view = nextDay(task, { onDone: async () => { Object.assign(task, { done: true, changedMs: Date.now() }); } }).open();
  await settle();
  view.press("Mark done");
  await settle();
  expect(title(view)).toBe("All done");
  expect(firstDays.get()).toMatchObject({ finishedAt: expect.any(Number), doneAt: expect.any(Number) });
  view.unmount();
});

it("hält fest, wann sie die Aufgabe zuerst erledigt sah, und vergisst es, sobald sie wieder offen ist", async () => {
  const task = { title: "Agenda", done: true, changedMs: 0 };
  const day = nextDay(task);
  task.changedMs = day.before + 60_000;
  let view = day.open();
  await settle();
  expect(firstDays.get()?.doneAt).toBe(day.before + 60_000);
  // Am zweiten Tag nur den Titel geändert
  Object.assign(task, { title: "Agenda (final)", changedMs: Date.now() });
  view.unmount();
  firstDays._reset();
  view = day.open();
  await settle();
  expect(view.text()).toContain("That one is done already. What comes next?");
  expect(firstDays.get()?.finishedAt).toBeUndefined();
  view.unmount();
  task.done = false;
  view = day.open();
  await settle();
  expect(firstDays.get()?.doneAt).toBeUndefined();
  view.unmount();
});

it("verschwindet an der Datumsgrenze auch im geöffneten Fenster", async () => {
  vi.useFakeTimers({ now: new Date(2027, 0, 15, 23, 59, 58), toFake: ["Date", "setInterval", "clearInterval"] });
  firstDays.set({ startedAt: new Date(2027, 0, 2, 12).getTime() });
  const view = mount(<FirstDays client={{} as StoreClient} state={idle} ai={false} onOpenPage={vi.fn()} onNavigate={vi.fn()} />);
  expect(title(view)).toBe("Your first two days");
  vi.advanceTimersByTime(4000);
  await settle();
  expect(title(view)).toBeUndefined();
  view.unmount();
});

it("ein Beginn in der Zukunft wird auf jetzt gestutzt", async () => {
  firstDays.set({ startedAt: Date.now() + 400 * 86_400_000 });
  expect(shown()).toBe(true);
  await settle();
  expect(firstDays.get()!.startedAt).toBeLessThanOrEqual(Date.now());
});

it("der Text vor „Add“ übersteht Ausblenden und Undo, auch wenn die Liste dabei ganz verschwindet", async () => {
  firstDays.start();
  const open = () => mount(<FirstDays client={{} as StoreClient} state={idle} ai={false} onOpenPage={vi.fn()} onNavigate={vi.fn()} />);
  let view = open();
  view.type("Task for tomorrow", "Write the agenda");
  view.press("Hide checklist");
  await settle();
  view.unmount(); // ohne KI nimmt die Startseite die Liste ganz heraus (PageView.tsx)
  await offers.at(-1)!();
  view = open();
  expect(view.field("Task for tomorrow")?.value).toBe("Write the agenda");
  view.type("Task for tomorrow", "");
  view.unmount();
});

it("ohne Vorbereitung abgeschlossen: Vorgelesen wird kein offener Schritt neben „All done“", async () => {
  const view = nextDay({ title: "Agenda", done: true, changedMs: Date.now() }, { ai: true }).open();
  await settle();
  expect(title(view)).toBe("All done");
  expect(view.host.querySelector("[role=status]")?.textContent).toBe("All done");
  expect(view.host.querySelector("[data-step=prepare] .first-days-title")?.textContent).toBe("Let Based prepare it, skipped");
  view.unmount();
});
