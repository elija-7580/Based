// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { CALENDAR_UNSURE, LOCAL_CALENDAR, markUnanswered, changeWorkspaceEvent, workspaceEvents, type CalendarEvent, type EventChange } from "@based/brain/calendar";
import type { StoreClient } from "../worker/client.js";
import { takeStep } from "../shell/pageUndo.js";
import { EventDialog } from "./EventDialog.js";
import { initRepeat, readRepeat } from "./EventTiming.js";

const mocks = vi.hoisted(() => ({ run: vi.fn(), open: vi.fn(), refreshEvents: vi.fn(async () => undefined) }));
vi.mock("./caldav.js", () => ({ caldavStore: () => ({ run: mocks.run, refreshEvents: mocks.refreshEvents }) }));
vi.mock("../desktop.js", () => ({ openExternal: mocks.open }));

const seriesFields = {
  title: "Design review", allDay: false, zone: "Europe/Vienna", free: true, notes: "Team notes",
  startMs: Date.parse("2026-06-01T09:00:00Z"), endMs: Date.parse("2026-06-01T10:00:00Z"),
};
const event: CalendarEvent = {
  ...seriesFields, id: "a", calendarID: LOCAL_CALENDAR.id, ref: "a:version:date", calendar: LOCAL_CALENDAR.name,
  title: "Special review", notes: "New location", url: "https://example.org/meeting", seriesID: "a", seriesFields,
  startMs: Date.parse("2026-06-08T09:00:00Z"), endMs: Date.parse("2026-06-08T10:00:00Z"),
  recurrence: { frequency: "weekly", interval: 1 },
};

const agents = vi.fn(async () => []);
const command = vi.fn(async () => ({ ok: true, step: "w:1" }));
const client = { agents, command } as unknown as StoreClient;
const props = { client, calendars: [LOCAL_CALENDAR], onClose: vi.fn() };
const proto = HTMLDialogElement.prototype;
const { showModal, close } = proto;
let root: Root;
let element: HTMLElement;
beforeEach(() => {
  vi.clearAllMocks();
  proto.showModal = function () { this.open = true; };
  proto.close = function () { this.open = false; };
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
});
afterEach(() => {
  root.unmount();
  element.remove();
  Object.assign(proto, { showModal, close });
});
function save() {
  // Das Formular steht auf der Seite: ⌘↵ gilt darin, nicht im ganzen Fenster
  const form = document.querySelector("[data-testid=event-dialog]")!;
  flushSync(() => form.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, key: "Enter", cancelable: true, bubbles: true })));
}

it("shows guests, notes and the actual link in a read-only calendar without enabling writes", () => {
  flushSync(() => root.render(<EventDialog {...props} readOnly event={{ ...event, people: [{ email: "guest@example.org" }] }} />));
  for (const text of [event.title, event.notes, event.url, "guest@example.org"]) expect(document.body.textContent).toContain(text);
  expect(document.querySelector("input")).toBeNull();
  save();
  expect(agents).not.toHaveBeenCalled();
});

it("keeps the event form quiet: times first, no restated calendar or default time zone", () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  flushSync(() => root.render(<EventDialog {...props} event={{ ...event, zone }} />));
  const form = document.querySelector("[data-testid=event-dialog]")!;
  const before = (a: string, b: string) => form.textContent!.indexOf(a) < form.textContent!.indexOf(b);
  expect(before("All day", "Show as")).toBe(true);
  expect(form.textContent).not.toContain("Task due date unchanged");
  expect(form.textContent).not.toContain("Time zone:");
  expect([...form.querySelectorAll(".t-desc")].map((e) => e.textContent)).not.toContain(LOCAL_CALENDAR.name);
  // Weicht die Zone von der des Geräts ab, steht sie da.
  const other = zone === "Asia/Tokyo" ? "UTC" : "Asia/Tokyo";
  flushSync(() => root.render(<EventDialog key="other" {...props} event={{ ...event, zone: other }} />));
  expect(document.body.textContent).toContain("Time zone:");
});

