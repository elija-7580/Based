// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import type { CalendarEvent } from "@based/brain/calendar";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dayNumber, NativeCalendar, type NativeCalendarProps } from "./NativeCalendar.js";
import type { NativeParts } from "./nativeScreens.js";

type Model = NativeParts["calendar"];
const shell = window as unknown as { basedShell?: unknown; webkit?: unknown; basedScreens?: { act(part: string, name: string, ...values: unknown[]): unknown } };
const day = new Date(2026, 11, 28).getTime(), at = (n: number) => new Date(2026, 11, 28 + n).getTime();
const settle = () => new Promise((r) => setTimeout(r, 10));
let sent: (Model | null)[] = [], end = () => undefined as void;

beforeEach(() => {
  sent = [];
  shell.basedShell = { screens: true };
  shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { part?: string; model: Model | null }) => { if (m.part === "calendar") sent.push(m.model); return true; } } } };
});
afterEach(() => { end(); delete shell.webkit; delete shell.basedShell; });

it("blättert auch, während nachgeladen wird, und nimmt so lange keine Änderung an", async () => {
  const root = createRoot(document.createElement("main")), go = vi.fn(), onMove = vi.fn(), onCreate = vi.fn(), none = () => undefined;
  const event = { id: "a", title: "Dentist", calendar: "Work", startMs: day + 36_000_000, endMs: day + 39_600_000, allDay: false } as unknown as CalendarEvent;
  const base: NativeCalendarProps = {
    view: "day", day, today: day, now: day, first: 1, from: at(-7), to: at(14), pages: 1, loading: false, known: { from: at(-7), to: at(14) }, events: [event], tasks: new Map(), conflicts: new Set(), color: () => 0, several: false, searching: false,
    calendars: [], sets: [], canWrite: true, canSchedule: false, movable: () => true, removable: () => false, go, onOpen: none, onTask: none, onCreate, onMove, onCopy: none, onRemove: none,
    onSearch: none, onCalendar: none, onSet: none, onQuick: none, onSchedule: none, onNote: none, onClear: none, onMore: none, onRefresh: none,
  };
  const show = async (more: Partial<NativeCalendarProps>) => { flushSync(() => root.render(<NativeCalendar {...base} {...more} />)); await settle(); };
  end = () => flushSync(() => root.unmount());
  // Vor dem ersten Mal gibt es nichts zu zeigen.
  await show({ loading: true, events: [], known: undefined });
  expect(sent).toEqual([]);
  await show({});
  const full = sent.at(-1)!, row = full.days[0]!.rows[0]!;
  expect(full).toMatchObject({ create: true, range: [dayNumber(at(-7)), dayNumber(at(14))] });
  expect(row.moves).toBe(true);
  await show({ loading: true, events: [], known: undefined, day: at(7), from: at(0), to: at(21) });
  const waits = sent.at(-1)!, n = dayNumber(at(7));
  expect(waits).toMatchObject({ day: n, range: [n, n] });
  expect(waits.create).toBeUndefined();
  expect(waits.days[0]!.rows[0]!.moves).toBeUndefined();
  shell.basedScreens!.act("calendar", "move", row.id, n, 600);
  shell.basedScreens!.act("calendar", "create", n, 600);
  shell.basedScreens!.act("calendar", "day", n + 1);
  expect(onMove).not.toHaveBeenCalled();
  expect(onCreate).not.toHaveBeenCalled();
  expect(go).toHaveBeenCalledWith(at(8), "day");
});
