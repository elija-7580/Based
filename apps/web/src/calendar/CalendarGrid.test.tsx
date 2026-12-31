// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import { CalendarGrid } from "./CalendarGrid.js";
import { eventKey } from "./planner.js";

const day = new Date(2027, 6, 12).getTime();
const startMs = new Date(2027, 6, 12, 10).getTime();
const event = { id: "harbor", calendarID: "work", calendar: "Work", title: "Harbor kickoff", allDay: false, startMs, endMs: startMs + 3_600_000 };
const grid = (title: string | undefined, narrow: boolean) => <CalendarGrid
  day={day} from={day} now={day} first={1} count={7} view="week" narrow={narrow}
  events={title ? [{ ...event, title }] : []} selected={eventKey(event)} loading={false}
  conflicts={new Set()} group={new Set()} zone="" writable zoom={1} work={null} task={{ current: undefined }}
  mark={vi.fn()} setZoom={vi.fn()} open={vi.fn()} edit={vi.fn()} move={vi.fn()} movable={() => true}
  go={vi.fn()} showList={vi.fn()} color={() => 0} />;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDivElement.prototype, "scrollIntoView");
});

// jsdom has no layout. Model a chip initially aligned with the lower edge of the time grid.
function layout() {
  let height = 600, bottom = height;
  const watchers = new Set<() => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: () => void) {}
    observe() { watchers.add(this.callback); }
    disconnect() { watchers.delete(this.callback); }
  });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function(this: Element) {
    return this.classList.contains("cal-scroll") ? height : 0;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function(this: Element) {
    return this.classList.contains("cal-event") ? new DOMRect(100, bottom - 60, 120, 60) : new DOMRect(0, 0, 900, height);
  });
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function(this: Element) {
    return [this.getBoundingClientRect()] as unknown as DOMRectList;
  });
  const reveal = vi.fn(function(this: HTMLElement) {
    if (this.dataset.selected === "true") bottom = Math.min(bottom, height);
  });
  HTMLDivElement.prototype.scrollIntoView = reveal;
  return { reveal, resize(next: number) { height = next; watchers.forEach(fn => fn()); }, scrollAway() { bottom = 900; } };
}

it("keeps the selected Quick Find event visible when the editor closes and the selection bar takes space", ({ onTestFinished }) => {
  const box = layout();
  const view = mountView(grid(event.title, true));
  onTestFinished(() => view.close());
  const chip = view.host.querySelector<HTMLElement>(".cal-event[data-selected]")!;
  expect(chip.getBoundingClientRect().bottom).toBe(600);
  view.render(grid("Harbor review", false));
  box.resize(520);
  expect(chip.textContent).toContain("Harbor review");
  expect(chip.getBoundingClientRect().bottom).toBeLessThanOrEqual(520);
  box.reveal.mockClear();
  box.scrollAway();
  view.render(grid(event.title, false));
  box.resize(500);
  expect(box.reveal).not.toHaveBeenCalled();
});

it("reveals the selected event when its row arrives after the selection with unchanged loading state", ({ onTestFinished }) => {
  const box = layout();
  const view = mountView(grid(undefined, true));
  onTestFinished(() => view.close());
  expect(box.reveal).not.toHaveBeenCalled();
  view.render(grid(event.title, true));
  expect(box.reveal).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
});