it("schedules the selected task at the dragged times", () => {
  const { startMs, endMs } = event;
  flushSync(() => root.render(<EventDialog {...props} defaultStart={startMs} defaultEnd={endMs}
    defaultTask={{ id: "task-id", label: "Draft" }} />));
  save();
  expect(command).toHaveBeenCalledWith({ op: "undoable", command: { op: "calendar", change: {
    kind: "create", fields: expect.objectContaining({ title: "Draft", taskID: "task-id", startMs, endMs }),
  } } });
});

it("updates only the selected occurrence by default and leaves recurrence untouched", () => {
  flushSync(() => root.render(<EventDialog {...props} event={event} />));
  save();
  const { title, startMs, endMs, notes, url, free, zone, allDay } = event;
  expect(command).toHaveBeenCalledWith({ op: "undoable", command: { op: "calendar", change: {
    kind: "update", ref: event.ref, scope: "occurrence", fields: { title, startMs, endMs, notes, url, free, zone, allDay, location: "", taskID: "" },
  } } });
});

it("switches to the original series, preserving its first date and avoiding accidental copies of exceptions", () => {
  flushSync(() => root.render(<EventDialog {...props} event={event} />));
  const allDates = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Entire series");
  expect(allDates).toBeDefined();
  flushSync(() => allDates!.click());
  save();
  expect(command).toHaveBeenCalledWith({ op: "undoable", command: { op: "calendar", change: {
    kind: "update", ref: event.ref, scope: "series", fields: expect.objectContaining({ ...seriesFields, url: "", recurrence: event.recurrence }),
  } } });
});

it("sends the inclusive last date and explicit free/busy, link and notes through CalDAV", () => {
  const remote = { id: "remote", name: "Work", readOnly: false };
  const appointment = { ...seriesFields, calendarID: remote.id, id: "remote-id", ref: "remote-ref", allDay: true,
    startMs: new Date(2026, 10, 4).getTime(), endMs: new Date(2026, 10, 6).getTime() };
  flushSync(() => root.render(<EventDialog {...props} event={appointment} calendars={[remote]} />));
  save();
  expect(mocks.run).toHaveBeenCalledWith("calendar_update_event", {
    id: "remote-ref", title: appointment.title, notes: appointment.notes, location: "", url: "", free: true,
    start: "2026-11-04", end: "2026-11-05",
  });
  expect(agents).not.toHaveBeenCalled();
});

it("anchors weekly recurrences on the first date and validates interval and end", () => {
  const day = "2026-06-01";
  const original = { frequency: "weekly" as const, interval: 2, weekdays: [1, 5] };
  const draft = initRepeat(original, day);
  expect(readRepeat(draft, day)).toEqual(original);
  expect(readRepeat(draft, "2026-06-02")).toEqual({ ...original, weekdays: [2, 5] });
  expect(readRepeat({ ...draft, until: "2026-05-01" }, day)).toBeTypeOf("string");
  expect(readRepeat({ ...draft, interval: "1000" }, day)).toBeTypeOf("string");
  expect(readRepeat({ ...draft, frequency: "none" }, day)).toBeNull();
});

