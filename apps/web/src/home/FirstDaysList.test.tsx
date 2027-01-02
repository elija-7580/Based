// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { dayStart, type DueState } from "@based/brain/home";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { later, mount, settle } from "../shell/testDom.js";
import { redoNext, undoNext } from "../shell/pageUndo.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { firstDays, type FirstDaysMark } from "./firstDays.js";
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
  const store = { agents: async () => ({ ...task }) } as unknown as StoreClient;
  const node = (news: object = {}, client = store) => <FirstDays client={client} ai={ai} ready state={{ ...idle, ...news }} onOpenPage={vi.fn()} onNavigate={vi.fn()} {...(onDone ? { onDone } : {})} />;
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
  expect(firstDays.get()).toMatchObject({ finishedAt: expect.any(Number) });
  view.unmount();
});

it("am ersten Tag erledigt, außerhalb wieder geöffnet und umbenannt, am zweiten erledigt: das offene Fenster zählt den zweiten Tag", async () => {
  const task = { title: "Agenda", done: true, changedMs: 0 };
  const day = nextDay(task);
  task.changedMs = day.before + 60_000;
  const view = day.open();
  await settle();
  expect(view.text()).toContain("That one is done already. What comes next?");
  Object.assign(task, { title: "Agenda (final)", changedMs: Date.now() });
  view.render(day.node({ titles: {} }));
  await settle();
  expect(title(view)).toBe("All done");
  view.unmount();
});

it.each([["nach dem Neuladen", true], ["im offenen Fenster", false]])("am ersten Tag erledigt, wieder geöffnet und am zweiten erneut erledigt: die letzte Erledigung zählt (%s)", async (_wo, reload) => {
  const task = { title: "Agenda", done: true, changedMs: 0 };
  const day = nextDay(task);
  task.changedMs = day.before + 60_000;
  let view = day.open();
  await settle();
  expect(title(view)).toBe("Your first two days");
  // Dazwischen war sie offen, die Liste hat davon nichts gesehen.
  task.changedMs = Date.now();
  if (reload) {
    view.unmount();
    firstDays._reset();
    view = day.open();
  } else view.render(day.node({ titles: {} }));
  await settle();
  expect(title(view)).toBe("All done");
  view.unmount();
});

const noon = (day: number) => new Date(2027, 0, day, 12).getTime();
/** Die Liste zu einem festen Zeitpunkt, mit dem Stand, den der Store nennt. */
async function listAt(now: number, mark: FirstDaysMark, task: DueState | null) {
  vi.useFakeTimers({ now, toFake: ["Date"] });
  firstDays.set(mark);
  const view = mount(<FirstDays client={{ agents: async () => task } as unknown as StoreClient} state={idle} ai={false} onOpenPage={vi.fn()} onNavigate={vi.fn()} />);
  await settle();
  try {
    return { title: title(view), markDone: !!view.button("Mark done") };
  } finally { view.unmount(); }
}

it("am letzten Tag auf den nächsten verschoben: die Liste bleibt bis zum Ende des neuen Tages", async () => {
  const mark = { startedAt: noon(2), task: { id: "T", at: noon(3) } };
  const moved = { title: "Agenda", done: false, changedMs: noon(15), dueMs: dayStart(noon(16)) };
  expect(await listAt(noon(16), mark, moved)).toEqual({ title: "Your first two days", markDone: true });
  expect((await listAt(noon(17), mark, moved)).title).toBeUndefined();
  expect((await listAt(noon(16), mark, { ...moved, dueMs: dayStart(noon(4)) })).title).toBeUndefined();
});

it("weder neu Planen noch Verschieben hält die Liste über vier Wochen hinaus", async () => {
  const task = { title: "Agenda", done: false, changedMs: noon(28), dueMs: dayStart(noon(60)) };
  const mark = { startedAt: noon(2), task: { id: "T", at: noon(28) } };
  expect((await listAt(noon(29), mark, task)).title).toBe("Your first two days");
  expect((await listAt(noon(30), { ...mark, task: { id: "T", at: noon(29) } }, null)).title).toBeUndefined();
  expect((await listAt(noon(30), { ...mark, task: { id: "T", at: noon(29) } }, { ...task, dueMs: dayStart(noon(30)) })).title).toBeUndefined();
});

