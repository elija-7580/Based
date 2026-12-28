// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Eine alte oder langsame Antwort nimmt keiner Erinnerung den Termin weg (Astra E6-015).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LOCAL_CALENDAR, type CalendarEvent } from "@based/brain/calendar";
import { calendarRemind } from "../shell/storage.js";
import { mountView } from "../test/dom.js";
import type { StoreClient } from "../worker/client.js";
import { EventReminders } from "./EventReminders.js";

vi.mock("./store.js", () => ({ calendarStore: () => ({ eventsBetween: async () => [] }) }));
vi.mock("./caldavStore.js", () => ({ caldavStore: () => ({ load: () => new Promise(() => {}), getState: () => ({ accounts: [] }), eventsBetween: async () => [] }) }));

const TEN = new Date(2027, 0, 14, 10, 0).getTime();
const event = { id: "e", title: "Standup", calendarID: LOCAL_CALENDAR.id, startMs: TEN, endMs: TEN + 3_600_000, allDay: false } as CalendarEvent;
let view: ReturnType<typeof mountView> | undefined;
beforeEach(() => { vi.useFakeTimers({ now: TEN - 120_000 }); calendarRemind.set(0); });
afterEach(() => { view?.close(); view = undefined; vi.useRealTimers(); });
const toast = () => document.querySelector('[data-testid="event-reminder"]')?.textContent ?? "";

it("die erste Abfrage antwortet nach der zweiten: um zehn kommt der Hinweis trotzdem, CalDAV antwortet nie", async () => {
  const answers: ((rows: CalendarEvent[]) => void)[] = [];
  const listeners = new Set<() => void>();
  let revision = 0;
  const client = { agents: () => new Promise((r) => { answers.push(r as never); }), getState: () => ({ agents: { workspaceCalendarRevision: revision } }),
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); } } as unknown as StoreClient;
  view = mountView(<EventReminders client={client} enabled onOpen={() => {}} />);
  await vi.advanceTimersByTimeAsync(5000);
  revision = 1; // Termin eben angelegt
  for (const fn of listeners) fn();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(answers.length).toBeGreaterThanOrEqual(2);
  answers.at(-1)!([event]);
  await vi.advanceTimersByTimeAsync(10_000);
  answers[0]!([]); // die alte, noch ohne den Termin
  await vi.advanceTimersByTimeAsync(60_000);
  expect(toast()).toBe("");
  await vi.advanceTimersByTimeAsync(45_000);
  expect(toast()).toContain("Standup");
});