it("creates an actual series from the picker, then removes one occurrence without deleting the others", async () => {
  const store = new WorkspaceStore({ node: "editor", persistence: new MemoryPersistence() });
  const localClient = {
    agents: async ({ change }: { change?: EventChange }) => change ? changeWorkspaceEvent(store, change) : [],
    command: async ({ command }: { command: { change: EventChange } }) => { changeWorkspaceEvent(store, command.change); return { ok: true, step: "w:" + store.lastUndoStep }; },
  } as unknown as StoreClient;
  const fromMs = new Date(2026, 11, 7, 9).getTime();
  const range = { fromMs, toMs: new Date(2026, 11, 10, 9).getTime() };
  const click = (label: string) => {
    const item = [...document.querySelectorAll<HTMLElement>("button, [role='menuitem']")].find((el) => el.textContent?.trim() === label);
    expect(item, label).toBeDefined();
    flushSync(() => item!.click());
  };
  flushSync(() => root.render(<EventDialog {...props} client={localClient} defaultStart={fromMs} defaultTitle="Study" />));
  click("Repeat: Never");
  click("Daily");
  save();
  await vi.waitFor(() => expect(props.onClose).toHaveBeenCalledWith("Event created.", expect.objectContaining({ title: "Study" })));
  const events = workspaceEvents(store, range);
  expect(events).toHaveLength(3);
  flushSync(() => root.render(<EventDialog {...props} client={localClient} event={events[1]} />));
  click("Delete");
  click("Delete occurrence");
  await vi.waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(2));
  expect(workspaceEvents(store, range).map((e) => e.id)).toEqual([events[0]!.id, events[2]!.id]);
  // Undo: genau dieser Termin kommt zurück
  const step = takeStep()!;
  expect(step.text).toBe("Occurrence deleted");
  store.undoStep(Number((step.undo as { step: string }).step.split(":")[1]));
  expect(workspaceEvents(store, range)).toEqual(events);
});