it("antwortet der Store langsamer als der Takt, kommt die Antwort trotzdem an, und es läuft nur eine Frage zugleich", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  const pass = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r));
  };
  const before = dayStart(Date.now(), -1) + 12 * 3_600_000;
  firstDays.set({ startedAt: before, task: { id: "T", at: before } });
  const asked: ReturnType<typeof later<DueState>>[] = [];
  const client = { agents: () => { const one = later<DueState>(); asked.push(one); return one.promise; } } as unknown as StoreClient;
  const view = mount(<FirstDays client={client} state={idle} ai={false} onOpenPage={vi.fn()} onNavigate={vi.fn()} />);
  const step = () => view.host.querySelector("[data-step=plan]")?.textContent;
  await pass(7000);
  expect(asked).toHaveLength(1);
  asked[0]!.resolve({ title: "Agenda", done: false, changedMs: 1 });
  await pass(100);
  expect(step()).toContain("Agenda");
  // Die nächste Frage kommt erst nach der Antwort, und dann auch von selbst.
  expect(asked).toHaveLength(1);
  await pass(2500);
  expect(asked).toHaveLength(2);
  asked[1]!.resolve({ title: "Agenda (final)", done: false, changedMs: 2 });
  await pass(100);
  expect(step()).toContain("Agenda (final)");
  view.unmount();
  await pass(5000);
  expect(asked).toHaveLength(2);
});

it("eine Änderung während einer laufenden Frage wird gleich danach nachgelesen", async () => {
  const day = nextDay({ title: "Agenda", done: false, changedMs: 1 });
  const asked: ReturnType<typeof later<DueState>>[] = [];
  const client = { agents: () => { const one = later<DueState>(); asked.push(one); return one.promise; } } as unknown as StoreClient;
  const view = mount(day.node({}, client));
  await settle();
  view.render(day.node({ titles: {} }, client));
  await settle();
  expect(asked).toHaveLength(1);
  asked[0]!.resolve({ title: "Agenda", done: false, changedMs: 1 });
  await settle();
  expect(asked).toHaveLength(2);
  asked[1]!.resolve({ title: "Agenda (final)", done: false, changedMs: 2 });
  await settle();
  expect(view.text()).toContain("Agenda (final)");
  view.unmount();
});

it("„Mark done“ während einer laufenden Frage fragt erst nach ihr, und die spätere Antwort gilt", async () => {
  const day = nextDay({ title: "Agenda", done: false, changedMs: 1 }, { onDone: async () => undefined });
  const asked: ReturnType<typeof later<DueState>>[] = [];
  const client = { agents: () => { const one = later<DueState>(); asked.push(one); return one.promise; } } as unknown as StoreClient;
  const view = mount(day.node({}, client));
  await settle();
  asked[0]!.resolve({ title: "Agenda", done: false, changedMs: 1 });
  await settle();
  view.render(day.node({ titles: {} }, client));
  await settle();
  expect(asked).toHaveLength(2);
  view.press("Mark done");
  await settle();
  expect(asked).toHaveLength(2);
  asked[1]!.resolve({ title: "Agenda", done: false, changedMs: 1 }); // gefragt vor dem Abhaken
  await settle();
  expect(asked).toHaveLength(3);
  asked[2]!.resolve({ title: "Agenda", done: true, changedMs: Date.now() });
  await settle();
  expect(title(view)).toBe("All done");
  expect(view.host.querySelector("[role=alert]")).toBeNull();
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

it("Add, Undo und Redo: die Liste folgt der neu angelegten Aufgabe", async () => {
  const rows = new Map<string, DueState>();
  const client = {
    command: async (c: { op: string; step?: string; command?: { title: string } }) => {
      if (c.op === "undoStep") return rows.delete(c.step!);
      const id = "T" + Math.random();
      rows.set(id, { title: c.command!.title, done: false, changedMs: 1 });
      return { value: id, step: id };
    },
    agents: async (q: { rowID: string }) => rows.get(q.rowID) ?? null,
  } as unknown as StoreClient;
  firstDays.start();
  const node = (news: object = {}) => <FirstDays client={client} ai={false} state={{ ...idle, ...news }} onOpenPage={vi.fn()} onNavigate={vi.fn()} />;
  const view = mount(node());
  const show = async () => { await settle(); view.render(node({ titles: {} })); await settle(); };
  view.type("Task for tomorrow", "Write the agenda");
  view.press("Add");
  await show();
  for (let round = 0; round < 2; round++) {
    await undoNext(async (step) => !!await client.command(step.undo as never));
    await show();
    expect(view.text()).toContain("That task is gone. Plan another one.");
    await redoNext();
    await show();
    expect(view.host.querySelector("[data-step=plan]")?.getAttribute("data-done")).toBe("");
    expect([...rows.keys()]).toEqual([firstDays.get()?.task?.id]);
  }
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