it.each([["occurrence", "Occurrence updated"], ["series", "Series updated"]] as const)("a changed %s goes back with Undo", async (scope, text) => {
  const store = new WorkspaceStore({ node: "editor", persistence: new MemoryPersistence() });
  const localClient = {
    agents: async () => [],
    command: async ({ command: c }: { command: { change: EventChange } }) => { changeWorkspaceEvent(store, c.change); return { ok: true, step: "w:" + store.lastUndoStep }; },
  } as unknown as StoreClient;
  const startMs = new Date(2026, 11, 7, 9).getTime();
  const range = { fromMs: startMs, toMs: startMs + 3 * 86_400_000 };
  changeWorkspaceEvent(store, { kind: "create", fields: { title: "Study", startMs, endMs: startMs + 3_600_000, allDay: false, recurrence: { frequency: "daily" } } });
  const before = workspaceEvents(store, range);
  flushSync(() => root.render(<EventDialog {...props} client={localClient} event={before[1]!} />));
  if (scope === "series") flushSync(() => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Entire series")!.click());
  const input = document.querySelector<HTMLInputElement>("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Reading");
  flushSync(() => input.dispatchEvent(new Event("input", { bubbles: true })));
  save();
  // Kein eigener Hinweis des Kalenders: „… · Undo“ ist der gemeinsame.
  await vi.waitFor(() => expect(props.onClose).toHaveBeenCalledWith(undefined));
  expect(workspaceEvents(store, range).map((e) => e.title)).toEqual(scope === "series" ? ["Reading", "Reading", "Reading"] : ["Study", "Reading", "Study"]);
  const step = takeStep()!;
  expect(step.text).toBe(text);
  store.undoStep(Number((step.undo as { step: string }).step.split(":")[1]));
  expect(workspaceEvents(store, range)).toEqual(before);
});

it("says before saving that the usual calendar is not reachable, and takes it when it is back", async () => {
  const work = { id: "https://dav.example/work/", name: "Work", readOnly: false };
  const missing = { names: ["Work"], usual: "Work", why: "is not reachable" };
  const note = () => document.querySelector("[data-testid=event-saved-instead]")?.textContent;
  flushSync(() => root.render(<EventDialog {...props} defaultTitle="Lunch" preferred={LOCAL_CALENDAR.id} missing={missing} />));
  expect(note()).toBe("Work is not reachable. This event is saved in Based only.");
  flushSync(() => root.render(<EventDialog {...props} defaultTitle="Lunch" calendars={[work, LOCAL_CALENDAR]} />));
  expect(note()).toBeUndefined();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Calendar: Work"));
  flushSync(() => root.render(<EventDialog key="t" {...props} defaultTask={{ id: "t", label: "Draft" }} missing={missing} />));
  expect(note()).toBeUndefined();
});

it("M203: Getipptes bleibt stehen, wenn der Kalender mitten im Ändern ausfällt", () => {
  const plain = { ...event, seriesID: undefined, seriesFields: undefined, recurrence: undefined } as unknown as CalendarEvent;
  flushSync(() => root.render(<EventDialog {...props} event={plain} />));
  const input = document.querySelector<HTMLInputElement>("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Moved review");
  flushSync(() => input.dispatchEvent(new Event("input", { bubbles: true })));
  flushSync(() => undefined);
  flushSync(() => root.render(<EventDialog {...props} calendars={[]} readOnly event={plain} />));
  expect(document.querySelector<HTMLInputElement>("input")?.value).toBe("Moved review");
  expect(document.body.textContent).toContain("Your changes stay here until you can save them.");
  save();
  expect(command).not.toHaveBeenCalled();
});

const work = { id: "https://dav.example/work/", name: "Work", readOnly: false };
const enter = (value: string, at = 0) => {
  const input = document.querySelectorAll<HTMLInputElement>("input")[at]!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  flushSync(() => input.dispatchEvent(new Event("input", { bubbles: true })));
};
const warning = () => document.querySelector("[role=alert]")?.textContent ?? "";

it("says that the event may already be saved, also while its calendar is gone and after further typing", async () => {
  mocks.run.mockRejectedValueOnce(markUnanswered(new Error("The calendar did not answer. " + CALENDAR_UNSURE))).mockRejectedValueOnce(new Error("The calendar is full."));
  const draw = (calendars: (typeof work)[]) => flushSync(() => root.render(<EventDialog {...props} calendars={calendars} />));
  draw([work]);
  enter("Bee day");
  save();
  await vi.waitFor(() => expect(warning()).toContain(CALENDAR_UNSURE));
  draw([]);
  expect(warning()).toContain(CALENDAR_UNSURE);
  expect(warning()).toContain("Your changes stay here until you can save them.");
  draw([work]);
  enter("Bee day in the orchard");
  expect(warning()).toContain(CALENDAR_UNSURE);
  expect(warning()).not.toContain("Your changes stay here");
  // Ein neuer Versuch mit klarer Antwort löst den Hinweis ab.
  save();
  await vi.waitFor(() => expect(warning()).toBe("The calendar is full."));
});

it("asks for the calendar again while the form waits for it, one question at a time", async () => {
  vi.useFakeTimers();
  try {
    let answer = () => {};
    mocks.refreshEvents.mockImplementationOnce(() => new Promise<undefined>((done) => { answer = () => done(undefined); }));
    const draw = (calendars: (typeof work)[]) => flushSync(() => root.render(<EventDialog {...props} calendars={calendars} />));
    draw([work]);
    enter("Bee day");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.refreshEvents).not.toHaveBeenCalled();
    draw([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.refreshEvents).toHaveBeenCalledTimes(1);
    answer();
    await vi.advanceTimersByTimeAsync(16_000);
    expect(mocks.refreshEvents).toHaveBeenCalledTimes(2);
    draw([work]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.refreshEvents).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it("still opens the linked task when the task list cannot be loaded", async () => {
  agents.mockRejectedValueOnce(new Error("offline"));
  flushSync(() => root.render(<EventDialog {...props} event={{ ...event, seriesID: undefined, seriesFields: undefined, recurrence: undefined, taskID: "task-id" } as unknown as CalendarEvent} />));
  await vi.waitFor(() => expect(element.querySelector("[role=alert]")).not.toBeNull());
  const open = [...element.querySelectorAll("button")].find((b) => b.textContent?.includes("Open task"));
  expect(open?.disabled).toBe(false);
});
